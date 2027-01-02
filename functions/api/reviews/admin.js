function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function safeEqual(a, b) {
  const left = new TextEncoder().encode(String(a));
  const right = new TextEncoder().encode(String(b));
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    diff |= (left[i % (left.length || 1)] || 0) ^ (right[i % (right.length || 1)] || 0);
  }
  return diff === 0;
}

async function requireAdmin(request, env) {
  const expected = String(env.REVIEW_ADMIN_PASSWORD || "");
  const supplied = String(request.headers.get("x-review-admin-password") || "");
  if (expected.length < 20 || !supplied || !safeEqual(supplied, expected)) {
    return json({ message: "Administrator password is incorrect or not configured." }, 401);
  }
  if (!env.PRODUCT_RESEARCH || typeof env.PRODUCT_RESEARCH.list !== "function") {
    return json({ message: "Review storage is not connected." }, 503);
  }
  return null;
}

export async function onRequestGet({ request, env }) {
  const denied = await requireAdmin(request, env);
  if (denied) return denied;

  const kv = env.PRODUCT_RESEARCH;
  const pending = [];
  let cursor;
  let scanned = 0;

  try {
    do {
      const page = await kv.list({
        prefix: "review:pending:",
        limit: 1000,
        ...(cursor ? { cursor } : {})
      });
      const keys = page.keys || [];
      for (let i = 0; i < keys.length; i += 25) {
        const batch = await Promise.all(keys.slice(i, i + 25).map(async (key) => {
          const value = await kv.get(key.name, { type: "json" });
          if (!value || value.status !== "pending") return null;
          return {
            key: key.name,
            id: String(value.id || ""),
            product_id: String(value.product_id || ""),
            product_name: String(value.product_name || "Unknown product"),
            name: String(value.name || "Anonymous"),
            rating: Number(value.rating || 0),
            review: String(value.review || ""),
            created_at: String(value.created_at || "")
          };
        }));
        pending.push(...batch.filter(Boolean));
      }
      scanned += keys.length;
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor && scanned < 5000);

    pending.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return json({ reviews: pending, truncated: Boolean(cursor) });
  } catch (_) {
    return json({ message: "Could not load pending reviews." }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  const denied = await requireAdmin(request, env);
  if (denied) return denied;

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return json({ message: "Invalid request." }, 400);
  }

  const key = String(body.key || "");
  const action = String(body.action || "");
  if (!key.startsWith("review:pending:") || !["approve", "reject"].includes(action)) {
    return json({ message: "Invalid moderation action." }, 400);
  }

  const kv = env.PRODUCT_RESEARCH;
  try {
    const record = await kv.get(key, { type: "json" });
    if (!record || record.status !== "pending") {
      return json({ message: "This pending review no longer exists. Refresh the list." }, 404);
    }

    if (action === "approve") {
      const approved = { ...record, status: "approved", approved_at: new Date().toISOString() };
      delete approved.product_key;
      const approvedKey = "review:approved:" + key.slice("review:pending:".length);
      await kv.put(approvedKey, JSON.stringify(approved));
    }

    await kv.delete(key);
    return json({
      success: true,
      message: action === "approve" ? "Review approved and published." : "Review rejected."
    });
  } catch (_) {
    return json({ message: "The review could not be updated. Please try again." }, 500);
  }
}

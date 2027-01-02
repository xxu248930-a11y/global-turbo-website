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

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function decodeJsonPart(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}

async function verifyAccess(request, env) {
  const teamDomain = String(env.REVIEW_ACCESS_TEAM_DOMAIN || "").trim().replace(/\/$/, "");
  const audience = String(env.REVIEW_ACCESS_AUD || "").trim();
  const allowedEmail = String(env.REVIEW_ADMIN_EMAIL || "").trim().toLowerCase();
  const token = request.headers.get("cf-access-jwt-assertion");

  if (!teamDomain || !audience || !allowedEmail || !token) return false;

  try {
    const parts = token.split(".");
    if (parts.length !== 3) return false;

    const header = decodeJsonPart(parts[0]);
    const payload = decodeJsonPart(parts[1]);
    if (header.alg !== "RS256" || !header.kid) return false;

    const now = Math.floor(Date.now() / 1000);
    const tokenAudiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (
      payload.iss !== teamDomain ||
      !tokenAudiences.includes(audience) ||
      !Number.isFinite(payload.exp) ||
      payload.exp <= now ||
      (payload.nbf !== undefined && Number(payload.nbf) > now + 60) ||
      String(payload.email || "").trim().toLowerCase() !== allowedEmail
    ) return false;

    const certsResponse = await fetch(teamDomain + "/cdn-cgi/access/certs", {
      headers: { "Accept": "application/json" },
      cf: { cacheTtl: 300, cacheEverything: true }
    });
    if (!certsResponse.ok) return false;
    const certs = await certsResponse.json();
    const jwk = (certs.keys || []).find((key) => key.kid === header.kid && key.kty === "RSA");
    if (!jwk) return false;

    const publicKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const signedContent = new TextEncoder().encode(parts[0] + "." + parts[1]);
    return await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      decodeBase64Url(parts[2]),
      signedContent
    );
  } catch (_) {
    return false;
  }
}

async function requireAdmin(request, env) {
  if (!await verifyAccess(request, env)) {
    return json({ message: "Access denied. Sign in with the authorized administrator account." }, 403);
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

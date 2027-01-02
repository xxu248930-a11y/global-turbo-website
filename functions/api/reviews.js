const INDEX_FILES = {
  turbo: "/products-index.json",
  cummins: "/cummins-products-index.json",
  "engine-part": "/engine-parts-index.json",
  "machinery-part": "/machinery-parts-index.json",
  "general-product": "/general-products-index.json"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

function clean(value, max = 1000) {
  return String(value || "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}

async function productKey(productId) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(productId)));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function verifyProduct(env, productId) {
  if (!env.ASSETS) return false;
  for (const path of Object.values(INDEX_FILES)) {
    try {
      const response = await env.ASSETS.fetch(new URL(path, "https://site.invalid"));
      if (!response.ok) continue;
      const products = await response.json();
      if (Array.isArray(products) && products.some(p => String(p.product_id || "") === productId)) return true;
    } catch (_) {}
  }
  return false;
}

async function listReviews(kv, prefix) {
  const result = await kv.list({ prefix, limit: 100 });
  const reviews = [];
  for (const key of result.keys || []) {
    const item = await kv.get(key.name, { type: "json" });
    if (item) reviews.push(item);
  }
  return reviews.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

export async function onRequestGet({ request, env }) {
  if (!env.PRODUCT_RESEARCH || typeof env.PRODUCT_RESEARCH.list !== "function") {
    return json({ message: "Review storage is not connected." }, 503);
  }
  const url = new URL(request.url);
  const productId = clean(url.searchParams.get("product_id"), 300);
  if (!productId) return json({ message: "Product ID is required." }, 400);
  const key = await productKey(productId);
  const reviews = await listReviews(env.PRODUCT_RESEARCH, "review:approved:" + key + ":");
  return json({ reviews });
}

export async function onRequestPost({ request, env }) {
  if (!env.PRODUCT_RESEARCH || typeof env.PRODUCT_RESEARCH.put !== "function") {
    return json({ message: "Review storage is not connected." }, 503);
  }
  if (Number(request.headers.get("content-length") || 0) > 6000) return json({ message: "Submission is too large." }, 413);

  let body;
  try { body = await request.json(); } catch (_) { return json({ message: "Invalid request." }, 400); }

  const action = clean(body.action, 30);
  const token = String(request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const adminToken = String(env.REVIEW_ADMIN_TOKEN || "");

  if (action === "admin_list" || action === "approve" || action === "reject") {
    if (!adminToken || token !== adminToken) return json({ message: "Unauthorized." }, 401);
    if (action === "admin_list") {
      const result = await env.PRODUCT_RESEARCH.list({ prefix: "review:pending:", limit: 100 });
      const reviews = [];
      for (const key of result.keys || []) {
        const item = await env.PRODUCT_RESEARCH.get(key.name, { type: "json" });
        if (item) reviews.push({ ...item, storage_key: key.name });
      }
      return json({ reviews });
    }
    const storageKey = clean(body.storage_key, 500);
    if (!storageKey.startsWith("review:pending:")) return json({ message: "Invalid review reference." }, 400);
    const review = await env.PRODUCT_RESEARCH.get(storageKey, { type: "json" });
    if (!review) return json({ message: "Review not found." }, 404);
    if (action === "approve") {
      const targetKey = "review:approved:" + review.product_key + ":" + review.id;
      const approved = { ...review, status: "approved", approved_at: new Date().toISOString() };
      delete approved.product_key;
      await env.PRODUCT_RESEARCH.put(targetKey, JSON.stringify(approved));
    }
    await env.PRODUCT_RESEARCH.delete(storageKey);
    return json({ success: true });
  }

  // Honeypot field: silently accept bots without storing a review.
  if (clean(body.website, 200)) return json({ success: true, message: "Thank you. Your review has been submitted for moderation." });

  const productId = clean(body.product_id, 300);
  const productName = clean(body.product_name, 300);
  const reviewer = clean(body.name, 80);
  const reviewText = clean(body.review, 2000);
  const rating = Number(body.rating);
  if (!productId || !productName || !reviewer || reviewText.length < 10 || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    return json({ message: "Please provide your name, a 1–5 star rating, and a review of at least 10 characters." }, 400);
  }
  if (!(await verifyProduct(env, productId))) return json({ message: "Product could not be verified." }, 404);

  const key = await productKey(productId);
  const id = crypto.randomUUID();
  const record = {
    id, product_id: productId, product_name: productName, product_key: key,
    name: reviewer, rating, review: reviewText,
    status: "pending", created_at: new Date().toISOString()
  };
  await env.PRODUCT_RESEARCH.put("review:pending:" + key + ":" + id, JSON.stringify(record), { expirationTtl: 60 * 60 * 24 * 180 });
  return json({ success: true, pending: true, message: "Thank you. Your review has been submitted and is awaiting approval." });
}

export async function onRequestGet(context) {
  const env = context && context.env ? context.env : {};
  const envKeys = Object.keys(env).sort();
  const kv = env.PRODUCT_RESEARCH;
  const apiKey = env.TAVILY_API_KEY;

  return json({
    endpoint: "product-research",
    deployed: true,
    runtime: {
      envAvailable: !!context.env,
      envKeys: envKeys,
      kvBindingPresent: !!kv,
      kvGetType: kv ? typeof kv.get : "missing",
      kvPutType: kv ? typeof kv.put : "missing",
      apiKeyPresent: typeof apiKey === "string" && apiKey.length > 0,
      apiKeyType: typeof apiKey
    }
  });
}
const MAX_MONTHLY_SEARCH_CREDITS = 700;
const MAX_BODY_BYTES = 18000;

function json(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function clean(value, maxLength) {
  if (Array.isArray(value)) {
    return value.map(function(item) { return clean(item, maxLength); }).filter(Boolean).slice(0, 30);
  }
  if (value && typeof value === "object") return "";
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength || 500);
}

async function makeKey(product) {
  const identity = [
    clean(product.product_id, 300),
    clean(product.brand, 120),
    clean(product.model, 120),
    clean(product.oem, 160),
    clean(product.name, 300)
  ].join("|").toLowerCase();

  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
  return Array.from(new Uint8Array(digest)).map(function(byte) {
    return byte.toString(16).padStart(2, "0");
  }).join("");
}

export async function onRequestPost(context) {
  const request = context.request;
  const env = context.env || {};

  if (!env.PRODUCT_RESEARCH || typeof env.PRODUCT_RESEARCH.get !== "function") {
    return json({ message: "Product research storage is not connected yet. Please check the PRODUCT_RESEARCH KV binding." }, 503);
  }
  if (!env.TAVILY_API_KEY) {
    return json({ message: "The web research API key is not available to this deployment. Please check the TAVILY_API_KEY secret." }, 503);
  }

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_BODY_BYTES) return json({ message: "Request is too large." }, 413);

  let body;
  try { body = await request.json(); } catch (error) {
    return json({ message: "Invalid request body." }, 400);
  }

  const input = body && body.product;
  if (!input || typeof input !== "object") return json({ message: "Product information is missing." }, 400);

  const product = {
    product_id: clean(input.product_id, 300),
    name: clean(input.name, 300),
    brand: clean(input.brand, 120),
    model: clean(input.model, 120),
    oem: clean(input.oem, 160),
    oem_numbers: Array.isArray(input.oem_numbers) ? clean(input.oem_numbers, 160) : clean(input.oem_numbers, 1000),
    reference_numbers: Array.isArray(input.reference_numbers) ? clean(input.reference_numbers, 160) : clean(input.reference_numbers, 1000),
    interchange_numbers: Array.isArray(input.interchange_numbers) ? clean(input.interchange_numbers, 160) : clean(input.interchange_numbers, 1000),
    description: clean(input.description, 1200),
    engine_models: clean(input.engine_models, 500),
    machine_models: clean(input.machine_models, 500),
    applications: clean(input.applications, 500),
    product_type: clean(input.product_type, 80).toLowerCase(),
    product_category: clean(input.product_category, 120),
    condition: clean(input.condition, 100),
    origin: clean(input.origin, 100),
    technical_specs: Array.isArray(input.technical_specs) ? input.technical_specs.slice(0, 25).map(function(item) {
      return { parameter: clean(item && item.parameter, 100), value: clean(item && item.value, 300) };
    }) : []
  };

  if (!product.name && !product.model && !product.oem) {
    return json({ message: "The product needs a name, model, or part number before it can be researched." }, 400);
  }

  const digest = await makeKey(product);
  const cacheKey = "product:" + digest;

  try {
    const cached = await env.PRODUCT_RESEARCH.get(cacheKey, { type: "json" });
    if (cached && cached.version === 1) {
      return json({
        cached: true,
        summary: cached.summary || "",
        sources: cached.sources || [],
        created_at: cached.created_at || ""
      });
    }

    const lockKey = "lock:" + digest;
    const lock = await env.PRODUCT_RESEARCH.get(lockKey);
    if (lock) return json({ pending: true, message: "Research is already running for this product." }, 202);

    const month = new Date().toISOString().slice(0, 7);
    const usageKey = "usage:" + month;
    const used = Number(await env.PRODUCT_RESEARCH.get(usageKey) || 0);
    if (used >= MAX_MONTHLY_SEARCH_CREDITS) {
      return json({
        message: "The site's protected monthly research allowance has been reached. Automatic searches are paused until next month. Previously saved product research remains available."
      }, 429);
    }

    // A short-lived lock reduces duplicate first-time searches for the same product.
    await env.PRODUCT_RESEARCH.put(lockKey, "1", { expirationTtl: 90 });
    await env.PRODUCT_RESEARCH.put(usageKey, String(used + 1), { expirationTtl: 60 * 60 * 24 * 45 });

    const identityParts = [
      product.brand,
      product.name,
      product.model ? "model " + product.model : "",
      product.oem ? "part number " + product.oem : "",
      product.oem_numbers ? "OEM numbers " + (Array.isArray(product.oem_numbers) ? product.oem_numbers.join(", ") : product.oem_numbers) : "",
      product.reference_numbers ? "reference numbers " + (Array.isArray(product.reference_numbers) ? product.reference_numbers.join(", ") : product.reference_numbers) : "",
      product.engine_models ? "compatible engines " + (Array.isArray(product.engine_models) ? product.engine_models.join(", ") : product.engine_models) : "",
      product.machine_models ? "compatible machinery " + (Array.isArray(product.machine_models) ? product.machine_models.join(", ") : product.machine_models) : "",
      product.applications ? "applications " + (Array.isArray(product.applications) ? product.applications.join(", ") : product.applications) : "",
      product.description ? "product description " + product.description.slice(0, 500) : ""
    ].filter(Boolean);

    const researchType = (product.product_type + " " + product.product_category + " " + product.brand + " " + product.name + " " + product.description).toLowerCase();
    let researchFocus;

    if (/turbo/.test(researchType)) {
      researchFocus = "Research this exact turbocharger. Identify turbocharger manufacturer and model, exact turbo part number, OEM and cross-reference numbers, compatible engine models, machinery and vehicle applications, and documented turbocharger specifications. Prefer manufacturer catalogues and authoritative parts databases.";
    } else if (/cummins|engine|发动机/.test(researchType)) {
      researchFocus = "Research this exact diesel engine or engine-related product. Identify whether it is a complete engine or an engine component; manufacturer and exact engine/component model; engine family or series; cylinder configuration and displacement; rated power, torque and rated speed; fuel injection system; aspiration and cooling; emissions standard when documented; compatible machinery, vehicles, generator sets or industrial applications; and OEM/part reference numbers. For engine parts, identify the exact component and its verified compatible engine models. Do not present complete-engine specifications as component specifications.";
    } else if (/machinery|construction|工程机械/.test(researchType)) {
      researchFocus = "Research this exact construction machinery part or machine. Identify manufacturer, exact part name and model, compatible machine make and model, machine series, OEM and cross-reference numbers, application/position on the machine, and relevant documented technical specifications. Distinguish a complete machine from a replacement component.";
    } else {
      researchFocus = "Identify the exact product category and manufacturer, model, OEM/reference numbers, compatible engines or machinery, applications, and technical specifications that are explicitly documented for this exact product.";
    }

    const query = "Find reliable manufacturer and technical catalogue information for this exact product. Product type: " +
      product.product_type + "; product category: " + product.product_category + ". " +
      identityParts.join("; ") + ". " + researchFocus +
      " Prefer original manufacturer documentation, official parts catalogues, and authoritative technical databases. Match the exact model and part number. Do not guess, infer from similar models, or merge specifications across variants. If a detail cannot be verified, omit it or state that it is not available.";

    let apiResponse;
    try {
      apiResponse = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + env.TAVILY_API_KEY,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          query: query,
          search_depth: "basic",
          max_results: 8,
          include_answer: true,
          include_usage: true
        })
      });
    } catch (error) {
      await env.PRODUCT_RESEARCH.delete(lockKey);
      await env.PRODUCT_RESEARCH.put(usageKey, String(used), { expirationTtl: 60 * 60 * 24 * 45 });
      return json({ message: "The external search service could not be reached. No research result was saved." }, 502);
    }

    if (!apiResponse.ok) {
      await env.PRODUCT_RESEARCH.delete(lockKey);
      await env.PRODUCT_RESEARCH.put(usageKey, String(used), { expirationTtl: 60 * 60 * 24 * 45 });
      const errorText = await apiResponse.text();
      return json({
        message: apiResponse.status === 429
          ? "The research provider has temporarily limited requests. Please try again later."
          : "The research provider returned an error (HTTP " + apiResponse.status + "). Check the API key and free-plan status."
      }, apiResponse.status === 429 ? 429 : 502);
    }

    const result = await apiResponse.json();
    const sources = Array.isArray(result.results) ? result.results.slice(0, 8).map(function(item) {
      return {
        title: clean(item.title, 300),
        url: clean(item.url, 1000),
        content: clean(item.content, 1200),
        domain: clean(item.url ? new URL(item.url).hostname : "", 160),
        score: typeof item.score === "number" ? item.score : null
      };
    }).filter(function(item) {
      return item.url && /^https?:\/\//i.test(item.url);
    }) : [];

    const saved = {
      version: 1,
      product: product,
      summary: clean(result.answer, 5000),
      sources: sources,
      created_at: new Date().toISOString(),
      credits_used: result.usage && Number(result.usage.credits) || 1
    };

    await env.PRODUCT_RESEARCH.put(cacheKey, JSON.stringify(saved));
    await env.PRODUCT_RESEARCH.delete(lockKey);

    return json({
      cached: false,
      summary: saved.summary,
      sources: saved.sources,
      created_at: saved.created_at
    });
  } catch (error) {
    return json({ message: "The research service encountered an internal error. Product details are unaffected." }, 500);
  }
}

// Deployment refresh: reload the Cloudflare Pages Production bindings.

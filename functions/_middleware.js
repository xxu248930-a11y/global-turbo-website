
const faviconLink =
  '<link rel="icon" type="image/svg+xml" href="/favicon.svg">';

const INDEX_FILES = {
  turbo: "/products-index.json",
  cummins: "/cummins-products-index.json",
  "engine-part": "/engine-parts-index.json",
  "machinery-part": "/machinery-parts-index.json",
  "general-product": "/general-products-index.json",
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}

function getProducts(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.products)) return data.products;
  if (Array.isArray(data?.items)) return data.items;
  return [];
}

function getBrandFallback(value) {
  if (!value) return "";
  const text = String(value);
  const filename = text.split("/").pop().replace(/\.json$/i, "");
  return filename.replace(/[-_]/g, " ");
}

async function getBrandName(context, product, requestUrl) {
  const brand = product.brand || "";

  if (!brand) return "";

  if (!String(brand).endsWith(".json")) {
    return String(brand);
  }

  try {
    const brandPath = "/" + String(brand).replace(/^\/+/, "");
    const response = await context.env.ASSETS.fetch(
      new URL(brandPath, requestUrl)
    );

    if (response.ok) {
      const data = await response.json();
      return data.name || data.title || getBrandFallback(brand);
    }
  } catch (error) {
    // Use the filename as a safe fallback.
  }

  return getBrandFallback(brand);
}

async function getSavedProductResearch(context, product, brandName) {
  const kv = context.env && context.env.PRODUCT_RESEARCH;
  if (!kv || typeof kv.get !== "function") return null;

  // The browser research request may use the normalized brand label while
  // older saved KV entries may use the raw CMS brand value. Try both forms.
  const rawBrand = String(product.brand || "").trim();
  const brandCandidates = [
    String(brandName || "").trim(),
    rawBrand,
    getBrandFallback(rawBrand)
  ].filter(Boolean);
  const uniqueBrands = [...new Set(brandCandidates)];

  for (const brand of uniqueBrands) {
    const identity = [
      String(product.product_id || "").trim(),
      brand,
      String(product.model || "").trim(),
      String(product.oem || "").trim(),
      String(product.name || "").trim()
    ].join("|").toLowerCase();

    try {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(identity)
      );
      const hash = Array.from(new Uint8Array(digest))
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
      const saved = await kv.get("product:" + hash, { type: "json" });

      if (saved && saved.version === 1 && saved.summary) {
        return {
          summary: String(saved.summary).trim(),
          sources: Array.isArray(saved.sources) ? saved.sources.slice(0, 5) : [],
          created_at: saved.created_at || ""
        };
      }
    } catch (error) {
      // Continue to the next brand-key variant; do not break product rendering.
    }
  }

  return null;
}

function makeProductHtml(product, brandName, research) {
  const name = escapeHtml(product.name || "Product");
  const brand = escapeHtml(brandName);
  const model = escapeHtml(product.model || "");
  const oem = escapeHtml(product.oem || "");
  const baseDescription = String(product.description || "").trim();
  const researchSummary = research && research.summary ? String(research.summary).trim() : "";
  const description = escapeHtml(baseDescription);
  const researchHtml = researchSummary
    ? `<section class="seo-product-research">
         <h2>Additional Technical Information</h2>
         <p>${escapeHtml(researchSummary)}</p>
         ${research.sources.length ? `<h3>Reference Sources</h3><ul>${research.sources.map((source) => {
           const url = String(source.url || "");
           if (!url.startsWith("https://") && !url.startsWith("http://")) return "";
           return `<li><a href="${escapeHtml(url)}" rel="nofollow noopener" target="_blank">${escapeHtml(source.title || source.domain || "Reference")}</a></li>`;
         }).join("")}</ul>` : ""}
       </section>`
    : "";
  const origin = escapeHtml(product.origin || "");
  const condition = escapeHtml(product.condition || "");

  const image = product.image
    ? escapeHtml(new URL(product.image, "https://turbocharger.cc.cd").href)
    : "";

  const gallery = Array.isArray(product.images)
    ? product.images
        .filter(Boolean)
        .map((src) => {
          const url = escapeHtml(
            new URL(src, "https://turbocharger.cc.cd").href
          );
          return `<img src="${url}" alt="${name}" loading="lazy">`;
        })
        .join("")
    : "";

  const imageHtml = image
    ? `<div class="seo-product-image">
         <img src="${image}" alt="${name}" loading="eager">
       </div>`
    : "";

  const whatsappUrl =
    "https://wa.me/8617377554610?text=" +
    encodeURIComponent("Hello, I am interested in: " + (product.name || ""));

  return `
    <article class="seo-product-content">
      <div class="seo-product-main">
        ${imageHtml}
        <div class="seo-product-info">
          ${brand ? `<p><strong>Brand:</strong> ${brand}</p>` : ""}
          <h1>${name}</h1>
          ${model ? `<p><strong>Model:</strong> ${model}</p>` : ""}
          ${oem ? `<p><strong>OEM Number:</strong> ${oem}</p>` : ""}
          ${origin ? `<p><strong>Origin:</strong> ${origin}</p>` : ""}
          ${condition ? `<p><strong>Condition:</strong> ${condition}</p>` : ""}
          <p>
            <a href="${escapeHtml(whatsappUrl)}"
               target="_blank"
               rel="noopener noreferrer">
              Contact us for price and quotation
            </a>
          </p>
        </div>
      </div>

      <section class="seo-product-description">
        <h2>Product Overview</h2>
        <p>${description || name}</p>
      </section>

      ${researchHtml}

      ${gallery ? `
        <section class="seo-product-gallery">
          <h2>Product Images</h2>
          <div>${gallery}</div>
        </section>
      ` : ""}
    </article>
  `;
}

export async function onRequest(context) {
  const requestUrl = new URL(context.request.url);

  // Permanently redirect the retired short Mercedes C/E250 URL to its existing product.
  const isLegacyMercedesC250Url =
    ["/product-details", "/product-details.html", "/product-details/"].includes(
      requestUrl.pathname
    ) &&
    (requestUrl.searchParams.get("type") || "turbo").toLowerCase() === "turbo" &&
    (requestUrl.searchParams.get("name") || "").trim() === "2009-19";

  if (isLegacyMercedesC250Url) {
    const targetUrl = new URL("/product-details", requestUrl.origin);
    targetUrl.searchParams.set("type", "turbo");
    targetUrl.searchParams.set(
      "name",
      "2009-19 Mercedes C/E250 Blue Efficiency IHI Turbo A2760901580 2009-19 Mercedes C/E250 Blue Efficiency IHI Turbo A2760901480"
    );
    return Response.redirect(targetUrl, 301);
  }

  // Permanently redirect the retired generic Turbocharger URL to the existing Tata Daewoo / Doosan DV15 product.
  const isLegacyTataDaewooTurboUrl =
    ["/product-details", "/product-details.html", "/product-details/"].includes(
      requestUrl.pathname
    ) &&
    (requestUrl.searchParams.get("type") || "turbo").toLowerCase() === "turbo" &&
    (requestUrl.searchParams.get("name") || "").trim().toLowerCase() === "turbocharger";

  if (isLegacyTataDaewooTurboUrl) {
    const targetUrl = new URL("/product-details", requestUrl.origin);
    targetUrl.searchParams.set("type", "turbo");
    targetUrl.searchParams.set(
      "name",
      "Turbocharger for Tata Daewoo trucks, compatible with Doosan DV15 engines; part numbers: 65.09100-7042 and 65.09100-7041"
    );
    return Response.redirect(targetUrl, 301);
  }

  // Permanently redirect the mistaken short URL to the correct full product URL.
  const isLegacyP13ShortUrl =
    ["/product-details", "/product-details.html", "/product-details/"].includes(
      requestUrl.pathname
    ) &&
    (requestUrl.searchParams.get("type") || "turbo").toLowerCase() === "turbo" &&
    (requestUrl.searchParams.get("name") || "").trim() === "13879880418";

  if (isLegacyP13ShortUrl) {
    const targetUrl = new URL("/product-details", requestUrl.origin);
    targetUrl.searchParams.set("type", "turbo");
    targetUrl.searchParams.set(
      "name",
      '13879880418 | P13 | 550 hp | China VI emission standard | Dedicated for "green-pass" (toll-exempt) transport'
    );
    return Response.redirect(targetUrl, 301);
  }

  // Permanently move retired Holset category/product-details URLs to the current brand page.
  const legacyHolsetNames = ["holset", "holset hx35"];
  const isLegacyHolsetUrl =
    ["/product-details", "/product-details.html", "/product-details/"].includes(
      requestUrl.pathname
    ) &&
    (requestUrl.searchParams.get("type") || "turbo").toLowerCase() === "turbo" &&
    legacyHolsetNames.includes(
      (requestUrl.searchParams.get("name") || "").trim().toLowerCase()
    );

  if (isLegacyHolsetUrl) {
    return Response.redirect(
      new URL("/brand?name=Holset", requestUrl.origin),
      301
    );
  }

  // Permanently move the retired generic turbo product URL to the turbochargers category.
  const isLegacyGenericTurboUrl =
    ["/product-details", "/product-details.html", "/product-details/"].includes(
      requestUrl.pathname
    ) &&
    (requestUrl.searchParams.get("type") || "turbo").toLowerCase() === "turbo" &&
    (requestUrl.searchParams.get("name") || "").trim().toLowerCase() === "original";

  if (isLegacyGenericTurboUrl) {
    return Response.redirect(
      new URL("/turbochargers", requestUrl.origin),
      301
    );
  }

  // Permanently move the retired Cummins category URL to the current Cummins page.
  if (
    requestUrl.pathname === "/category" &&
    requestUrl.searchParams.get("slug") === "cummins-engines"
  ) {
    return Response.redirect(
      new URL("/cummins/cummins", requestUrl.origin),
      301
    );
  }

  const response = await context.next();
  const contentType = response.headers.get("content-type") || "";

  if (!contentType.toLowerCase().includes("text/html")) {
    return response;
  }

  const isProductPage =
    requestUrl.pathname === "/product-details" ||
    requestUrl.pathname === "/product-details.html" ||
    requestUrl.pathname === "/product-details/";

  let product = null;
  let brandName = "";
  let savedResearch = null;

  if (isProductPage) {
    const type = requestUrl.searchParams.get("type") || "turbo";
    const productName = requestUrl.searchParams.get("name") || "";
    const productId = requestUrl.searchParams.get("id") || "";
    const indexPath = INDEX_FILES[type];

    if (indexPath && (productId || productName) && context.env?.ASSETS) {
      try {
        const indexResponse = await context.env.ASSETS.fetch(
          new URL(indexPath, requestUrl)
        );

        if (indexResponse.ok) {
          const data = await indexResponse.json();
          const products = getProducts(data);

          product = productId.trim()
            ? products.find(
                (item) => String(item.product_id || "").trim() === productId.trim()
              ) || null
            : products.find(
                (item) => String(item.name || "").trim() === productName.trim()
              ) || null;

          if (product) {
            brandName = await getBrandName(
              context,
              product,
              requestUrl
            );
            savedResearch = await getSavedProductResearch(
              context,
              product,
              brandName
            );
          }
        }
      } catch (error) {
        product = null;
      }
    }
  }

  const rewriter = new HTMLRewriter()
    .on('link[rel~="icon"]', {
      element(element) {
        element.remove();
      },
    })
    .on("head", {
      element(element) {
        element.append(faviconLink, { html: true });

        if (product) {
          const title =
            `${product.name || "Product"} | Global Turbo Supplier`;

          const fullDescription = [
            product.description || "",
            savedResearch && savedResearch.summary ? savedResearch.summary : ""
          ].filter(Boolean).join(" ");
          const description = String(
            fullDescription || product.name || "Product details"
          ).slice(0, 160);

          const canonicalUrl = new URL(
            "/product-details",
            requestUrl.origin
          );
          canonicalUrl.searchParams.set(
            "type",
            requestUrl.searchParams.get("type") || "turbo"
          );
          canonicalUrl.searchParams.set("name", product.name || "");

          const imageUrl = product.image
            ? new URL(product.image, requestUrl.origin).href
            : undefined;

          const structuredData = {
            "@context": "https://schema.org",
            "@type": "Product",
            "name": product.name || "",
            "description": fullDescription || product.name || "",
            "keywords": [
              brandName,
              product.name || "",
              product.model || "",
              product.oem || "",
              product.engine_models || product.engine_model || "",
              product.machine_models || product.machine_model || ""
            ].filter(Boolean).join(", "),
            "image": imageUrl,
            "sku": product.oem || product.model || undefined,
            "mpn": product.oem || undefined,
            "brand": brandName
              ? { "@type": "Brand", "name": brandName }
              : undefined,
            "url": canonicalUrl.href,
          };

          const jsonLd = JSON.stringify(structuredData)
            .replace(/</g, "\\u003c");

          element.append(
            `<meta name="description" content="${escapeHtml(description)}">`,
            { html: true }
          );

          element.append(
            `<link rel="canonical" href="${escapeHtml(canonicalUrl.href)}">`,
            { html: true }
          );

          element.append(
            `<script type="application/ld+json">${jsonLd}</script>`,
            { html: true }
          );
        }
      },
    });

  if (product) {
    rewriter
      .on("title", {
        element(element) {
          element.setInnerContent(
            `${product.name || "Product"} | Global Turbo Supplier`
          );
        },
      })
      .on("main#product-content", {
        element(element) {
          element.setInnerContent(
            makeProductHtml(product, brandName, savedResearch),
            { html: true }
          );
        },
      })
      .on("#crumb-name", {
        element(element) {
          element.setInnerContent(product.name || "Product");
        },
      });
  }

  return rewriter.transform(response);
}

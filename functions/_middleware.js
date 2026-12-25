const faviconLink =
  '<link rel="icon" type="image/svg+xml" href="/favicon.svg">';

const INDEX_FILES = {
  turbo: "/products-index.json",
  cummins: "/cummins-products-index.json",
  "engine-part": "/engine-parts-index.json",
  "machinery-part": "/machinery-parts-index.json",
  "general-product": "/general-products-index.json"
};

const WHATSAPP_NUMBER = "8617377554610";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, function (char) {
    return {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[char];
  });
}

function getBrandName(brand) {
  if (!brand) return "Global Turbo Supplier";

  if (typeof brand === "object") {
    return brand.name || brand.title || "Global Turbo Supplier";
  }

  return String(brand)
    .split("/")
    .pop()
    .replace(/\.json$/i, "")
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, function (char) {
      return char.toUpperCase();
    });
}

function getAbsoluteImageUrl(image, requestUrl) {
  if (!image || typeof image !== "string") return "";

  try {
    const url = new URL(image, requestUrl);

    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return "";
    }

    return url.href;
  } catch {
    return "";
  }
}

function makeProductHtml(product, requestUrl) {
  const name = escapeHtml(product.name || "Product");
  const brand = escapeHtml(getBrandName(product.brand));
  const model = escapeHtml(product.model || "");
  const oem = escapeHtml(product.oem || "");
  const origin = escapeHtml(product.origin || "");
  const condition = escapeHtml(product.condition || "");
  const description = escapeHtml(
    product.description || "Please contact us for more product information."
  );

  const imageUrl = getAbsoluteImageUrl(product.image, requestUrl);
  const imageHtml = imageUrl
    ? `<img src="${escapeHtml(imageUrl)}" alt="${name} ${oem}" style="max-width:100%;height:auto;display:block;" />`
    : "";

  const specifications = [];

  if (model) {
    specifications.push(`<li><strong>Model:</strong> ${model}</li>`);
  }

  if (oem) {
    specifications.push(`<li><strong>OEM Number:</strong> ${oem}</li>`);
  }

  if (origin) {
    specifications.push(`<li><strong>Origin:</strong> ${origin}</li>`);
  }

  if (condition) {
    specifications.push(`<li><strong>Condition:</strong> ${condition}</li>`);
  }

  const whatsappValue = String(product.whatsapp || WHATSAPP_NUMBER);
  const whatsappNumber = whatsappValue.replace(/[^\d]/g, "");
  const whatsappUrl = `https://wa.me/${whatsappNumber || WHATSAPP_NUMBER}?text=${encodeURIComponent(
    "Hello, I am interested in " + (product.name || "this product") +
    (product.oem ? " (OEM: " + product.oem + ")" : "")
  )}`;

  const gallery = Array.isArray(product.images)
    ? product.images
        .map(function (image) {
          const url = getAbsoluteImageUrl(image, requestUrl);
          return url
            ? `<img src="${escapeHtml(url)}" alt="${name}" loading="lazy" style="max-width:180px;height:auto;margin:8px;" />`
            : "";
        })
        .join("")
    : "";

  return `
    <article class="seo-product-content">
      <p><strong>${brand}</strong></p>
      <h1>${name}</h1>

      ${imageHtml}

      <h2>Product Overview</h2>
      <p>${description}</p>

      ${
        specifications.length
          ? `<h2>Product Specifications</h2><ul>${specifications.join("")}</ul>`
          : ""
      }

      ${gallery ? `<h2>Product Gallery</h2><div>${gallery}</div>` : ""}

      <p>
        <a href="${escapeHtml(whatsappUrl)}"
           target="_blank"
           rel="noopener noreferrer">
          Contact us on WhatsApp for price and quotation
        </a>
      </p>
    </article>
  `;
}

function makeJsonLd(product, pageUrl, imageUrl) {
  const data = {
    "@context": "https://schema.org",
    "@type": "Product",
    "name": product.name || "Product",
    "description": product.description || "",
    "url": pageUrl
  };

  if (imageUrl) {
    data.image = [imageUrl];
  }

  if (product.oem) {
    data.sku = String(product.oem);
    data.mpn = String(product.oem);
  }

  if (product.brand) {
    data.brand = {
      "@type": "Brand",
      "name": getBrandName(product.brand)
    };
  }

  return JSON.stringify(data).replace(/</g, "\\u003c");
}

async function findProduct(context, requestUrl) {
  const type = requestUrl.searchParams.get("type") || "turbo";
  const productName = requestUrl.searchParams.get("name") || "";
  const indexPath = INDEX_FILES[type];

  if (!indexPath || !productName) {
    return null;
  }

  if (!context.env || !context.env.ASSETS) {
    return null;
  }

  try {
    const indexUrl = new URL(indexPath, requestUrl);
    const indexResponse = await context.env.ASSETS.fetch(indexUrl.toString());

    if (!indexResponse.ok) {
      return null;
    }

    const products = await indexResponse.json();

    if (!Array.isArray(products)) {
      return null;
    }

    return products.find(function (item) {
      return String(item.name || "").trim() === productName.trim();
    }) || null;
  } catch {
    return null;
  }
}

export async function onRequest(context) {
  const response = await context.next();
  const contentType = response.headers.get("content-type") || "";

  if (!contentType.toLowerCase().includes("text/html")) {
    return response;
  }

  const requestUrl = new URL(context.request.url);
  const isProductPage =
    requestUrl.pathname === "/product-details" ||
    requestUrl.pathname === "/product-details.html" ||
    requestUrl.pathname === "/product-details/" ||
    requestUrl.pathname === "/product-details.html/";

  let product = null;

  if (isProductPage) {
    product = await findProduct(context, requestUrl);
  }

  const rewriter = new HTMLRewriter()
    .on('link[rel~="icon"]', {
      element(element) {
        element.remove();
      }
    })
    .on("head", {
      element(element) {
        element.append(faviconLink, { html: true });

        if (product) {
          const productName = product.name || "Product";
          const description = String(
            product.description || product.name || "Product information"
          ).slice(0, 160);

          const canonicalUrl = new URL(
            "/product-details.html",
            requestUrl.origin
          );

          canonicalUrl.searchParams.set(
            "type",
            requestUrl.searchParams.get("type") || "turbo"
          );

          canonicalUrl.searchParams.set("name", productName);

          const imageUrl = getAbsoluteImageUrl(
            product.image,
            requestUrl
          );

          element.append(
            `<meta name="description" content="${escapeHtml(description)}">`,
            { html: true }
          );

          element.append(
            `<link rel="canonical" href="${escapeHtml(canonicalUrl.href)}">`,
            { html: true }
          );

          const jsonLd = makeJsonLd(
            product,
            canonicalUrl.href,
            imageUrl
          );

          element.append(
            `<script type="application/ld+json">${jsonLd}</script>`,
            { html: true }
          );
        }
      }
    });

  if (product) {
    rewriter
      .on("title", {
        element(element) {
          element.setInnerContent(
            `${product.name || "Product"} | Global Turbo Supplier`
          );
        }
      })
      .on("meta[name='description']", {
        element(element) {
          element.remove();
        }
      })
      .on("link[rel='canonical']", {
        element(element) {
          element.remove();
        }
      })
      .on("main#product-content", {
        element(element) {
          element.setInnerContent(
            makeProductHtml(product, requestUrl),
            { html: true }
          );
        }
      })
      .on("#crumb-name", {
        element(element) {
          element.setInnerContent(product.name || "Product");
        }
      });
  }

  return rewriter.transform(response);
}

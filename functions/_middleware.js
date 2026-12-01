const faviconLink =
  '<link rel="icon" type="image/svg+xml" href="/favicon.svg">';

export async function onRequest(context) {
  const response = await context.next();
  const contentType = response.headers.get("content-type") || "";

  if (!contentType.toLowerCase().includes("text/html")) {
    return response;
  }

  return new HTMLRewriter()
    .on('link[rel~="icon"]', {
      element(element) {
        element.remove();
      },
    })
    .on("head", {
      element(element) {
        element.append(faviconLink, { html: true });
      },
    })
    .transform(response);
}

const faviconLink =
  '<link rel="icon" type="image/svg+xml" href="/favicon.svg">';

const edgeArt =
  '<div id="turbocharger-edge-art" aria-hidden="true"></div>';

const edgeArtStyles = `
<style id="turbocharger-edge-art-styles">
  #turbocharger-edge-art {
    position: fixed;
    inset: 0;
    z-index: 0;
    overflow: hidden;
    pointer-events: none;
  }

  #turbocharger-edge-art::before,
  #turbocharger-edge-art::after {
    content: "";
    position: absolute;
    top: 50%;
    width: clamp(76px, 9vw, 176px);
    height: min(74vh, 680px);
    background: url("/assets/turbocharger-edge.svg") center / contain no-repeat;
    opacity: 0.10;
    transform: translateY(-50%);
  }

  #turbocharger-edge-art::before {
    left: 0;
  }

  #turbocharger-edge-art::after {
    right: 0;
    transform: translateY(-50%) scaleX(-1);
  }

  @media (max-width: 760px) {
    #turbocharger-edge-art::before,
    #turbocharger-edge-art::after {
      width: 52px;
      height: 38vh;
      opacity: 0.055;
    }
  }
</style>`;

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
        element.append(faviconLink + edgeArtStyles, { html: true });
      },
    })
    .on("body", {
      element(element) {
        element.append(edgeArt, { html: true });
      },
    })
    .transform(response);
}

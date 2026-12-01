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
    mix-blend-mode: multiply;
    opacity: 0.58;
  }

  #turbocharger-edge-art::before,
  #turbocharger-edge-art::after {
    content: "";
    position: absolute;
    top: 50%;
    width: clamp(180px, 20vw, 340px);
    height: min(80vh, 760px);
    background: url("/assets/turbocharger-edge.svg") center / contain no-repeat;
    filter: contrast(1.18);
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
    #turbocharger-edge-art {
      opacity: 0.38;
    }

    #turbocharger-edge-art::before,
    #turbocharger-edge-art::after {
      width: 96px;
      height: 36vh;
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

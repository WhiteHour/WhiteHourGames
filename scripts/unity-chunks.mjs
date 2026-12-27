// Appended as a self-contained function to the published loader only.
export function installUnityChunks(assets) {
  const files = new Map(assets.map(asset => ["/" + asset.path, asset]));
  const fetchPart = window.fetch.bind(window);

  function lookup(input) {
    try {
      const url = new URL(input instanceof Request ? input.url : input, document.baseURI);
      if (url.origin === location.origin) return files.get(decodeURIComponent(url.pathname));
    } catch {
      // Let fetch handle malformed or unrelated URLs normally.
    }
  }

  // UnityCache clones a response before reading it, buffering another full copy.
  // Cache immutable, content-addressed parts in the browser's HTTP cache instead.
  const create = window.createUnityInstance;
  window.createUnityInstance = function (canvas, config, ...args) {
    const custom = config.cacheControl;
    return create(canvas, {
      ...config,
      cacheControl(url) {
        if (lookup(url)) return "no-store";
        if (custom) return custom.call(this, url);
        return url === this.dataUrl || /\.bundle/.test(url) ? "must-revalidate" : "no-store";
      }
    }, ...args);
  };

  function stream(asset, signal) {
    let index = 0;
    let reader;
    let remaining = 0;
    let cancelled = false;
    return new ReadableStream({
      async pull(controller) {
        try {
          // Pull only when Unity is ready. Never collect the full file in JS.
          while (!cancelled) {
            if (!reader) {
              const part = asset.parts[index++];
              if (!part) return controller.close();
              const response = await fetchPart("/" + part.file, { signal });
              if (!response.ok || response.headers.get("Content-Type")?.includes("text/html")) {
                throw new Error(`Invalid part ${part.file} (HTTP ${response.status})`);
              }
              remaining = part.size;
              reader = response.body.getReader();
              if (cancelled) return reader.cancel();
            }
            const { done, value } = await reader.read();
            if (cancelled) return;
            if (done) {
              if (remaining) throw new Error(`Truncated part ${index}`);
              reader = null;
              continue;
            }
            remaining -= value.byteLength;
            if (remaining < 0) throw new Error(`Oversized part ${index}`);
            controller.enqueue(value);
            return;
          }
        } catch (error) {
          controller.error(error);
          reader?.cancel().catch(() => {});
          // Some Unity loaders swallow download errors and leave progress stuck.
          if (!cancelled && !signal?.aborted) {
            console.error("Unity download failed", asset.path, error);
            const alert = document.createElement("div");
            alert.setAttribute("role", "alert");
            alert.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:9999;padding:1em;background:#132135;color:white;text-align:center";
            alert.textContent = "Game download failed. Reload the page to try again.";
            document.body.appendChild(alert);
          }
        }
      },
      cancel(reason) {
        cancelled = true;
        return reader?.cancel(reason);
      }
    });
  }

  window.fetch = async function (input, options) {
    const asset = lookup(input);
    const method = (options?.method || input?.method || "GET").toUpperCase();
    if (!asset || (method !== "GET" && method !== "HEAD")) return fetchPart(input, options);
    const body = method === "HEAD" ? null : stream(asset, options?.signal || input?.signal);
    // Unity preallocates its own buffer using this length and reports progress
    // from each read. Leave .unityweb bytes compressed for its built-in decoder.
    return new Response(body, {
      headers: {
        "Content-Length": String(asset.size),
        "Content-Type": asset.path.endsWith(".wasm") ? "application/wasm" : "application/octet-stream",
        "ETag": `"${asset.sha256}"`
      }
    });
  };
}

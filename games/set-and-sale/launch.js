(function () {
  "use strict";
  const byId = id => document.getElementById(id);
  const root = document.documentElement;
  const canvas = byId("unity-canvas");
  const full = byId("full");
  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const mobile = appleMobile || /Android/.test(navigator.userAgent) ||
    (matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches);
  // Bound fill rate and render-target memory even after resizing or entering fullscreen.
  function renderScale() {
    const pixels = Math.max(1, (canvas.clientWidth || innerWidth) * (canvas.clientHeight || innerHeight));
    const budget = mobile ? 1250000 : 2200000;
    return Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2, Math.sqrt(budget / pixels));
  }
  const standalone = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  const request = (document.fullscreenEnabled && root.requestFullscreen) ||
    (document.webkitFullscreenEnabled && root.webkitRequestFullscreen);
  const fullscreen = () => standalone || document.fullscreenElement ||
    document.webkitFullscreenElement || matchMedia("(display-mode: fullscreen)").matches;
  let phase = "choices";
  let portrait = false;
  let game = null;

  function pause() {
    if (game && phase === "playing") game.SendMessage("Gold Coast", "BrowserPause");
  }

  function layout() {
    const view = window.visualViewport;
    const height = view && view.scale === 1 ? Math.round(view.height) : innerHeight;
    byId("voyage").style.height = height + "px";
    const wasPortrait = portrait;
    portrait = innerWidth < height;
    if (game && game.Module && !portrait) game.Module.devicePixelRatio = renderScale();
    if (portrait && !wasPortrait) pause();
    byId("turn").hidden = !portrait;
    for (const id of ["choices", "loading", "problem"]) {
      byId(id).hidden = portrait || phase !== id;
    }
    byId("launch").hidden = !portrait && phase === "playing";
    if (phase === "playing" && wasPortrait && !portrait) canvas.focus();
    if (phase !== "choices") return;
    // On iPhone the primary action should start the game in Safari immediately.
    const browserFirst = !request && !fullscreen();
    byId("play").className = browserFirst ? "gold" : "plain";
    full.className = browserFirst ? "plain" : "gold";
    full.style.order = browserFirst ? "1" : "";
    byId("play").hidden = !!fullscreen();
    byId("full-label").textContent = fullscreen() ? "Play · Full screen" :
      request ? "Play full screen" : "Full screen guide";
  }

  function guide() {
    const tip = byId("tip");
    tip.hidden = false;
    tip.textContent = appleMobile ?
      "In Safari, tap Share, then Add to Home Screen. Enable Open as Web App if shown. Launch from the Home Screen for a larger view." :
      "Full screen is unavailable here. Open this page in a separate browser tab or choose Play in browser.";
  }

  function progress(value, label) {
    const percent = Math.max(byId("progress").value, Math.min(100, Math.round(value)));
    byId("progress").value = percent;
    byId("percent").textContent = percent + "%";
    byId("activity").textContent = label;
  }

  function failed(error) {
    if (phase === "problem") return;
    console.error(error);
    const playing = phase === "playing";
    phase = "problem";
    byId("problem-title").textContent = playing ? "Game interrupted" : "Unable to start";
    byId("reason").textContent = location.protocol === "file:" ?
      "Open the game on a website or use Unity Build and Run." :
      /context lost|out of memory|memory access|allocation failed/i.test(String(error)) ?
        "The browser ran out of resources. Close unused tabs and reload the game." :
      /WebGL|WebAssembly/i.test(String(error)) ?
        "This game needs WebGL 2 and WebAssembly. Update your browser and check that hardware acceleration is enabled." :
        "Check your connection, close unused tabs to free memory and try again.";
    layout();
  }

  function loader(url) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.onload = resolve;
      script.onerror = () => reject(new Error("Could not download " + url));
      script.src = url;
      document.head.appendChild(script);
    });
  }

  // Probe a separate canvas so Unity can choose its own context attributes.
  function supportsASTC() {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) throw new Error("WebGL 2 unavailable.");
    const supported = !!gl.getExtension("WEBGL_compressed_texture_astc");
    const release = gl.getExtension("WEBGL_lose_context");
    if (release) release.loseContext();
    return supported;
  }

  // Cloudflare Pages has a per-file size limit. Reassemble compressed bytes in order
  // and let Unity's own loader handle decompression in its worker.
  async function part(url, size) {
    for (let attempt = 0; ; ++attempt) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 120000);
      try {
        const response = await fetch(url, { signal: controller.signal, cache: attempt ? "reload" : "default" });
        if (!response.ok) throw new Error(url + " HTTP " + response.status);
        const blob = await response.blob();
        if (blob.size !== size) throw new Error("Incomplete file " + url);
        return blob;
      } catch (error) {
        if (attempt === 2) throw error;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  async function assemble(config, urls) {
    const catalog = JSON.parse(byId("coast-parts").textContent);
    if (supportsASTC() && catalog.astcUrl) config.dataUrl = catalog.astcUrl;
    const items = catalog.items.filter(item =>
      [config.dataUrl, config.frameworkUrl, config.codeUrl].includes(item.url));
    const total = items.reduce((sum, item) => sum + item.bytes, 0);
    let completed = 0;
    for (const item of items) {
      const key = ["dataUrl", "codeUrl", "frameworkUrl"].find(k => config[k] === item.url);
      if (!key) throw new Error("Unknown asset " + item.url);
      const pieces = [];
      let next = 0;
      async function download() {
        while (next < item.count) {
          const i = next++;
          const size = Math.min(item.size, item.bytes - i * item.size);
          pieces[i] = await part(item.url + ".part" + i, size);
          completed += size;
          progress(65 * completed / total, "Downloading the coast…");
        }
      }
      await Promise.all([download(), download()]);
      const blob = new Blob(pieces, { type: "application/octet-stream" });
      if (blob.size !== item.bytes) throw new Error("Incomplete asset " + item.url);
      config[key] = URL.createObjectURL(blob);
      urls.push(config[key]);
    }
    return items.length ? 65 : 0;
  }

  async function start() {
    if (phase !== "choices" || portrait) return;
    phase = "loading";
    layout();
    const urls = [];
    try {
      if (location.protocol === "file:") throw new Error("A web server is required.");
      if (!window.WebAssembly || !window.WebGL2RenderingContext) throw new Error("WebGL 2 or WebAssembly unavailable.");
      const build = window.coastBuild;
      const config = Object.assign({}, build, {
        streamingAssetsUrl: "StreamingAssets",
        autoSyncPersistentDataPath: true,
        devicePixelRatio: renderScale(),
        showBanner: (message, type) => {
          if (type === "error") failed(message);
          else console.warn(message);
        },
        errorHandler: message => { failed(message); return true; }
      });
      delete config.loaderUrl;
      await loader(build.loaderUrl);
      const offset = await assemble(config, urls);
      game = await window.createUnityInstance(canvas, config, value => {
        progress(offset + value * (100 - offset), "Preparing the ship…");
      });
      if (phase === "problem") return;
      phase = "playing";
      layout();
      if (portrait || document.hidden) pause();
      else canvas.focus();
    } catch (error) {
      failed(error);
    } finally {
      for (const url of urls) URL.revokeObjectURL(url);
    }
  }

  full.addEventListener("click", async () => {
    if (portrait || phase !== "choices") return;
    if (!fullscreen()) {
      if (!request) return guide();
      try {
        // Invoke directly during the tap. Browsers reject a request after a download.
        await request.call(root);
        if (screen.orientation && screen.orientation.lock) {
          try { screen.orientation.lock("landscape").catch(() => {}); } catch (_) { /* Optional. */ }
        }
      } catch (_) {
        guide();
        return;
      }
    }
    return start();
  });
  byId("play").addEventListener("click", start);
  byId("retry").addEventListener("click", () => location.reload());
  window.addEventListener("resize", layout);
  window.addEventListener("pageshow", layout);
  window.addEventListener("pagehide", pause);
  if (window.visualViewport) window.visualViewport.addEventListener("resize", layout);
  for (const event of ["fullscreenchange", "webkitfullscreenchange"]) {
    document.addEventListener(event, layout);
  }
  document.addEventListener("visibilitychange", () => document.hidden ? pause() : layout());
  canvas.addEventListener("webglcontextlost", () => {
    pause();
    failed("Graphics context lost");
  });
  canvas.addEventListener("contextmenu", event => event.preventDefault());
  layout();
})();


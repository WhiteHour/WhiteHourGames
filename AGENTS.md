# White Hour Games

## Deploying to Cloudflare Pages

- Run `node build.mjs` from this repository's root with Node 22. No package install is needed. Use the same build command in the Pages Git integration. Publish only `dist`, as configured in `wrangler.toml` for the `whitehour` project. The repository root contains oversized source files.
- Treat `dist/` as disposable. The build recreates it every time. Never commit it. Keep the original homepage, game HTML and Unity exports intact. The homepage grid is generated only in the output copy.
- Add each complete export under `games/<folder>/index.html` with its normal relative paths and `*.loader.js`. The build discovers games automatically. Keep the current Unity WebGL export format with Decompression Fallback enabled for compressed builds (`.unityweb`). No per-game chunk list or HTML edits are needed.
- Static directories include `games/`, `assets/` and `.well-known/`. Check the publish list in `scripts/publish.mjs` when adding other top-level site directories. Reserve `unity-parts/` for generated content.

## Asset delivery

Cloudflare Pages limits individual assets to 25 MiB. Keep the build threshold at **greater than 24 MiB** and parts at **20 MiB or less**. The build writes raw byte ranges to SHA-256-named `.bin` files, reads them back in order and checks their combined SHA-256 against the original. It omits the original oversized files and recursively checks the finished output, including generated scripts. Never recompress, transcode or reduce the game to satisfy this limit.

The build appends a self-contained function and manifest to each affected deployment copy of the Unity loader. Keep `scripts/unity-chunks.mjs` independent of imports and outer variables. Both inline and dynamically inserted script tags run the helper before the game calls `createUnityInstance`. It handles matching same-origin Fetch requests, including query strings, and delegates other requests. Unity gets a continuous response with the original Content-Length and uses its own progress callback, buffer and decompressor. Preserve stream backpressure and avoid caching a second full response in UnityCache. The individual parts can use normal HTTP caching. Never set Unity Content-Encoding headers on `/unity-parts/*`.

The integration targets modern Unity loaders that expose `createUnityInstance` and use Fetch in the page. Recheck this when changing Unity versions. Legacy XHR, worker-only requests, direct HTML media URLs and builds requiring server-side gzip/Brotli headers need separate handling. Keep HTML and loader scripts themselves below the threshold so the browser can start them.

## Verification

1. Run `node --test` and `node build.mjs`. Check the part counts, hashes, largest output size and game count. Run a second build to check for stale output.
2. Serve `dist/` at the origin root over HTTP, for example with `python3 -m http.server 8000 --bind 127.0.0.1 --directory dist`. Open both games from the generated homepage.
3. Check that Sail2Sale waits in portrait, starts in landscape, advances progress and reaches gameplay. Inspect the network for sequential `/unity-parts/` requests and no request for the original oversized file. Check Whack A Chimp, navigation and controls too. Test desktop, Android and iOS Safari when devices are available.

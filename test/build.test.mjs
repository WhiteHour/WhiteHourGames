import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

const MiB = 1024 * 1024;
const hash = bytes => createHash("sha256").update(bytes).digest("hex");

test("a new game loads identical bytes from deployment chunks", async t => {
  const root = fs.mkdtempSync(join(tmpdir(), "unity-pages-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const build = () => execFileSync(process.execPath, [fileURLToPath(new URL("../build.mjs", import.meta.url))], { cwd: root, stdio: "inherit" });
  const source = file => join(root, file);
  const deployed = file => join(root, "dist", file);
  const game = "games/New Game";
  const loader = game + "/Build/New.loader.js";
  const data = game + "/Build/New.data.unityweb";
  const small = game + "/Build/New.wasm";
  const homepage = '<main><div class="games"></div></main>';
  const original = Buffer.alloc(24 * MiB + 1, 37);
  original.fill(80, 20 * MiB);
  const stub = "function createUnityInstance(canvas, config) { return config; }";
  fs.mkdirSync(source(game + "/Build"), { recursive: true });
  fs.writeFileSync(source("index.html"), homepage);
  fs.writeFileSync(source(game + "/index.html"), "<html></html>");
  fs.writeFileSync(source(loader), stub);
  fs.writeFileSync(source(data), original);
  fs.writeFileSync(source(small), original.subarray(1));
  build();

  assert.equal(fs.readFileSync(source("index.html"), "utf8"), homepage);
  assert.equal(fs.readFileSync(source(loader), "utf8"), stub);
  assert.equal(hash(fs.readFileSync(source(data))), hash(original));
  assert.match(fs.readFileSync(deployed("index.html"), "utf8"), /games\/New%20Game\//);
  assert.equal(fs.existsSync(deployed(data)), false);
  assert.equal(fs.statSync(deployed(small)).size, 24 * MiB);
  const sizes = fs.readdirSync(deployed("unity-parts")).map(file =>
    fs.statSync(deployed("unity-parts/" + file)).size);
  assert.deepEqual(sizes.sort((a, b) => b - a), [20 * MiB, 4 * MiB + 1]);

  const requests = [];
  const alerts = [];
  let truncate = false;
  const page = {
    URL, Request, Response, ReadableStream, console: { error() {} },
    location: { origin: "https://site.test" },
    document: {
      baseURI: "https://site.test/games/New%20Game/",
      createElement: () => ({ setAttribute() {}, style: {} }),
      body: { appendChild: el => alerts.push(el) }
    },
    async fetch(url) {
      requests.push(url);
      if (!url.startsWith("/unity-parts/")) return new Response("passthrough");
      const part = fs.readFileSync(deployed(url));
      return new Response(truncate ? part.subarray(1) : part);
    }
  };
  page.window = page;
  runInNewContext(fs.readFileSync(deployed(loader), "utf8"), page);
  const url = "Build/New.data.unityweb?v=5";
  const config = page.createUnityInstance(null, { cacheControl: () => "immutable" });
  assert.equal(config.cacheControl(url), "no-store");
  assert.equal(config.cacheControl("Build/New.wasm"), "immutable");
  const head = await page.fetch(url, { method: "HEAD" });
  assert.equal(Number(head.headers.get("Content-Length")), original.length);
  assert.equal(requests.length, 0);
  const response = await page.fetch(new Request(new URL(url, page.document.baseURI)));
  const received = createHash("sha256");
  for await (const bytes of response.body) received.update(bytes);
  assert.equal(received.digest("hex"), hash(original));
  assert.equal(requests.length, 2);
  for (const other of ["Build/New.wasm", "https://other.test/games/New%20Game/" + url]) {
    assert.equal(await (await page.fetch(other)).text(), "passthrough");
  }
  truncate = true;
  await assert.rejects((await page.fetch(url)).arrayBuffer(), /Truncated/);
  assert.equal(alerts.length, 1);

  fs.truncateSync(source(data), 1);
  build();
  assert.equal(fs.existsSync(deployed("unity-parts")), false);
  assert.equal(fs.readFileSync(deployed(loader), "utf8"), stub);
  assert.equal(fs.statSync(deployed(data)).size, 1);
});

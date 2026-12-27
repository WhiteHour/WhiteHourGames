import fs from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, posix } from "node:path";
import { installUnityChunks } from "./unity-chunks.mjs";

const output = "dist";
const maxFile = 24 * 1024 * 1024;
const chunkSize = 20 * 1024 * 1024;

function* files(root, dir = "") {
  for (const entry of fs.readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = posix.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(root, path);
    else if (entry.isFile()) yield path;
    else throw new Error(`Unexpected link or special file: ${path}`);
  }
}

function split(path, size) {
  fs.mkdirSync(join(output, "unity-parts"), { recursive: true });
  const original = createHash("sha256");
  const parts = [];
  const buffer = Buffer.allocUnsafe(chunkSize);
  const fd = fs.openSync(path, "r");
  try {
    for (let offset = 0; offset < size; offset += chunkSize) {
      const part = buffer.subarray(0, Math.min(chunkSize, size - offset));
      let filled = 0;
      while (filled < part.length) {
        const count = fs.readSync(fd, part, filled, part.length - filled);
        if (!count) throw new Error(`Short read: ${path}`);
        filled += count;
      }
      original.update(part);
      const hash = createHash("sha256").update(part).digest("hex");
      // Opaque suffix prevents an individual piece being treated as gzip or Brotli.
      const file = `unity-parts/${hash}.bin`;
      fs.writeFileSync(join(output, file), part);
      parts.push({ file, size: part.length });
    }
  } finally {
    fs.closeSync(fd);
  }

  const reconstructed = createHash("sha256");
  for (const part of parts) {
    reconstructed.update(fs.readFileSync(join(output, part.file)));
  }
  const sha256 = original.digest("hex");
  if (reconstructed.digest("hex") !== sha256 || fs.statSync(path).size !== size) {
    throw new Error(`Reconstruction failed: ${path}`);
  }
  console.log(`${path}: ${size} bytes, ${parts.length} parts, SHA-256 ${sha256}`);
  return { path, size, sha256, parts };
}

// Assets outside a particular game (e.g. assets/) are shared by all loaders.
function gameRoot(path) {
  return path.match(/^games\/[^/]+\//)?.[0] ?? "";
}

export function publish(homepage) {
  fs.rmSync(output, { recursive: true, force: true });
  fs.mkdirSync(output);
  fs.writeFileSync(join(output, "index.html"), homepage);

  const assets = [];
  const loaders = [];
  // Publish the static site only. Keep tooling, local files and Git out of Pages.
  const roots = ["games", "assets", ".well-known"];
  const paths = fs.readdirSync(".", { withFileTypes: true })
    .filter(entry => entry.isFile() && !entry.name.startsWith(".") &&
      !["index.html", "build.mjs", "wrangler.toml", "AGENTS.md", "README.md",
        "package.json", "package-lock.json"].includes(entry.name))
    .map(entry => entry.name);
  for (const root of roots) {
    if (fs.existsSync(root)) paths.push(...files(".", root));
  }

  for (const path of paths) {
    const size = fs.statSync(path).size;
    const loader = path.endsWith(".loader.js");
    if (size > maxFile) {
      if (loader || /\.html?$/i.test(path)) {
        throw new Error(`Bootstrap file cannot load its own chunks: ${path}`);
      }
      assets.push(split(path, size));
      continue;
    }
    const target = join(output, path);
    fs.mkdirSync(dirname(target), { recursive: true });
    fs.copyFileSync(path, target);
    if (loader) loaders.push(path);
  }

  // Both static and dynamically inserted loader scripts run this before onload.
  for (const asset of assets) {
    if (!loaders.some(path => path.startsWith(gameRoot(asset.path)))) {
      throw new Error(`No Unity .loader.js for split asset: ${asset.path}`);
    }
  }
  for (const loader of loaders) {
    const relevant = assets.filter(asset => loader.startsWith(gameRoot(asset.path)));
    if (relevant.length) {
      fs.appendFileSync(join(output, loader),
        `\n;(${installUnityChunks})(${JSON.stringify(relevant)});\n`);
    }
  }

  let largest = 0;
  for (const path of files(output)) {
    const size = fs.statSync(join(output, path)).size;
    if (size > maxFile) throw new Error(`Deployment file exceeds 24 MiB: ${path}`);
    largest = Math.max(largest, size);
  }
  console.log(`Verified ${output}/: largest file ${largest} bytes`);
}

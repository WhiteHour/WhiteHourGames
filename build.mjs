import fs from "node:fs";
import { publish } from "./scripts/publish.mjs";

const exists = path =>
  fs.statSync(path, { throwIfNoEntry: false })?.isFile();

const escape = s => s
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;");

const descriptions = {
  "set-and-sale": "Sail the Gold Coast and trade between ports.",
  "whack-a-chimp": "A score-chasing arcade game set on a city sidewalk."
};

const cards = [];

const folders = fs.existsSync("games")
  ? fs.readdirSync("games").sort()
  : [];

for (const name of folders) {
  const dir = "games/" + name;

  if (name.startsWith(".") || !exists(dir + "/index.html")) {
    continue;
  }

  const title = escape(
    name.replace(/[-_]+/g, " ")
        .replace(/\b\w/g, c => c.toUpperCase())
  );

  const url = "games/" + encodeURIComponent(name) + "/";

  const cover = [
    "cover.webp",
    "cover.png",
    "cover.jpg",
    "cover.jpeg",
    ...(name === "set-and-sale" ? ["harbour.jpg"] : [])
  ].find(file => exists(dir + "/" + file));

  const image = cover
    ? url + cover
    : exists("assets/" + name + ".webp")
      ? "assets/" + encodeURIComponent(name) + ".webp"
      : "";

  const description = Object.hasOwn(descriptions, name)
    ? descriptions[name]
    : "";

  cards.push(`
    <article>
      <a class="card" href="${url}" aria-label="Play ${title}">
        ${image ? `<img class="cover" src="${image}" alt="">` : ""}
        <div class="card-content">
          <h2>${title}</h2>
          ${description ? `<p>${escape(description)}</p>` : ""}
          <span class="play" aria-hidden="true">
            Play game →
          </span>
        </div>
      </a>
    </article>
  `);
}

const html = fs.readFileSync("index.html", "utf8");

const grid = /<div class="games">[\s\S]*?<\/div>\s*<\/main>/;

if (!grid.test(html)) {
  throw new Error("Could not find the homepage games grid");
}

const listing = cards.join("\n")
  || "<p>No games available yet.</p>";

publish(
  html
    .replace(grid, () => `<div class="games">${listing}</div></main>`)
    .replace(
      "Play Set And Sale and Whack A Chimp from White Hour Studio.",
      "Play browser games from White Hour Studio."
    )
);

console.log("Published games:", cards.length);

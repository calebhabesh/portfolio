// Renders the link-preview card (public/og-image.jpg) and updates its
// cache-busting ?v= in index.html. Rerun after adding a project or
// changing a card sketch, the lion, or the background:  npm run generate:og
//
// The card is built from the site itself: the live 3D lion, the grainy dark
// blueprint, and each project's sketch in its card colour.
// The Ge'ez name needs "Noto Sans Ethiopic" installed on this machine.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright-core";
import sharp from "sharp";
import { createServer } from "vite";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const dataUri = async (path, type) =>
  `data:${type};base64,${(await readFile(new URL(path, root))).toString("base64")}`;

const [sketchSource, css, projects, html] = await Promise.all([
  read("src/components/ProjectSketch.tsx"),
  read("src/styles.css"),
  read("src/data/projects.ts"),
  read("index.html"),
]);

const sketches = {};
for (const m of sketchSource.matchAll(
  /"?([\w-]+)"?: \{\s*(?:\/\/[^\n]*\n\s*)?outline: "([^"]+)",\s*detail: "([^"]+)",(?:\s*weight: ([\d.]+),)?/g,
)) {
  sketches[m[1]] = { outline: m[2], detail: m[3], weight: m[4] || 1.35 };
}

// Projects in site order, each drawn in its card's bright light-theme
// paper colour, which stays vivid against the dark grid.
const tiles = [...projects.matchAll(/^ {4}id: "([^"]+)",\n {4}tone: "(\w+)"/gm)].map(([, id, tone]) => {
  const sketch = sketches[id];
  if (!sketch) throw new Error(`No sketch found for project "${id}"`);
  const block = css.match(new RegExp(`\\n\\[data-project-tone="${tone}"\\] \\{([^}]+)\\}`))?.[1];
  if (!block) throw new Error(`No light colours found for tone "${tone}"`);
  const color = (name) => block.match(new RegExp(`--${name}: (#[0-9a-f]+)`))[1];
  return `<div class="tile" style="color:${color("surface-bottom")}">
    <svg viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="${sketch.weight}" stroke-linecap="round" stroke-linejoin="round">
      <g transform="rotate(-5 20 20)">
        <path d="${sketch.outline}"/>
        <path d="${sketch.outline}" stroke-width="0.65" opacity="0.35" transform="translate(0.55 -0.4)"/>
        <path d="${sketch.detail}"/>
      </g>
    </svg></div>`;
});
if (tiles.length === 0) throw new Error("No projects found in src/data/projects.ts");

const [font, grain] = await Promise.all([
  dataUri("public/fonts/satoshi-variable.woff2", "font/woff2"),
  dataUri("src/assets/background-grain.webp", "image/webp"),
]);

// Photograph the running site's lion on a transparent page, at midday so the
// colours are at their truest. Reduced motion holds it still, facing forward.
// Without its collision field the scene logs an error and never grows the grass.
// Stages 520px and wider use a closer lens that crops the mane.
async function photographLion(browser) {
  const server = await createServer({ root: root.pathname, server: { port: 0, host: "127.0.0.1" }, logLevel: "error" });
  try {
    await server.listen();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: "dark", reducedMotion: "reduce" });
    await page.route(/emblem-collision-field/, route => route.fulfill({ body: gzipSync("none") }));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
    await page.locator('[data-emblem-stage][data-rendered="true"]').waitFor({ timeout: 30000 });
    await page.addStyleTag({ content: `
      html, body, body * { background: transparent !important; }
      body::before, body::after, body *::before, body *::after { display: none !important; }
      body * { visibility: hidden !important; }
      #emblem-canvas { visibility: visible !important; }
      .emblem-stage { position: fixed !important; inset: 100px auto auto 140px !important; transform: none !important;
        width: 518px !important; height: 449px !important; max-width: none !important; }
      #emblem-canvas { inset: -40px auto auto -110px !important; width: 738px !important; height: 540px !important; }` });
    await page.evaluate(() => window.__setEmblemHour(13));
    // Let the resize and the new light settle.
    await page.waitForTimeout(3000);
    const clip = await page.locator("#emblem-canvas").boundingBox();
    const photo = await page.screenshot({ clip, omitBackground: true, timeout: 60000 });
    await page.close();
    const lion = await sharp(photo).trim().png().toBuffer();
    return `data:image/png;base64,${lion.toString("base64")}`;
  } finally {
    await server.close();
  }
}

// 1200×627 at 2× gives LinkedIn's preferred 1.91:1 at 2400×1254.
// Grid squares are 60px; horizontal lines fall at y = 27 + 60k so one sits
// 10px under the name's baseline at y = 267, and the sketches
// (80px slots) rest on the y = 447 line.
const card = (lion) => `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:Satoshi;src:url(${font}) format("woff2");font-weight:300 900}
*{box-sizing:border-box;margin:0}
html,body{width:1200px;height:627px;overflow:hidden}
body{--u:60px;--gy:27px;--grid-line:rgba(224,239,232,.1);--vignette-edge:rgba(0,0,0,.48);--vignette-center:rgba(138,180,150,.1);
  font-family:Satoshi,sans-serif;background-color:#121b16;color:#f1eee5;position:relative}
body::before{content:"";position:absolute;inset:0;filter:blur(.6px);
  background-image:radial-gradient(ellipse 80% 75% at 50% 40%,transparent 28%,var(--vignette-edge) 100%),
    linear-gradient(to right,var(--grid-line) 0 1px,transparent 1px),
    linear-gradient(to bottom,var(--grid-line) 0 1px,transparent 1px),
    radial-gradient(ellipse 75% 70% at 50% 38%,var(--vignette-center),transparent 80%);
  background-size:100% 100%,var(--u) var(--u),var(--u) var(--u),100% 100%;
  background-position:0 0,0 0,0 var(--gy),0 0}
body::after{content:"";position:absolute;inset:0;background:url(${grain}) 0 0/128px 128px;opacity:.17}
body>*{z-index:1}
.lion{position:absolute;right:-52px;top:50%;transform:translateY(-50%) rotate(-6deg);height:395px;filter:drop-shadow(0 20px 40px #0008)}
h1{position:absolute;left:120px;font-size:96px;font-weight:800;letter-spacing:-.035em;line-height:1;white-space:nowrap}
.script{position:absolute;left:120px;top:282px;font-family:"Noto Sans Ethiopic",sans-serif;color:#b9c5b9;font-weight:500;font-size:42px;line-height:1.3}
.tiles{position:absolute;left:120px;top:367px;display:flex}
.tile{width:80px;height:80px;display:grid;place-items:center}
.tile svg{width:78px;height:78px}
</style>
<img class="lion" src="${lion}" alt="">
<h1 id="name">Caleb Habesh<i id="baseline" style="display:inline-block;width:0;height:0"></i></h1>
<div class="script">ካሌብ ሐበሽ</div>
<div class="tiles">${tiles.join("")}</div>`;

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  headless: true,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
let png;
try {
  const lion = await photographLion(browser);
  const page = await browser.newPage({ viewport: { width: 1200, height: 627 }, deviceScaleFactor: 2 });
  await page.setContent(card(lion), { waitUntil: "load" });
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Place the name so its baseline sits 10px above the y=267 grid line.
    const name = document.getElementById("name");
    const baseline = document.getElementById("baseline").getBoundingClientRect().top - name.getBoundingClientRect().top;
    name.style.top = `${257 - baseline}px`;
  });
  png = await page.screenshot();
} finally {
  await browser.close();
}

const jpg = await sharp(png).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
await writeFile(new URL("public/og-image.jpg", root), jpg);

const version = createHash("sha256").update(jpg).digest("hex").slice(0, 12);
const updated = html.replace(/og-image\.jpg\?v=[0-9a-f]+/, `og-image.jpg?v=${version}`);
if (updated === html && !html.includes(`og-image.jpg?v=${version}`)) {
  throw new Error("Could not find og-image.jpg?v= in index.html");
}
await writeFile(new URL("index.html", root), updated);
console.log(`Wrote public/og-image.jpg (${(jpg.length / 1024).toFixed(0)} KB, v=${version})`);

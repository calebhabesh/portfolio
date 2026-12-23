import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { chromium } from "playwright-core";

const port = await new Promise((resolve) => {
  const listener = createServer();
  listener.listen(0, "127.0.0.1", () => {
    const { port } = listener.address();
    listener.close(() => resolve(port));
  });
});
const baseUrl = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["./node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: new URL("../", import.meta.url), stdio: "ignore",
});
let browser;

const read = page => page.evaluate(() => {
  const track = document.querySelector(".logoloop__track");
  const [animation] = track.getAnimations();
  return {
    x: -new DOMMatrixReadOnly(getComputedStyle(track).transform).m41, at: performance.now(),
    size: Math.ceil(track.querySelector(".logoloop__list").getBoundingClientRect().width),
    state: animation?.playState, rate: animation?.playbackRate, inlineWrites: track.style.transform,
  };
});
// Distance travelled to the left, wherever the loop wrapped.
const travelled = (from, to) => ((to.x - from.x) % from.size + from.size) % from.size;

try {
  for (let attempt = 0; ; attempt++) {
    try { if ((await fetch(baseUrl)).ok) break; } catch {}
    if (attempt > 100) throw new Error("Preview server did not start.");
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/emblem-scene-*.js", route => route.abort());
  await page.goto(baseUrl, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector(".logoloop__track")?.getAnimations()[0]?.playbackRate === 18);

  const start = await read(page);
  await page.waitForTimeout(1000);
  const later = await read(page);
  const speed = travelled(start, later) / (later.at - start.at) * 1000;
  assert.ok(Math.abs(speed - 18) < 1.5, `The logos must drift left at 18px per second (${speed.toFixed(1)}).`);
  assert.equal(later.inlineWrites, "", "The compositor must move the logos, not a script on every frame.");

  const box = await page.locator(".logoloop").boundingBox();
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  const held = await read(page);
  assert.equal(held.state, "paused", "Holding the logos must stop them.");
  await page.mouse.move(middle.x - 90, middle.y, { steps: 6 });
  assert.ok(Math.abs(travelled(held, await read(page)) - 90) < 1, "The logos must follow a drag exactly.");
  await page.mouse.move(middle.x + 60, middle.y, { steps: 6 });
  assert.ok(Math.abs(travelled(await read(page), held) - 60) < 1, "A drag must also work backwards past the seam.");
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector(".logoloop__track").getAnimations()[0].playbackRate === 18);

  await page.locator(".logoloop").focus();
  const beforeKey = await read(page);
  await page.keyboard.press("ArrowLeft");
  const moved = travelled(beforeKey, await read(page));
  assert.ok(moved > 39 && moved < 48, `The left arrow must move the logos 40px (${moved.toFixed(1)}).`);

  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
  await page.waitForFunction(() => document.querySelector(".logoloop__track").getAnimations()[0]?.playState !== "running");
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.waitForFunction(() => document.querySelector(".logoloop__track").getAnimations()[0]?.playbackRate === 18);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => document.querySelector(".logoloop__track").getAnimations()[0]?.playState !== "running");
  assert.deepEqual(errors, []);
  console.log("Logo loop passed: steady speed, dragging, arrow keys, offscreen pause, and reduced motion.");
} finally {
  await browser?.close();
  server.kill();
}

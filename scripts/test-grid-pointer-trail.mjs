import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { chromium } from "playwright-core";

const port = await new Promise(resolve => {
  const listener = createServer();
  listener.listen(0, "127.0.0.1", () => {
    const { port } = listener.address();
    listener.close(() => resolve(port));
  });
});
const baseUrl = process.env.PORTFOLIO_TEST_URL || `http://127.0.0.1:${port}`;
const server = process.env.PORTFOLIO_TEST_URL ? undefined : spawn(process.execPath, ["./node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: new URL("../", import.meta.url), stdio: "ignore",
});
let browser;

const hasColor = page => page.locator('.grid-pointer-trail').evaluate(canvas => {
  if (!canvas.width || !canvas.height) return false;
  return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    .some((value, index) => index % 4 === 3 && value > 0);
});
const background = page => page.evaluate(() => {
  const style = getComputedStyle(document.body);
  return [style.backgroundColor, style.backgroundImage, style.backgroundSize, style.backgroundPosition];
});
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

try {
  for (let attempt = 0; ; attempt++) {
    try { if ((await fetch(baseUrl)).ok) break; } catch {}
    if (attempt > 100) throw new Error("Preview server did not start.");
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  for (const theme of ["light", "dark"]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 }, colorScheme: theme, deviceScaleFactor: theme === "dark" ? 2 : 1 });
    await page.route("**/emblem-scene-*.js", route => route.abort());
    if (process.env.PORTFOLIO_TEST_URL) {
      await page.route("**/src/emblem-scene.js", route => route.abort());
      await page.route("**/src/gutter-maze.js", route => route.abort());
    }
    await page.addInitScript(() => {
      window.trailPaints = [];
      window.addEventListener('pointermove', event => {
        window.lastTrailPointer = { clientX: event.clientX, clientY: event.clientY, pointerType: event.pointerType };
      });
      const fill = CanvasRenderingContext2D.prototype.fillRect;
      CanvasRenderingContext2D.prototype.fillRect = function (x, y, width, height) {
        if (this.canvas.classList.contains('grid-pointer-trail')) window.trailPaints.push({ x, y, width, height });
        return fill.call(this, x, y, width, height);
      };
    });
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.locator('#projects-root[data-interactive="true"]').waitFor();
    await page.locator('.grid-pointer-trail').waitFor({ state: "attached" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(700);

    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 950 });
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await settle(page);
      const grid = await page.evaluate(() => ({
        unit: parseFloat(document.documentElement.style.getPropertyValue('--grid-unit')),
        origin: -scrollY,
        left: parseFloat(document.documentElement.style.getPropertyValue('--grid-origin-x')) || 0,
      }));
      const point = {
        x: grid.left + (Math.floor((width * 0.62 - grid.left) / grid.unit) + 0.5) * grid.unit,
        y: grid.origin + (Math.ceil(-grid.origin / grid.unit) + 1.5) * grid.unit,
      };
      const originalBackground = await background(page);
      const clip = { x: Math.floor(point.x), y: Math.floor(point.y), width: 2, height: 2 };
      const idlePixel = await page.screenshot({ clip });
      await page.evaluate(() => { window.trailPaints = []; });
      await page.mouse.move(point.x - grid.unit * 2, point.y);
      await settle(page);
      await page.mouse.move(point.x, point.y);
      await settle(page);
      assert.equal(await hasColor(page), true, `Pointer movement must color open grid cells (${theme}, ${width}px).`);
      const fills = await page.evaluate(() => window.trailPaints);
      assert.ok(fills.length > 0);
      const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.75, `${actual} does not meet grid coordinate ${expected}`);
      for (const fill of fills) {
        near(fill.width, grid.unit - 1);
        near(fill.height, grid.unit - 1);
        near(fill.x - 0.5, grid.left + Math.round((fill.x - 0.5 - grid.left) / grid.unit) * grid.unit);
        near(fill.y - 0.5, grid.origin + Math.round((fill.y - 0.5 - grid.origin) / grid.unit) * grid.unit);
      }
      assert.equal((await page.screenshot({ clip })).equals(idlePixel), false,
        "The transparent trail layer must actually paint above the page background.");
      assert.deepEqual(await background(page), originalBackground, "The existing grid and gradients must stay unchanged.");
      await page.waitForTimeout(750);
      assert.equal(await hasColor(page), false, "The cell under a stationary cursor must clear.");
      const paintCount = await page.evaluate(() => window.trailPaints.length);
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => window.trailPaints.length), paintCount, "Painting must stop when the trail expires.");
      await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointermove', window.lastTrailPointer)));
      await settle(page);
      assert.equal(await hasColor(page), false, "Repeated stationary pointer events must not reactivate the trail.");
      assert.ok((await page.screenshot({ clip })).equals(idlePixel), "Idle background pixels must return to their original appearance.");
    }

    await page.setViewportSize({ width: 1440, height: 950 });
    await settle(page);
    const sweep = await page.locator('.project-frame').first().boundingBox();
    const sweepUnit = await page.evaluate(() => parseFloat(document.documentElement.style.getPropertyValue('--grid-unit')));
    await page.evaluate(() => { window.trailPaints = []; });
    await page.mouse.move(sweep.x - sweepUnit * 1.5, sweep.y + sweepUnit * 1.5);
    await settle(page);
    await page.mouse.move(sweep.x + sweep.width + sweepUnit * 1.5, sweep.y + sweepUnit * 1.5);
    await settle(page);
    const sweptFills = await page.evaluate(() => window.trailPaints);
    assert.ok(sweptFills.length > 0, "Fast sweeps should still highlight open cells.");
    assert.ok(sweptFills.every(fill => fill.x + fill.width <= sweep.x + 0.75
      || fill.x >= sweep.x + sweep.width - 0.75
      || fill.y + fill.height <= sweep.y + 0.75 || fill.y >= sweep.y + sweep.height - 0.75),
      "Fast pointer sweeps must skip the grid cells occupied by a card.");

    // The lion's grass follows the cursor, so the trail stays out of its area.
    const lion = await page.locator('#emblem-canvas').boundingBox();
    await page.mouse.move(lion.x - sweepUnit * 1.5, lion.y + lion.height / 2);
    await settle(page);
    await page.evaluate(() => { window.trailPaints = []; });
    await page.mouse.move(lion.x + lion.width / 2, lion.y + lion.height / 2);
    await settle(page);
    const lionFills = await page.evaluate(() => window.trailPaints);
    assert.ok(lionFills.length > 0, "Cells beside the lion must still light up.");
    assert.ok(lionFills.every(fill => fill.x + fill.width <= lion.x + 0.75 || fill.x >= lion.x + lion.width - 0.75
      || fill.y + fill.height <= lion.y + 0.75 || fill.y >= lion.y + lion.height - 0.75),
      "The trail must stay out from behind the lion.");
    await page.waitForTimeout(750);
    assert.equal(await hasColor(page), false, "Cells lit on the way to the lion must fade out.");

    // Color must not show through the search bar, logos or header buttons, even
    // on a fast sweep across them. Cells lit beside them fade out as usual.
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 950 });
      await settle(page);
      const unit = await page.evaluate(() => parseFloat(document.documentElement.style.getPropertyValue('--grid-unit')));
      for (const selector of ['.project-search-field', '.technology-loop', '.header-nav']) {
        await page.locator(selector).scrollIntoViewIfNeeded();
        await settle(page);
        const bounds = await page.locator(selector).boundingBox();
        const y = bounds.y + bounds.height / 2;
        await page.evaluate(() => { window.trailPaints = []; });
        await page.mouse.move(Math.max(1, bounds.x - unit * 1.5), y);
        await settle(page);
        await page.mouse.move(bounds.x + 2, y);
        await settle(page);
        await page.mouse.move(bounds.x + bounds.width - 2, y);
        await settle(page);
        const fills = await page.evaluate(() => window.trailPaints);
        // Narrow screens leave no open cell beside the search bar.
        if (width === 1440) assert.ok(fills.length > 0, `Cells beside ${selector} must still light up.`);
        assert.ok(fills.every(fill => fill.x + fill.width <= bounds.x + 0.75 || fill.x >= bounds.x + bounds.width - 0.75
          || fill.y + fill.height <= bounds.y + 0.75 || fill.y >= bounds.y + bounds.height - 0.75),
          `The trail must stay out from under ${selector} at ${width}px.`);
        await page.waitForTimeout(750);
        assert.equal(await hasColor(page), false, `Cells lit on the way to ${selector} must fade out.`);
      }
    }
    await page.setViewportSize({ width: 1440, height: 950 });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await settle(page);

    // Positions read during an entrance animation must not stick: the open row
    // between the search bar and first card lights up once they have settled.
    await page.evaluate(async () => {
      const moved = [document.querySelector('.project-search-field'), document.querySelector('.project-frame')];
      moved.forEach(element => { element.style.translate = '0 18px'; });
      window.dispatchEvent(new Event('resize'));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      moved.forEach(element => { element.style.translate = ''; });
    });
    const search = await page.locator('.project-search-field').boundingBox();
    const openY = search.y + search.height + sweepUnit / 2;
    await page.evaluate(() => { window.trailPaints = []; });
    await page.mouse.move(search.x + 4, openY);
    await settle(page);
    await page.mouse.move(search.x + search.width - 4, openY);
    await settle(page);
    const openColumns = await page.evaluate(y => new Set(window.trailPaints
      .filter(fill => fill.y < y && fill.y + fill.height > y).map(fill => fill.x)).size, openY);
    assert.equal(openColumns, Math.round(search.width / sweepUnit), "The whole row under the search bar must light up.");

    await page.mouse.move(5, 20);
    await settle(page);
    assert.equal(await hasColor(page), true);
    await page.locator('.project-box-summary').first().hover();
    await settle(page);
    assert.equal(await hasColor(page), false, "Entering card text must immediately clear the trail.");
    await page.locator('.project-expand-button').first().hover();
    await settle(page);
    assert.equal(await hasColor(page), false, "Card controls must not activate the grid trail.");
    const frameBounds = await page.locator('.project-frame').first().boundingBox();
    await page.mouse.move(frameBounds.x + 1, frameBounds.y + 2);
    await settle(page);
    assert.equal(await hasColor(page), false, "The frame padding must also suppress the grid trail.");
    await page.mouse.move(5, 40);
    await settle(page);
    assert.equal(await hasColor(page), true, "The trail should resume in open areas after leaving a card.");

    await page.locator('.project-expand-button').first().click();
    await page.getByRole('dialog').waitFor();
    await page.mouse.move(30, 150);
    await settle(page);
    assert.equal(await hasColor(page), false, "Moving over an expanded project must not paint the background.");
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    await page.mouse.move(80, 150);
    await settle(page);
    assert.equal(await hasColor(page), true);
    await page.evaluate(() => window.scrollTo(0, 100));
    await settle(page);
    assert.equal(await hasColor(page), false, "Scrolling must clear stale cells instead of detaching them from the grid.");
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.mouse.move(100, 170);
    await settle(page);
    assert.equal(await hasColor(page), false, "Reduced motion must disable the decorative trail.");
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await settle(page);
    await page.mouse.move(130, 170);
    await settle(page);
    assert.equal(await hasColor(page), true, "The trail must resume when reduced motion is switched off.");
    await page.close();
  }
  const touchPage = await browser.newPage({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
  await touchPage.route("**/emblem-scene-*.js", route => route.abort());
  await touchPage.goto(baseUrl, { waitUntil: "networkidle" });
  await touchPage.locator('.grid-pointer-trail').waitFor({ state: "attached" });
  await touchPage.evaluate(() => window.dispatchEvent(new PointerEvent('pointermove', { clientX: 100, clientY: 100, pointerType: 'touch' })));
  await settle(touchPage);
  assert.equal(await hasColor(touchPage), false, "Touch scrolling must not activate the pointer trail.");
  await touchPage.close();
  console.log("Grid trail passed: coordinates, visible fills, idle fade, unchanged background, dialogs, scroll, reduced motion, and touch.");
} finally {
  await browser?.close();
  server?.kill("SIGTERM");
}

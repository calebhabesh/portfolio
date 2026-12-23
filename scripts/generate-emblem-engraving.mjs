// Bakes ካሌብ (Caleb) as if someone scratched it into the back of the lion with a
// sharp tool. Red and green hold the groove's slope, and blue its depth. Rerun
// after changing the text or its size:  npm run generate:engraving
// Needs "Noto Sans Ethiopic" installed, so builds use the committed texture.
import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import { ENGRAVING } from "../src/emblem-engraving.js";
import { seededRandom } from "../src/maze-pathfinding.js";

const TEXT = "ካሌብ";
const WIDTH = 768, HEIGHT = Math.round(WIDTH * ENGRAVING.height / ENGRAVING.width);
const OVERSAMPLE = 2;
const width = WIDTH * OVERSAMPLE, height = HEIGHT * OVERSAMPLE;
const random = seededRandom(20617);
const between = (low, high) => low + random() * (high - low);
const mix = (a, b, t) => a + (b - a) * t;

// Smooth random drift for wobbling lines and changing pressure.
function createNoise() {
  const values = Float32Array.from({ length: 4096 }, () => random() * 2 - 1);
  const at = (x, y) => values[(((x * 73) ^ (y * 151)) & 4095)];
  return (x, y) => {
    const cellX = Math.floor(x), cellY = Math.floor(y), fx = x - cellX, fy = y - cellY;
    const tx = fx * fx * (3 - 2 * fx), ty = fy * fy * (3 - 2 * fy);
    return mix(mix(at(cellX, cellY), at(cellX + 1, cellY), tx), mix(at(cellX, cellY + 1), at(cellX + 1, cellY + 1), tx), ty);
  };
}

const glyphs = await sharp({ text: { text: TEXT, font: "Noto Sans Ethiopic Light", width: Math.round(width * 0.76), height: Math.round(height * 0.7), rgba: true } })
  .png().toBuffer({ resolveWithObject: true });
if (glyphs.info.width < width * 0.4) throw new Error("The Ethiopic text did not render. Is Noto Sans Ethiopic installed?");
const alpha = await sharp({ create: { width, height, channels: 4, background: "#0000" } })
  .composite([{ input: glyphs.data, gravity: "center" }]).extractChannel("alpha").raw().toBuffer();

// Thin the letters to the single path a tool would follow (Zhang-Suen).
const line = Uint8Array.from(alpha, value => value > 127 ? 1 : 0);
const around = [-width, -width + 1, 1, width + 1, width, width - 1, -1, -width - 1];
for (let changed = true; changed;) {
  changed = false;
  for (const pass of [0, 1]) {
    const remove = [];
    for (let i = width + 1; i < line.length - width - 1; i++) {
      if (!line[i]) continue;
      const near = around.map(offset => line[i + offset]);
      const count = near.reduce((sum, value) => sum + value, 0);
      const turns = near.filter((value, index) => !value && near[(index + 1) % 8]).length;
      const [north, , east, , south, , west] = near;
      if (count < 2 || count > 6 || turns !== 1) continue;
      if (pass ? north && west && (east || south) : east && south && (north || west)) continue;
      remove.push(i);
    }
    for (const i of remove) line[i] = 0;
    changed ||= remove.length > 0;
  }
}

// Find the gaps between letters, so each can sit slightly differently.
const columns = Array.from({ length: width }, (_, x) => { for (let y = 0; y < height; y++) if (line[y * width + x]) return true; return false; });
const first = columns.indexOf(true), last = columns.lastIndexOf(true);
const gaps = [];
for (let x = first; x < last; x++) {
  if (columns[x]) continue;
  let end = x;
  while (!columns[end]) end++;
  gaps.push({ middle: (x + end) / 2, size: end - x });
  x = end;
}
const cuts = gaps.sort((a, b) => b.size - a.size).slice(0, [...TEXT].length - 1).map(({ middle }) => middle).sort((a, b) => a - b);
if (cuts.length !== [...TEXT].length - 1) throw new Error("The letters could not be told apart.");
const bounds = [first - 40, ...cuts, last + 40];

// Let the tool slip a little past the ends of its strokes.
const ends = [];
for (let i = width + 1; i < line.length - width - 1; i++) {
  if (line[i] && around.filter(offset => line[i + offset]).length === 1) ends.push(i);
}
for (const end of ends) {
  let previous = -1, current = end;
  for (let step = 0; step < 26; step++) {
    const next = around.map(offset => current + offset).find(i => line[i] && i !== previous);
    if (next === undefined) break;
    [previous, current] = [current, next];
  }
  const dx = end % width - current % width, dy = Math.floor(end / width) - Math.floor(current / width);
  const span = Math.hypot(dx, dy) || 1, slip = between(3, 20);
  const letter = bounds.findIndex((bound, index) => end % width >= bound && end % width <= bounds[index + 1]);
  for (let step = 0; step < slip; step++) {
    const x = Math.round(end % width + dx / span * step), y = Math.round(Math.floor(end / width) + dy / span * step);
    // Never reach toward the next letter, which would change the spelling.
    if (x > bounds[letter] + 34 && x < bounds[letter + 1] - 34 && y > 0 && y < height - 1) line[y * width + x] = 1;
  }
}

// Distance from everywhere to a letter's path.
function distanceTo(from, to) {
  const distance = new Float32Array(width * height).fill(1e6);
  for (let i = 0; i < line.length; i++) if (line[i] && i % width >= from && i % width <= to) distance[i] = 0;
  const relax = (index, neighbor, cost) => { distance[index] = Math.min(distance[index], distance[neighbor] + cost); };
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    relax(i, i - 1, 1); relax(i, i - width, 1); relax(i, i - width - 1, Math.SQRT2); relax(i, i - width + 1, Math.SQRT2);
  }
  for (let y = height - 2; y > 0; y--) for (let x = width - 2; x > 0; x--) {
    const i = y * width + x;
    relax(i, i + 1, 1); relax(i, i + width, 1); relax(i, i + width + 1, Math.SQRT2); relax(i, i + width - 1, Math.SQRT2);
  }
  return distance;
}

const depth = new Float32Array(width * height);
const SPREAD = 62; // Extra room between letters, so none run together.
const GROOVE = 25; // Half-width of a firm scratch, in working pixels.
for (let letter = 0; letter < bounds.length - 1; letter++) {
  const from = bounds[letter], to = bounds[letter + 1];
  const distance = distanceTo(from, to);
  const centerX = (from + to) / 2, centerY = height / 2;
  const tilt = between(-0.075, 0.075), size = between(0.92, 1.07), dropX = (letter - (bounds.length - 2) / 2) * SPREAD + between(-8, 8), dropY = between(-16, 16);
  // One firm pass, then a lighter one that follows it only roughly.
  for (const [strength, stray] of [[1, 0], [0.5, 9]]) {
    const wobbleX = createNoise(), wobbleY = createNoise(), pressure = createNoise(), chatter = createNoise();
    const shiftX = between(-stray, stray), shiftY = between(-stray, stray);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const dx = (x - centerX - dropX - shiftX) / size, dy = (y - centerY - dropY - shiftY) / size;
      const sourceX = Math.round(centerX + dx * Math.cos(tilt) + dy * Math.sin(tilt) + wobbleX(x / 95, y / 95) * 11 + wobbleX(x / 27 + 40, y / 27) * 2.6);
      const sourceY = Math.round(centerY - dx * Math.sin(tilt) + dy * Math.cos(tilt) + wobbleY(x / 95, y / 95) * 11 + wobbleY(x / 27 + 40, y / 27) * 2.6);
      if (sourceX < 0 || sourceY < 0 || sourceX >= width || sourceY >= height) continue;
      let press = 0.78 + pressure(x / 70, y / 70) * 0.42 + chatter(x / 13, y / 13) * 0.12;
      // The second pass comes and goes.
      if (stray) press = Math.max(0, pressure(x / 120, y / 120) * 1.5 + 0.1);
      const cut = Math.max(0, 1 - distance[sourceY * width + sourceX] / (GROOVE * (0.45 + press * 0.6))) * Math.min(1.15, press) * strength;
      const i = y * width + x;
      depth[i] = Math.max(depth[i], Math.min(1, cut));
    }
  }
}

let soft = depth;
for (const step of [1, width]) {
  const source = soft;
  soft = source.map((value, i) => i < step || i >= source.length - step ? value : (source[i - step] + 2 * value + source[i + step]) / 4);
}
const encode = value => Math.max(0, Math.min(255, Math.round((value * 0.5 + 0.5) * 255)));
const pixels = Buffer.alloc(width * height * 3);
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const i = y * width + x;
  const inner = x > 0 && y > 0 && x < width - 1 && y < height - 1;
  // Slopes in image space, scaled so a firm scratch's wall is close to 1.
  pixels[i * 3] = encode(inner ? (soft[i + 1] - soft[i - 1]) / 2 * GROOVE : 0);
  pixels[i * 3 + 1] = encode(inner ? (soft[i + width] - soft[i - width]) / 2 * GROOVE : 0);
  pixels[i * 3 + 2] = Math.round(soft[i] * 255);
}
const packed = await sharp(pixels, { raw: { width, height, channels: 3 } }).resize(WIDTH, HEIGHT)
  .webp({ quality: 92, effort: 6, smartSubsample: true }).toBuffer();
await writeFile(new URL("../src/assets/emblem-textures/engraving.webp", import.meta.url), packed);
console.log(`Etched ${TEXT} (${WIDTH}x${HEIGHT}, ${(packed.length / 1024).toFixed(1)} KiB).`);

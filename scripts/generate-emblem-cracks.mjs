// Bakes the cracks in the lion as a distance field. Red holds the distance to
// the nearest crack wall, above half inside the opening and below it outside, and
// green how far along the crack a point lies, from its origin to its tip, and blue
// the reach of the light over the metal beside it. The
// shader traces into the opening, so a wide crack is also a deep one. It projects
// the map straight through the model, so each crack shows on both faces and across
// the rim. Rerun after changing a path:  npm run generate:cracks
import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import { seededRandom } from "../src/maze-pathfinding.js";

// The map covers -1 to 1 in the model's own coordinates, like the relief maps.
const SIZE = 1024, OVERSAMPLE = 2;
const size = SIZE * OVERSAMPLE, unit = size / 2;
// Distances up to this far from a wall are stored. Must match CRACK_RANGE in
// src/emblem-textures.js.
const RANGE = 0.02;
// How far the light spreads over the metal beside a crack.
const REACH = 0.05;
// Scales every crack's width below. Lower is finer.
const WEIGHT = 1.55;
const random = seededRandom(1974);

// Damage, not decoration: one break that tears across plates, a few strays of
// very unequal size bunched toward it, and wide areas left whole. Resist evening
// these out. `kinks` is how sharply a crack wanders and `splits` how many
// splinters leave it. Add new ones at the end: each crack's shape depends on
// those before it.
const CRACKS = [
  { path: [[0.870, 0.335], [0.735, 0.235], [0.610, 0.225], [0.455, 0.085], [0.345, 0.120], [0.265, 0.035]], width: 0.0104, kinks: 0.55, splits: 5 },
  { path: [[0.690, 0.215], [0.715, 0.110], [0.665, 0.030]], width: 0.0050, kinks: 0.7, splits: 1 },
  { path: [[0.440, 0.945], [0.395, 0.850], [0.405, 0.790]], width: 0.0058, kinks: 0.4, splits: 1 },
  { path: [[-0.345, 0.520], [-0.285, 0.435], [-0.300, 0.350], [-0.245, 0.262]], width: 0.0082, kinks: 0.75, splits: 3 },
  { path: [[-0.655, -0.420], [-0.560, -0.330], [-0.575, -0.215], [-0.490, -0.140]], width: 0.0046, kinks: 0.35, splits: 1 },
  { path: [[-0.735, 0.165], [-0.690, 0.130], [-0.680, 0.095]], width: 0.0032, kinks: 0.6, splits: 0 },
  { path: [[0.205, -0.375], [0.180, -0.315], [0.215, -0.270]], width: 0.0060, kinks: 0.8, splits: 1 },
  // Carries the lower green crack out to the rim, meeting it at its own width.
  { path: [[-0.830, -0.525], [-0.730, -0.485], [-0.655, -0.420]], width: 0.0070, tip: 0.0046, kinks: 0.4, splits: 0 },
  { path: [[-0.375, 0.965], [-0.300, 0.865], [-0.325, 0.785], [-0.230, 0.705]], width: 0.0072, kinks: 0.6, splits: 2 },
  { path: [[0.720, -0.610], [0.590, -0.520], [0.500, -0.555], [0.400, -0.455], [0.340, -0.475]], width: 0.0078, kinks: 0.5, splits: 2 },
];

// Break a line into ever smaller, unevenly placed kinks. Later kinks are sharper
// for their size, so the line runs nearly straight and then snaps aside.
function fracture(points, roughness, rounds) {
  let path = points;
  for (let round = 0; round < rounds; round += 1) {
    path = path.flatMap((point, index) => {
      const next = path[index + 1];
      if (!next) return [point];
      const dx = next[0] - point[0], dy = next[1] - point[1];
      const along = 0.25 + random() * 0.5, aside = (random() - 0.5) * roughness;
      return [point, [point[0] + dx * along - dy * aside, point[1] + dy * along + dx * aside]];
    });
  }
  return path;
}

const lengthOf = (path) => path.slice(1).reduce((total, [x, y], index) => total + Math.hypot(x - path[index][0], y - path[index][1]), 0);

// Give each point a half width. Broken metal gapes and pinches as it runs, and
// narrows fastest close to the tip.
function open(path, from, to) {
  const total = lengthOf(path);
  let run = 0;
  return path.map(([x, y], index) => {
    if (index) run += Math.hypot(x - path[index - 1][0], y - path[index - 1][1]);
    const progress = run / total;
    const gape = index && index < path.length - 1 ? 0.68 + random() * 0.55 : 1;
    return { x, y, progress, half: (to + (from - to) * (1 - progress) ** 0.7) * gape };
  });
}

// Splinters leave a crack forward at a sharp angle, on either side, and take less
// of its width each time they split.
function splinter(points, length, start, end, count, strokes) {
  for (let branch = 0; branch < count; branch += 1) {
    const side = random() < 0.5 ? -1 : 1;
    const at = 0.12 + random() * 0.76;
    const index = Math.max(1, Math.min(points.length - 2, Math.round(at * (points.length - 1))));
    const { x, y, half, progress } = points[index];
    const before = points[Math.max(0, index - 3)], after = points[Math.min(points.length - 1, index + 3)];
    const angle = Math.atan2(after.y - before.y, after.x - before.x) + side * (0.55 + random() * 0.6);
    const reach = length * (0.07 + random() ** 2 * 0.27), bend = angle - side * (0.2 + random() * 0.35);
    const middle = [x + Math.cos(angle) * reach * 0.5, y + Math.sin(angle) * reach * 0.5];
    const tip = [middle[0] + Math.cos(bend) * reach * 0.5, middle[1] + Math.sin(bend) * reach * 0.5];
    const child = open(fracture([[x, y], middle, tip], 0.45, 2), half * 0.62, 0);
    const childStart = start + (end - start) * progress;
    strokes.push({ points: child, start: childStart, end: 1 });
    if (count > 1 && random() < 0.6) splinter(child, reach * 1.6, childStart, 1, 1, strokes);
  }
}

const strokes = CRACKS.flatMap(({ path, width, tip = 0, kinks, splits }) => {
  const line = fracture(path, kinks, 3), main = open(line, width * WEIGHT, tip * WEIGHT);
  const strokes = [{ points: main, start: 0, end: 1 }];
  splinter(main, lengthOf(line), 0, 1, splits, strokes);
  return strokes;
});

const nearest = new Float32Array(size * size).fill(-1), along = new Float32Array(size * size), light = new Float32Array(size * size);
for (const { points, start, end } of strokes) {
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1], b = points[index];
    const ax = (a.x + 1) * unit, ay = (1 - a.y) * unit, bx = (b.x + 1) * unit, by = (1 - b.y) * unit;
    const span = (bx - ax) ** 2 + (by - ay) ** 2;
    const margin = (REACH + Math.max(a.half, b.half)) * unit;
    for (let y = Math.max(0, Math.floor(Math.min(ay, by) - margin)); y < Math.min(size, Math.max(ay, by) + margin); y += 1) {
      for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - margin)); x < Math.min(size, Math.max(ax, bx) + margin); x += 1) {
        const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / span));
        const distance = Math.hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t) / unit;
        const half = a.half + (b.half - a.half) * t, value = half - distance;
        const i = y * size + x;
        // A thin crack holds less light.
        light[i] = Math.max(light[i], Math.max(0, 1 - distance / REACH) ** 3 * Math.min(1, half / 0.006));
        if (value <= nearest[i]) continue;
        nearest[i] = value;
        along[i] = start + (end - start) * (a.progress + (b.progress - a.progress) * t);
      }
    }
  }
}

const pixels = Buffer.alloc(size * size * 3);
for (let i = 0; i < nearest.length; i += 1) {
  pixels[i * 3] = Math.round(Math.max(0, Math.min(1, 0.5 + nearest[i] / (2 * RANGE))) * 255);
  pixels[i * 3 + 1] = Math.round(along[i] * 255);
  pixels[i * 3 + 2] = Math.round(light[i] * 255);
}
// Lossy compression would ripple the walls.
const packed = await sharp(pixels, { raw: { width: size, height: size, channels: 3 } }).resize(SIZE, SIZE, { kernel: "linear" })
  .webp({ lossless: true, effort: 6 }).toBuffer();
await writeFile(new URL("../src/assets/emblem-textures/cracks.webp", import.meta.url), packed);
console.log(`Cracked the lion in ${CRACKS.length} places (${(packed.length / 1024).toFixed(1)} KiB).`);

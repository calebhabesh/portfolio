// Bakes the hairline cracks in the lion. Red holds a crack's depth, green the
// reach of the light inside it, and blue how far along the crack a point lies,
// from its origin to its tip. The shader projects the map straight through the
// model, so each crack shows on both faces and across the rim. Rerun after
// changing a path:  npm run generate:cracks
import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import { seededRandom } from "../src/maze-pathfinding.js";

// The map covers -1 to 1 in the model's own coordinates, like the relief maps.
const SIZE = 1024, OVERSAMPLE = 2;
const size = SIZE * OVERSAMPLE, unit = size / 2;
// How far the light spreads over the metal beside a crack.
const REACH = 0.05;
// Scales every crack's width below. Lower is finer.
const WEIGHT = 0.8;
const random = seededRandom(1974);

// Scattered unevenly over every part of the lion, long ones among short. Each
// starts on a rim or seam and stays inside one plate, and most die out there.
// `fork` leaves the crack at a share of its length. The shader keeps them off the name
// on the back.
const CRACKS = [
  // Red, from the crown down.
  { path: [[0.410, 0.940], [0.345, 0.840], [0.270, 0.790], [0.235, 0.715]], width: 0.0062 },
  { path: [[0.710, 0.660], [0.645, 0.625], [0.612, 0.580]], width: 0.0050 },
  { path: [[0.465, 0.400], [0.545, 0.340], [0.590, 0.350]], width: 0.0046 },
  { path: [[0.845, 0.305], [0.752, 0.232], [0.716, 0.115], [0.668, 0.052], [0.654, -0.045]], width: 0.0072, tip: 0.003, fork: { at: 0.47, to: [[-0.052, -0.012], [-0.088, 0.022]] } },
  { path: [[0.825, -0.240], [0.705, -0.270], [0.640, -0.205], [0.555, -0.195]], width: 0.0062 },
  { path: [[0.335, -0.600], [0.420, -0.520], [0.495, -0.475]], width: 0.0055 },
  { path: [[0.320, -0.650], [0.220, -0.700], [0.150, -0.660]], width: 0.0052 },
  // Green, from the crown down.
  { path: [[-0.065, 1.000], [-0.045, 0.920], [-0.022, 0.875]], width: 0.0046 },
  { path: [[-0.095, 0.790], [-0.190, 0.785], [-0.250, 0.725], [-0.330, 0.745]], width: 0.0058 },
  { path: [[-0.485, 0.760], [-0.455, 0.690], [-0.415, 0.655]], width: 0.0048 },
  { path: [[-0.810, 0.290], [-0.705, 0.225], [-0.660, 0.150], [-0.595, 0.130]], width: 0.0068, fork: { at: 0.45, to: [[0.045, 0.030], [0.060, 0.075]] } },
  { path: [[-0.885, -0.105], [-0.805, -0.060], [-0.765, -0.075]], width: 0.0050 },
  { path: [[-0.450, -0.240], [-0.550, -0.200], [-0.610, -0.265], [-0.705, -0.235]], width: 0.0064, fork: { at: 0.55, to: [[0.012, -0.050], [-0.006, -0.095]] } },
  { path: [[-0.605, -0.500], [-0.500, -0.470], [-0.440, -0.520], [-0.385, -0.490]], width: 0.0060 },
  { path: [[-0.330, -0.720], [-0.225, -0.690], [-0.150, -0.745]], width: 0.0054 },
  { path: [[0.480, -0.300], [0.565, -0.345], [0.610, -0.420]], width: 0.0052 },
  // The gold face. Wider, since gold light stands out least on gold.
  { path: [[0.385, 0.500], [0.345, 0.435], [0.350, 0.375], [0.290, 0.320]], width: 0.0090 },
  { path: [[-0.335, 0.525], [-0.275, 0.450], [-0.300, 0.390], [-0.235, 0.330]], width: 0.0084 },
  { path: [[0.025, 0.480], [0.055, 0.390], [0.015, 0.320], [0.050, 0.240]], width: 0.0088, fork: { at: 0.5, to: [[-0.045, -0.025], [-0.075, -0.075]] } },
  { path: [[0.145, -0.030], [0.065, 0.010], [0.030, 0.080], [-0.040, 0.100]], width: 0.0080 },
  { path: [[-0.515, 0.070], [-0.430, 0.030], [-0.385, -0.030], [-0.290, -0.050]], width: 0.0092, fork: { at: 0.45, to: [[0.040, 0.045], [0.085, 0.055]] } },
  { path: [[0.515, 0.130], [0.420, 0.095], [0.375, 0.030], [0.285, 0.040]], width: 0.0086 },
  { path: [[0.350, -0.190], [0.275, -0.165], [0.220, -0.225], [0.140, -0.210]], width: 0.0084 },
  { path: [[-0.200, -0.365], [-0.165, -0.295], [-0.205, -0.235], [-0.160, -0.180]], width: 0.0082 },
  { path: [[0.130, -0.600], [0.070, -0.525], [0.090, -0.465], [0.020, -0.430]], width: 0.0080 },
];

// Break a line into ever smaller, unevenly placed kinks, as metal tears.
function fracture(points, roughness, rounds) {
  let path = points;
  for (let round = 0; round < rounds; round += 1) {
    path = path.flatMap((point, index) => {
      const next = path[index + 1];
      if (!next) return [point];
      const dx = next[0] - point[0], dy = next[1] - point[1];
      const along = 0.35 + random() * 0.3, aside = (random() - 0.5) * roughness;
      return [point, [point[0] + dx * along - dy * aside, point[1] + dy * along + dx * aside]];
    });
  }
  return path;
}

const strokes = CRACKS.flatMap(({ path, width, tip = 0, fork }) => {
  const main = fracture(path, 0.55, 4);
  const strokes = [{ path: main, from: width, to: tip, start: 0, end: tip ? 0.6 : 1 }];
  if (fork) {
    const [x, y] = main[Math.round((main.length - 1) * fork.at)];
    strokes.push({ path: fracture([[x, y], ...fork.to.map(([dx, dy]) => [x + dx, y + dy])], 0.5, 3), from: 0.004, to: 0, start: fork.at, end: 1 });
  }
  return strokes;
});

const depth = new Float32Array(size * size), light = new Float32Array(size * size), along = new Float32Array(size * size);
for (const { path, from, to, start, end } of strokes) {
  const points = path.map(([x, y]) => [(x + 1) * unit, (1 - y) * unit]);
  const lengths = [0];
  for (let index = 1; index < points.length; index += 1) {
    lengths.push(lengths[index - 1] + Math.hypot(points[index][0] - points[index - 1][0], points[index][1] - points[index - 1][1]));
  }
  const margin = REACH * unit;
  for (let index = 1; index < points.length; index += 1) {
    const [ax, ay] = points[index - 1], [bx, by] = points[index];
    const span = lengths[index] - lengths[index - 1];
    for (let y = Math.max(0, Math.floor(Math.min(ay, by) - margin)); y < Math.min(size, Math.max(ay, by) + margin); y += 1) {
      for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - margin)); x < Math.min(size, Math.max(ax, bx) + margin); x += 1) {
        const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / (span * span)));
        const distance = Math.hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t) / unit;
        const progress = (lengths[index - 1] + span * t) / lengths.at(-1);
        const half = (from + (to - from) * progress) * WEIGHT;
        const i = y * size + x;
        // A thin crack is also shallow, so it fades out instead of ending bluntly.
        const strength = Math.min(1, half / 0.003);
        depth[i] = Math.max(depth[i], Math.max(0, 1 - distance / Math.max(half, 0.0012)) * strength);
        const glow = Math.max(0, 1 - distance / REACH) ** 3 * strength;
        if (glow > light[i]) {
          light[i] = glow;
          along[i] = start + (end - start) * progress;
        }
      }
    }
  }
}

const pixels = Buffer.alloc(size * size * 3);
for (let i = 0; i < depth.length; i += 1) {
  pixels[i * 3] = Math.round(depth[i] * 255);
  pixels[i * 3 + 1] = Math.round(light[i] * 255);
  pixels[i * 3 + 2] = Math.round(along[i] * 255);
}
const packed = await sharp(pixels, { raw: { width: size, height: size, channels: 3 } }).resize(SIZE, SIZE)
  .webp({ quality: 88, effort: 6, smartSubsample: true }).toBuffer();
await writeFile(new URL("../src/assets/emblem-textures/cracks.webp", import.meta.url), packed);
console.log(`Cracked the lion in ${CRACKS.length} places (${(packed.length / 1024).toFixed(1)} KiB).`);

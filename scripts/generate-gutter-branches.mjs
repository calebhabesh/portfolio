// Bakes the page-tall acacia limbs along the outer edges of the gutter mazes.
// Each is modeled as a height field with bark, knots, stubs, and thorns, then
// lit from the upper left. A few leafy sprigs are drawn over the lit wood. The
// top and bottom join, so a limb can repeat.
import { mkdir } from "node:fs/promises";
import sharp from "sharp";
import { BRANCH_ART } from "../src/gutter-branch-art.js";

const { cell: CELL, limbCells, limbWidth, limbVariants } = BRANCH_ART;
const OVERSAMPLE = 2;
const S = 2 * OVERSAMPLE; // Working pixels per CSS pixel; saved at 2x.
const output = new URL("../src/assets/gutter-branches/", import.meta.url);

const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const smooth = (low, high, value) => {
  const t = clamp((value - low) / (high - low));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(x, y, seed) {
  let value = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}
// Value noise that can repeat along x, so a limb tiles without a seam.
function noise(x, y, seed, period = 0) {
  const cellX = Math.floor(x), cellY = Math.floor(y);
  const fx = x - cellX, fy = y - cellY;
  const tx = fx * fx * (3 - 2 * fx), ty = fy * fy * (3 - 2 * fy);
  const wrap = value => period ? ((value % period) + period) % period : value;
  const x0 = wrap(cellX), x1 = wrap(cellX + 1);
  return mix(mix(hash(x0, cellY, seed), hash(x1, cellY, seed), tx), mix(hash(x0, cellY + 1, seed), hash(x1, cellY + 1, seed), tx), ty);
}

function createField(width, height) {
  const size = width * height;
  return { width, height, relief: new Float32Array(size).fill(-1), color: new Float32Array(size * 3) };
}

// Stamp one branch into the field. `at(s)` gives its center and radius, `length`
// its span, and `period` the span after which its bark repeats.
function stampBranch(field, { at, length, seed, period = 0, knots = [], from = 0, to = length, pale = 0 }) {
  const { width, height, relief, color } = field;
  const nearest = new Map();
  const step = 1.5;
  for (let s = from; s < to; s += step) {
    const a = at(s), b = at(s + step);
    const dx = b.x - a.x, dy = b.y - a.y, span = Math.hypot(dx, dy) || 1;
    const reach = a.r * 1.25 + 2;
    for (let y = Math.max(0, Math.floor(a.y - reach)); y <= Math.min(height - 1, a.y + reach); y++) {
      for (let x = Math.max(0, Math.floor(a.x - reach)); x <= Math.min(width - 1, a.x + reach); x++) {
        const px = x - a.x, py = y - a.y;
        const along = clamp((px * dx + py * dy) / (span * span));
        const side = (px * -dy + py * dx) / span;
        const distance = Math.hypot(px - dx * along, py - dy * along) / a.r;
        const index = y * width + x;
        const known = nearest.get(index);
        if (!known || distance < known.distance) nearest.set(index, { distance, s: s + along * step, u: Math.sign(side || 1) * distance, r: a.r });
      }
    }
  }
  // Fissures run along the grain, so stretch the noise lengthwise.
  const repeat = scale => period ? Math.round(period / scale) : 0;
  const lengthwise = (s, scale) => period ? s / period * repeat(scale) : s / scale;
  for (const [index, { s, u, r }] of nearest) {
    const wide = r / S;
    const ragged = (noise(lengthwise(s, 9 * S), u > 0 ? 3 : 9, seed + 1, repeat(9 * S)) - 0.5) * 0.24
      + (noise(lengthwise(s, 2.6 * S), u > 0 ? 5 : 13, seed + 2, repeat(2.6 * S)) - 0.5) * 0.16;
    const edge = Math.abs(u) / (1 + ragged);
    if (edge >= 1) continue;
    const round = Math.sqrt(1 - edge * edge);
    let around = Math.asin(clamp(u / (1 + ragged), -1, 1)) * wide * 0.75;
    let grain = s;
    let knotDark = 0, bulge = 0;
    for (const knot of knots) {
      let offset = s - knot.s;
      if (period) offset -= Math.round(offset / period) * period;
      const across = u * r - knot.u * r;
      const rho = Math.hypot(offset / 1.5, across) / knot.size;
      if (rho > 2.4) continue;
      // Grain flows around a knot, which sits proud with a dark, sunken eye.
      const pull = Math.exp(-rho * rho * 0.9);
      around += Math.sign(across || 1) * pull * 1.6;
      bulge += Math.exp(-((rho - 0.95) ** 2) * 7) * 0.24 - Math.exp(-rho * rho * 5) * 0.3;
      knotDark = Math.max(knotDark, smooth(0.72, 0.2, rho), Math.exp(-((rho - 1.45) ** 2) * 26) * 0.5);
    }
    const warp = (noise(lengthwise(grain, 14 * S), around * 0.5, seed + 3, repeat(14 * S)) - 0.5) * 2.4;
    const plates = noise(lengthwise(grain, 8.5 * S), around * 1.05 + warp, seed + 4, repeat(8.5 * S));
    const fibers = noise(lengthwise(grain, 5 * S), around * 2.7 + warp * 1.6, seed + 5, repeat(5 * S));
    const grit = noise(lengthwise(grain, 0.9 * S), around * 3.2, seed + 6, repeat(0.9 * S));
    // Narrow valleys where the noise crosses its midpoint make long cracks.
    const crack = 1 - smooth(0.02, 0.17, Math.abs(plates - 0.5));
    const split = 1 - smooth(0.01, 0.13, Math.abs(fibers - 0.5));
    const bark = (plates - 0.5) * 0.16 + (fibers - 0.5) * 0.12 + (grit - 0.5) * 0.05 - crack * 0.25 - split * 0.09;
    const height3d = r * (round + bulge * 0.7) + bark * Math.min(r, 7 * S) * smooth(0, 0.5, round) + 1;
    if (height3d <= relief[index]) continue;
    relief[index] = height3d;
    // Sun-bleached gray-brown bark, with warm wood showing in places.
    const bleached = smooth(0.35, 0.75, noise(lengthwise(s, 26 * S), around * 0.4 + 7, seed + 7, repeat(26 * S)));
    const warm = smooth(0.45, 0.8, noise(lengthwise(s, 17 * S), around * 0.6 + 21, seed + 8, repeat(17 * S)));
    const tone = 0.74 + plates * 0.3 + fibers * 0.22 + (grit - 0.5) * 0.16;
    const dark = clamp(crack * 0.72 + split * 0.3 + knotDark * 0.8);
    [[150, 114, 78], [192, 168, 134], [178, 118, 66], [56, 35, 22], [226, 208, 172]].reduce((base, next, layer) => {
      const amount = [0, bleached * 0.62, warm * 0.6, dark, pale][layer];
      const blended = base.map((value, channel) => mix(value, next[channel], amount));
      if (layer === 4) for (let channel = 0; channel < 3; channel++) color[index * 3 + channel] = blended[channel] * (pale ? 1 : tone);
      return blended;
    }, [150, 114, 78]);
  }
}

function taperedBranch(x, y, angle, length, startRadius, endRadius, random, bend = 0.5) {
  const phase = random() * 6, turn = (random() - 0.5) * bend;
  const points = [{ x, y }];
  let heading = angle;
  for (let s = 1; s <= length + 3; s++) {
    heading = angle + turn * (s / length) + Math.sin(s / length * 5 + phase) * bend * 0.35;
    points.push({ x: points[s - 1].x + Math.cos(heading), y: points[s - 1].y + Math.sin(heading) });
  }
  return s => {
    const index = clamp(Math.floor(s), 0, points.length - 2), t = s - index;
    return { x: mix(points[index].x, points[index + 1].x, t), y: mix(points[index].y, points[index + 1].y, t),
      r: Math.max(0.8, mix(startRadius, endRadius, clamp(s / length))) };
  };
}

// Side growth: snapped stubs, thin twigs, and the long pale thorns of an acacia.
function growSides(field, parent, spots, random, seed, repeats = [0]) {
  for (const { s, side, kind } of spots) {
    const here = parent(s), next = parent(s + 4);
    const heading = Math.atan2(next.y - here.y, next.x - here.x);
    const lean = kind === "thorn" ? 1.15 + random() * 0.5 : 0.55 + random() * 0.55;
    const angle = heading + side * lean;
    const [length, start, end] = {
      thorn: [(5 + random() * 4) * S, 0.75 * S, 0.12 * S],
      twig: [(11 + random() * 11) * S, here.r * 0.34, 0.45 * S],
      stub: [(6 + random() * 5) * S + here.r * 0.6, here.r * 0.52, here.r * 0.34],
    }[kind];
    const inset = here.r * (kind === "thorn" ? 0.8 : 0.35);
    const x = here.x + Math.cos(heading + side * Math.PI / 2) * inset;
    const y = here.y + Math.sin(heading + side * Math.PI / 2) * inset;
    const shape = taperedBranch(x, y, angle, length, start, end, random, kind === "thorn" ? 0.15 : 0.8);
    for (const shift of repeats) {
      stampBranch(field, { at: at => { const point = shape(at); return { ...point, y: point.y + shift }; }, length, seed: seed + Math.round(s), pale: kind === "thorn" ? 0.8 : 0 });
    }
  }
}

// Where the leaves grow, as fractions of a limb's length. The gaps are uneven on
// purpose. Keep sprigs off the ends, where the artwork repeats.
const SPRIGS = [
  [{ at: 0.09, side: 1, fronds: 4, size: 22 }, { at: 0.36, side: -1, fronds: 5, size: 25, pods: 2 },
    { at: 0.42, side: 1, fronds: 2, size: 14 }, { at: 0.67, side: 1, fronds: 3, size: 19 }, { at: 0.91, side: -1, fronds: 2, size: 17 }],
  [{ at: 0.17, side: -1, fronds: 3, size: 20 }, { at: 0.5, side: 1, fronds: 5, size: 25, pods: 1 },
    { at: 0.56, side: -1, fronds: 2, size: 15 }, { at: 0.83, side: -1, fronds: 4, size: 22 }],
];
// Dry olives near the lion's grass, away from the maze's own greens.
const LEAF_TONES = [[88, 98, 50], [108, 114, 58], [126, 128, 66], [146, 142, 78], [166, 148, 84]];

// Feathery acacia leaves: pairs of tiny leaflets along a curved stem. Returns
// SVG in CSS pixels, and stamps the woody spur each sprig grows from.
function growSprigs(field, parent, sprigs, random, seed) {
  const between = (low, high) => mix(low, high, random());
  const at = ({ x, y }) => `${x.toFixed(2)} ${y.toFixed(2)}`;
  const tone = (index, light) => `rgb(${LEAF_TONES[clamp(index, 0, 4)].map(value => Math.round(value * light)).join()})`;
  const frond = (x, y, angle, length) => {
    const bend = between(-0.7, 0.7), pairs = Math.round(length / 2.1), base = Math.floor(random() * 3);
    let point = { x, y }, stem = `M${at(point)}`, leaflets = "";
    for (let pair = 1; pair <= pairs; pair++) {
      const t = pair / pairs, heading = angle + bend * t;
      point = { x: point.x + Math.cos(heading) * length / pairs, y: point.y + Math.sin(heading) * length / pairs };
      stem += `L${at(point)}`;
      if (t < 0.16) continue;
      const size = (1.6 + Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.08)) * 2.5) * between(0.85, 1.12);
      for (const side of [-1, 1]) {
        if (random() < 0.05) continue; // A few leaflets have dropped.
        const lean = heading + side * between(0.95, 1.25);
        const tip = { x: point.x + Math.cos(lean) * size, y: point.y + Math.sin(lean) * size };
        // Leaflets tilted toward the upper left catch the sun.
        const light = 0.96 + 0.2 * (-Math.cos(lean) * 0.52 - Math.sin(lean) * 0.62) + between(-0.07, 0.07);
        const belly = lean + Math.PI / 2, wide = 1.7;
        const middle = { x: mix(point.x, tip.x, 0.55), y: mix(point.y, tip.y, 0.55) };
        const bulge = sign => at({ x: middle.x + Math.cos(belly) * wide * sign, y: middle.y + Math.sin(belly) * wide * sign });
        leaflets += `<path d="M${at(point)}Q${bulge(1)} ${at(tip)}Q${bulge(-1)} ${at(point)}Z" fill="${tone(base + (random() < 0.25 ? 1 : 0) + (t > 0.85 ? 1 : 0), light)}"/>`;
      }
    }
    return `<path d="${stem}" fill="none" stroke="rgb(112,98,54)" stroke-width=".65"/>${leaflets}`;
  };
  // The dry, curved seed pods of an acacia, pinched between seeds.
  const pod = (x, y, side, length) => {
    const steps = 44, turn = side * between(1.3, 2), start = Math.PI / 2 - side * 0.45;
    let point = { x, y }, dark = "", body = "", shine = "";
    for (let step = 0; step <= steps; step++) {
      const t = step / steps, heading = start + turn * t;
      point = { x: point.x + Math.cos(heading) * length / steps, y: point.y + Math.sin(heading) * length / steps };
      const seeds = 0.5 + 0.5 * Math.cos(t * Math.PI * 12);
      const radius = (0.95 + seeds * 0.4) * smooth(0, 0.14, t) * smooth(1.06, 0.84, t) + 0.3;
      const dot = (shift, size, color) => `<circle cx="${(point.x + shift).toFixed(2)}" cy="${(point.y + shift).toFixed(2)}" r="${size.toFixed(2)}" fill="rgb(${color.map(Math.round).join()})"/>`;
      dark += dot(0.15, radius + 0.25, [70, 42, 25]);
      body += dot(0, radius, [140, 90, 52].map(value => value * (0.88 + seeds * 0.16)));
      shine += dot(-0.3, radius * 0.42, [178, 130, 82]);
    }
    return dark + body + shine;
  };
  return sprigs.map(({ at: position, side, fronds, size, pods = 0 }, index) => {
    const s = position * field.height, here = parent(s);
    const outward = side > 0 ? 0 : Math.PI, rise = angle => outward - side * angle;
    const length = size * 0.5 * S;
    const spur = taperedBranch(here.x + side * here.r * 0.6, s, rise(between(0.35, 0.75)), length, 2 * S, 0.8 * S, random, 0.6);
    stampBranch(field, { at: spur, length, seed: seed + index * 17 });
    const place = amount => { const { x, y } = spur(length * amount); return [x / S, y / S]; };
    const leaves = Array.from({ length: fronds }, (_, leaf) => {
      const spread = fronds > 1 ? leaf / (fronds - 1) : 0.5;
      return frond(...place(mix(1, 0.5, Math.abs(spread - 0.5) * 2)), rise(mix(-0.8, 1.45, spread) + between(-0.2, 0.2)), size * between(0.72, 1.08));
    });
    const hanging = Array.from({ length: pods }, (_, index) => {
      const [x, y] = place(index ? 0.45 : 0.9);
      return pod(x, y, side, between(21, 25) - index * 6);
    });
    return [...leaves, ...hanging].join("");
  }).join("");
}

// Lay the leaves over the lit wood, with their shadow on the bark.
async function addLeaves(data, width, height, art) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width / 2} ${height / 2}">${art}</svg>`;
  const leaves = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer();
  const cover = await sharp(Buffer.from(svg)).ensureAlpha().extractChannel(3).blur(1.6).raw().toBuffer();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const index = (y * width + x) * 4;
    const leaf = leaves[index + 3] / 255, wood = data[index + 3] / 255 * (1 - leaf), alpha = leaf + wood;
    if (!alpha) continue;
    const shade = x >= 3 && y >= 4 ? 1 - cover[(y - 4) * width + x - 3] / 255 * 0.5 : 1;
    for (let channel = 0; channel < 3; channel++) {
      data[index + channel] = Math.round((leaves[index + channel] * leaf + data[index + channel] * shade * wood) / alpha);
    }
    data[index + 3] = Math.round(alpha * 255);
  }
}

async function save(field, name, shadow, leaves) {
  const { width, height, relief, color } = field;
  const at = (x, y) => {
    const row = (y + height) % height;
    return Math.max(0, relief[row * width + clamp(x, 0, width - 1)]);
  };
  const pixels = Buffer.alloc(width * height * 4);
  const light = [-0.52, -0.62, 0.59];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const index = y * width + x;
    if (relief[index] <= 0) continue;
    const here = relief[index];
    // Clamp the slope at silhouettes, where the field drops to the page.
    const dx = clamp((at(x + 1, y) - at(x - 1, y)) / 2, -2.4, 2.4);
    const dy = clamp((at(x, y + 1) - at(x, y - 1)) / 2, -2.4, 2.4);
    const scale = 1 / Math.hypot(dx, dy, 1);
    const sun = Math.max(0, (-dx * light[0] - dy * light[1] + light[2]) * scale);
    // Nearby higher bark toward the light casts a small shadow.
    let shade = 0;
    for (const distance of [2, 4, 7, 11]) {
      const rise = at(Math.round(x + light[0] * distance * 1.3), Math.round(y + light[1] * distance * 1.3)) - here - distance * 0.55;
      shade = Math.max(shade, clamp(rise / 5));
    }
    const lit = 0.36 + sun * 0.9 * (1 - shade * 0.6);
    for (let channel = 0; channel < 3; channel++) {
      const warmth = [1.03, 1, 0.94][channel];
      pixels[index * 4 + channel] = clamp(color[index * 3 + channel] * mix([0.92, 0.96, 1.06][channel], warmth, sun) * lit, 0, 255);
    }
    pixels[index * 4 + 3] = 255;
  }
  // Bleed bark color outward, so downscaling does not darken the outline.
  for (let pass = 0; pass < 3; pass++) {
    const source = Buffer.from(pixels);
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const index = (y * width + x) * 4;
      if (source[index] || source[index + 1] || source[index + 2]) continue;
      for (const neighbor of [index - 4, index + 4, index - width * 4, index + width * 4]) {
        if (source[neighbor] + source[neighbor + 1] + source[neighbor + 2] === 0) continue;
        source.copy(pixels, index, neighbor, neighbor + 3);
        break;
      }
    }
  }
  const { data, info } = await sharp(pixels, { raw: { width, height, channels: 4 } })
    .resize(width / OVERSAMPLE, height / OVERSAMPLE, { kernel: "lanczos3" }).raw().toBuffer({ resolveWithObject: true });
  await addLeaves(data, info.width, info.height, leaves);
  castShadow(data, info.width, info.height, shadow);
  await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .webp({ quality: 82, alphaQuality: 90, effort: 6 }).toFile(new URL(name, output).pathname);
}

// A soft shadow under the wood lifts it off the page.
function castShadow(data, width, height, [offsetX, offsetY]) {
  const radius = 4;
  let shadow = Float32Array.from({ length: width * height }, (_, index) => data[index * 4 + 3] / 255);
  const sample = (x, y) => x < 0 || x >= width ? 0 : shadow[((y + height) % height) * width + x];
  for (const [stepX, stepY] of [[1, 0], [0, 1], [1, 0], [0, 1]]) {
    const next = new Float32Array(shadow.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let total = 0;
      for (let step = -radius; step <= radius; step++) total += sample(x + step * stepX, y + step * stepY);
      next[y * width + x] = total / (radius * 2 + 1);
    }
    shadow = next;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const index = (y * width + x) * 4;
    const wood = data[index + 3] / 255, cast = sample(x - offsetX * 2, y - offsetY * 2) * 0.36 * (1 - wood);
    const alpha = wood + cast;
    if (alpha <= 0) continue;
    [26, 16, 9].forEach((tone, channel) => { data[index + channel] = Math.round((data[index + channel] * wood + tone * cast) / alpha); });
    data[index + 3] = Math.round(alpha * 255);
  }
}

async function limb(variant) {
  const random = seeded(9100 + variant * 77);
  const width = limbWidth * S, height = limbCells * CELL * S;
  const field = createField(width, height);
  // Whole numbers of waves join the top to the bottom.
  const waves = [[1, 2.1], [2, 1.7], [5, 1.8], [9, 1.3], [17, 0.6]].map(([count, size]) =>
    ({ rate: count * 2 * Math.PI / height, size: size * S, phase: random() * 6.3 }));
  const swell = [3, 7, 13].map(count => ({ rate: count * 2 * Math.PI / height, phase: random() * 6.3 }));
  const knots = Array.from({ length: 9 }, (_, index) => ({
    s: (index + 0.2 + random() * 0.6) / 9 * height, u: (random() - 0.5) * 0.9, size: (2.4 + random() * 2.2) * S }));
  const at = s => {
    let radius = 8.1 * S * (1 + swell.reduce((sum, { rate, phase }) => sum + Math.sin(s * rate + phase) * 0.065, 0));
    for (const knot of knots) {
      let offset = s - knot.s;
      offset -= Math.round(offset / height) * height;
      radius += Math.exp(-((offset / (knot.size * 2)) ** 2)) * 1.5 * S;
    }
    return { x: width / 2 + waves.reduce((sum, { rate, size, phase }) => sum + Math.sin(s * rate + phase) * size, 0), y: s, r: radius };
  };
  stampBranch(field, { at, length: height, from: -30 * S, to: height + 30 * S, seed: 300 + variant * 50, period: height, knots });
  const kinds = ["stub", "thorn", "twig", "thorn", "thorn", "stub", "twig", "thorn"];
  const spots = Array.from({ length: limbCells * 1.35 | 0 }, (_, index, { length } = { length: limbCells * 1.35 | 0 }) => ({
    s: (index + random() * 0.8) / length * height, side: random() < 0.5 ? -1 : 1, kind: kinds[index % kinds.length] }));
  growSides(field, at, spots, random, 700 + variant * 90, [0, -height, height]);
  const leaves = growSprigs(field, at, SPRIGS[variant], seeded(4200 + variant * 31), 1500 + variant * 90);
  await save(field, `limb-${variant}.webp`, [3, 4], leaves);
}

await mkdir(output, { recursive: true });
for (let variant = 0; variant < limbVariants; variant++) await limb(variant);
console.log("Baked gutter limbs.");

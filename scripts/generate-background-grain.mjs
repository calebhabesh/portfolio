import sharp from "sharp";

// Fine speckle for the page background. Warm light and dark specks take the
// flatness off the green while leaving its hue and overall brightness alone.
const SIZE = 256;
const LEVELS = 24;
let seed = 0x6A11;
const random = () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let value = Math.imul(seed ^ seed >>> 15, 1 | seed);
  value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value;
  return ((value ^ value >>> 14) >>> 0) / 4294967296;
};
// Summing samples makes most specks faint and strong ones rare, like film grain.
const noise = Float32Array.from({ length: SIZE * SIZE }, () => (random() + random() + random()) / 1.5 - 1);
// Wrapped neighbours keep the tile seamless.
const at = (x, y) => noise[((y + SIZE) % SIZE) * SIZE + (x + SIZE) % SIZE];
const specks = noise.map((value, index) => {
  const x = index % SIZE, y = Math.floor(index / SIZE);
  let around = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) around += at(x + dx, y + dy) / 9;
  // Remove only part of the surroundings: none of it leaves clumps, while
  // all of it spaces the specks so evenly that they read as stippling.
  return value - around * 0.6;
});
// Brush the specks into each other. Blurring here, rather than with a CSS
// filter, costs nothing on a page-tall layer and keeps the tile seamless.
const BLUR = 0.8;
const GAIN = 1.7; // Restore some of the contrast the blur averages away.
const REACH = Math.ceil(BLUR * 3);
const kernel = Array.from({ length: REACH * 2 + 1 }, (_, index) => Math.exp(-((index - REACH) ** 2) / (2 * BLUR ** 2)));
const total = kernel.reduce((sum, weight) => sum + weight, 0);
const blur = (source, stepX, stepY) => source.map((_, index) => {
  const x = index % SIZE, y = Math.floor(index / SIZE);
  return kernel.reduce((sum, weight, offset) => {
    const distance = offset - REACH;
    return sum + weight / total * source[((y + distance * stepY + SIZE) % SIZE) * SIZE + (x + distance * stepX + SIZE) % SIZE];
  }, 0);
});
const pixels = Buffer.alloc(SIZE * SIZE * 4);
blur(blur(specks, 1, 0), 0, 1).forEach((value, index) => {
  const strength = Math.round(Math.min(1, Math.abs(value) * GAIN) * LEVELS) / LEVELS;
  pixels.set([...(value > 0 ? [224, 212, 188] : [0, 0, 0]), Math.round(strength * 255)], index * 4);
});
await sharp(pixels, { raw: { width: SIZE, height: SIZE, channels: 4 } })
  .webp({ lossless: true, effort: 6 })
  .toFile(new URL("../src/assets/background-grain.webp", import.meta.url).pathname);

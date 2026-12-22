import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { MeshBVH } from "three-mesh-bvh";

// The lion's segments are flat plates. Bake the slope of a soft dome in each
// one, so light rolls over them without changing the model's geometry.
const SIZE = 1024;
const TEXEL = 2 / SIZE;
// Must match the relief slope scale in src/emblem-textures.js.
const SLOPE_RANGE = 1.2;
const RIM_WIDTH = 0.014;
const COUNT = SIZE * SIZE;

const file = await readFile(new URL("../models/emblem/lion_emblem.optimized.glb", import.meta.url));
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const { scene } = await loader.parseAsync(
  file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), "",
);
const surfaces = [];
scene.traverse((object) => {
  if (!object.isMesh) return;
  // The shader samples with raw mesh coordinates, so bake in that space too.
  const source = object.geometry.attributes.position;
  const positions = new Float32Array(source.count * 3);
  for (let index = 0; index < source.count; index += 1) {
    positions[index * 3] = source.getX(index);
    positions[index * 3 + 1] = source.getY(index);
    positions[index * 3 + 2] = source.getZ(index);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(object.geometry.index);
  surfaces.push(new MeshBVH(geometry));
});

function findFlatFaces(side) {
  const flat = new Uint8Array(COUNT);
  const ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, 0, -side));
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      ray.origin.set((x + 0.5) * TEXEL - 1, 1 - (y + 0.5) * TEXEL, side * 2);
      let nearest = null;
      for (const surface of surfaces) {
        const hit = surface.raycastFirst(ray, THREE.DoubleSide);
        if (hit && (!nearest || hit.distance < nearest.distance)) nearest = hit;
      }
      if (!nearest) continue;
      flat[y * SIZE + x] = Math.abs(nearest.face.normal.z) > 0.985 ? 1 : 0;
    }
  }
  return flat;
}

// Two-pass chamfer distance to the nearest texel outside the mask.
function distanceInside(mask) {
  const distance = new Float32Array(COUNT);
  for (let index = 0; index < COUNT; index += 1) distance[index] = mask[index] ? 1e6 : 0;
  const relax = (index, neighbor, cost) => {
    if (distance[neighbor] + cost < distance[index]) distance[index] = distance[neighbor] + cost;
  };
  for (let y = 1; y < SIZE - 1; y += 1) for (let x = 1; x < SIZE - 1; x += 1) {
    const i = y * SIZE + x;
    relax(i, i - 1, 1); relax(i, i - SIZE, 1);
    relax(i, i - SIZE - 1, Math.SQRT2); relax(i, i - SIZE + 1, Math.SQRT2);
  }
  for (let y = SIZE - 2; y > 0; y -= 1) for (let x = SIZE - 2; x > 0; x -= 1) {
    const i = y * SIZE + x;
    relax(i, i + 1, 1); relax(i, i + SIZE, 1);
    relax(i, i + SIZE + 1, Math.SQRT2); relax(i, i + SIZE - 1, Math.SQRT2);
  }
  return distance.map((value) => value * TEXEL);
}

// The modeled rim is a narrow flat strip. Drop any region too thin to be a
// segment, leaving only the plates themselves.
function findPlates(flat) {
  const thickness = distanceInside(flat);
  const plate = new Uint8Array(COUNT);
  const seen = new Uint8Array(COUNT);
  for (let start = 0; start < COUNT; start += 1) {
    if (!flat[start] || seen[start]) continue;
    const region = [start];
    let widest = 0;
    seen[start] = 1;
    for (let cursor = 0; cursor < region.length; cursor += 1) {
      const i = region[cursor];
      widest = Math.max(widest, thickness[i]);
      for (const next of [i - 1, i + 1, i - SIZE, i + SIZE]) {
        if (next < 0 || next >= COUNT || seen[next] || !flat[next]) continue;
        seen[next] = 1;
        region.push(next);
      }
    }
    if (widest > RIM_WIDTH) for (const i of region) plate[i] = 1;
  }
  return plate;
}

// Inflate each plate like a stretched membrane: solve for constant curvature
// with the border held down, then round it so the rise starts at the rim.
function inflate(plate) {
  const pressure = new Float32Array(COUNT);
  const inside = [];
  for (let y = 1; y < SIZE - 1; y += 1) for (let x = 1; x < SIZE - 1; x += 1) {
    if (plate[y * SIZE + x]) inside.push(y * SIZE + x);
  }
  const source = TEXEL * TEXEL * 4;
  for (let pass = 0; pass < 700; pass += 1) {
    for (const i of inside) {
      const target = (pressure[i - 1] + pressure[i + 1] + pressure[i - SIZE] + pressure[i + SIZE] + source) / 4;
      pressure[i] += (target - pressure[i]) * 1.96;
    }
  }
  return pressure.map((value) => Math.sqrt(Math.max(0, value) + 0.0006) - Math.sqrt(0.0006));
}

for (const [name, side] of [["relief-front", 1], ["relief-back", -1]]) {
  const plate = findPlates(findFlatFaces(side));
  const dome = inflate(plate);
  const pixels = Buffer.alloc(COUNT * 3, 128);
  const encodeSlope = (value) => Math.round((THREE.MathUtils.clamp(value / SLOPE_RANGE, -1, 1) * 0.5 + 0.5) * 255);
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
    const i = y * SIZE + x;
    const inner = plate[i] && x > 0 && y > 0 && x < SIZE - 1 && y < SIZE - 1;
    pixels[i * 3] = encodeSlope(inner ? (dome[i + 1] - dome[i - 1]) / (2 * TEXEL) : 0);
    pixels[i * 3 + 1] = encodeSlope(inner ? (dome[i - SIZE] - dome[i + SIZE]) / (2 * TEXEL) : 0);
  }
  const packed = await sharp(pixels, { raw: { width: SIZE, height: SIZE, channels: 3 } })
    .webp({ quality: 90, effort: 6, smartSubsample: true }).toBuffer();
  await writeFile(new URL(`../src/assets/emblem-textures/${name}.webp`, import.meta.url), packed);
  console.log(`${name}: ${(packed.length / 1024).toFixed(1)} KiB`);
}

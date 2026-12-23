import { beginBuild, invalidateBuild, run, runCachedGenerator } from "./build-cache.mjs";

// Static React markup is inexpensive and must follow every content/component edit.
await invalidateBuild();
await run(process.execPath, ["scripts/generate-static-projects.mjs"]);
for (const step of [
  {
    name: "collision", script: "scripts/generate-collision-field.mjs",
    inputs: ["models/emblem/lion_emblem.optimized.glb", "src/grass-field.js", "src/collision-field.js"],
    outputs: ["models/emblem/emblem-collision-field.bin"],
  },
  {
    name: "emblem", script: "scripts/pack-emblem-assets.mjs",
    inputs: ["models/emblem/lion_emblem.optimized.glb", "models/emblem/emblem-collision-field.bin"],
    outputs: ["src/assets/lion_emblem.optimized.glb.gzip", "src/assets/emblem-collision-field.bin.gzip"],
  },
  {
    name: "textures", script: "scripts/generate-emblem-textures.mjs",
    inputs: ["models/emblem/lion_emblem.optimized.glb", "src/emblem-textures.js"],
    outputs: ["078930", "a55a44", "da121a", "fcdd09", "normal", "roughness"].map((name) => `src/assets/emblem-textures/${name}.webp`),
  },
  {
    name: "relief", script: "scripts/generate-emblem-relief.mjs",
    inputs: ["models/emblem/lion_emblem.optimized.glb"],
    outputs: ["src/assets/emblem-textures/relief-front.webp", "src/assets/emblem-textures/relief-back.webp"],
  },
  {
    name: "project-previews", script: "scripts/generate-project-previews.mjs",
    inputs: ["src/data/projects.ts", "public/projects"], outputs: ["public/project-previews"],
  },
  {
    name: "paper", script: "scripts/generate-paper-grain.mjs",
    inputs: ["src/assets/paper-grain.svg"], outputs: ["src/assets/paper-grain.webp"],
  },
  {
    name: "background-grain", script: "scripts/generate-background-grain.mjs",
    inputs: [], outputs: ["src/assets/background-grain.webp"],
  },
  {
    name: "crumple", script: "scripts/generate-paper-crumple.mjs",
    inputs: [], outputs: ["src/assets/paper-crumple"],
  },
  {
    name: "gutter-branches", script: "scripts/generate-gutter-branches.mjs",
    inputs: [], outputs: ["src/assets/gutter-branches"],
  },
]) await runCachedGenerator(step);
await beginBuild();

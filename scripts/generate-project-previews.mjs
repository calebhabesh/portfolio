import { mkdir, readdir, rm } from "node:fs/promises";
import sharp from "sharp";
import { createServer } from "vite";

// Cards show each project's first image at up to 136 x 106 CSS pixels. Bake a
// small copy at 3x so cards never download or decode a full-size photo.
const WIDTH = 408, HEIGHT = 318;
const output = new URL("../public/project-previews/", import.meta.url);

const server = await createServer({ server: { middlewareMode: true }, appType: "custom", optimizeDeps: { noDiscovery: true } });
try {
  const { projects, previewSource } = await server.ssrLoadModule("/src/data/projects.ts");
  await mkdir(output, { recursive: true });
  const written = new Set();
  for (const image of projects.flatMap((project) => project.images?.slice(0, 1) ?? [])) {
    const name = previewSource(image).split("/").at(-1);
    await sharp(new URL(`../public${image.src}`, import.meta.url).pathname)
      .rotate()
      .resize(WIDTH, HEIGHT, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 84, effort: 6 })
      .toFile(new URL(name, output).pathname);
    written.add(name);
  }
  for (const name of await readdir(output)) {
    if (!written.has(name)) await rm(new URL(name, output));
  }
} finally {
  await server.close();
}

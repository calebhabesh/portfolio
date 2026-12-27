import fs from "node:fs/promises";
import React from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { createServer } from "vite";

// Use the exact client tree, including the card structure and React text
// boundaries, so hydration reuses every card and image instead of repainting it.
export async function renderStaticHtml() {
  // Rendering needs no browser bundles. Optimizing them here could delete the
  // cache a running `npm run dev` serves from.
  const server = await createServer({ server: { middlewareMode: true }, appType: "custom", optimizeDeps: { noDiscovery: true } });
  try {
    const { ProjectsList } = await server.ssrLoadModule("/src/components/ProjectsList.tsx");
    const { FrameCorners } = await server.ssrLoadModule("/src/components/ProjectFrameGuides.tsx");
    return {
      projectsHtml: renderToString(React.createElement(ProjectsList)),
      portraitCorners: renderToStaticMarkup(React.createElement(FrameCorners, { seed: "portrait", weight: 1.4 })),
    };
  } finally {
    await server.close();
  }
}

async function updateIndexHtml() {
  const { projectsHtml, portraitCorners } = await renderStaticHtml();
  const indexPath = new URL("../index.html", import.meta.url).pathname;
  let html = await fs.readFile(indexPath, "utf-8");

  const startMarker = "<!-- PROJECTS_START -->";
  const endMarker = "<!-- PROJECTS_END -->";

  const region = /(<div id="projects-root" class="projects-list">)\s*<!-- PROJECTS_START -->[\s\S]*?<!-- PROJECTS_END -->\s*(<\/div>)/;
  if (!region.test(html)) throw new Error("Static projects region is missing from index.html.");
  // Whitespace text nodes inside the hydration root must match React's tree too.
  html = html.replace(region, (_match, open, close) =>
    `${open}${startMarker}${projectsHtml}${endMarker}${close}`,
  );

  // The portrait is plain HTML, so its sketched corners are written in directly.
  // They are drawn smaller than a card's, so press harder.
  const portrait = /(<div class="headshot-frame">[\s\S]*?<span class="project-frame-guides" aria-hidden="true">)[\s\S]*?(\n\s*<\/span>\s*<\/div>\s*<h1)/;
  if (!portrait.test(html)) throw new Error("The portrait's frame is missing from index.html.");
  html = html.replace(portrait, (_match, open, close) => `${open}${portraitCorners}${close}`);

  await fs.writeFile(indexPath, html, "utf-8");
  console.log("Updated index.html with static projects output.");
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  updateIndexHtml().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

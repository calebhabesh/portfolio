# Development

## Commands

- `npm run dev`: start Vite at <http://localhost:5173>, with LAN access.
- `npm run build`: update static project markup, regenerate changed assets, and build the static site into `dist/`.
- `npm run preview`: serve `dist/` at <http://localhost:4173>. Rebuild to include source changes.
- `npm run test:smoke`: check the production build across desktop and mobile layouts, keyboard navigation, and reduced motion.
- `npm run test:search`: check technology matching, badge highlights, filtering, keyboard controls, and grid alignment.
- `npm run test:footer-signature`: check recorded handwriting, scroll playback, theme colors, responsive placement, and static fallbacks.
- `npm run check`: build and run the quick checks for routine updates.
- `npm run check:full`: build and run the complete regression suite, including physics, animation timing, and detailed layout checks.
- `npm run test:build`: check asset caching and verified-build reuse without launching a browser.

## Verification workflow

For routine text, image, and project-content changes, run `npm run check`. This
checks the build workflow and technology matching, then uses one browser and
preview server for desktop/light and mobile/dark checks. It verifies hydration,
3D scene readiness, horizontal overflow, search and empty results, dialog and
gallery controls, keyboard focus, theme switching, browser/resource errors, and
desktop accessibility. The mobile scenario also uses reduced motion.

For a feature change, add the relevant commands below after the quick check:

| Changed area | Additional checks |
| --- | --- |
| Search or filtering | `npm run test:search` |
| Cards, dialogs, or galleries | `npm run test:cards` |
| Grid, layout, or startup scrolling | `npm run test:grid` and `npm run test:scroll` |
| Pointer trail | `npm run test:trail` |
| Technology logo loop | `npm run test:logos` |
| Paper texture | `npm run test:paper` |
| Maze generation or drawing | `npm run test:maze` |
| Footer signature | `npm run test:footer-signature` |
| Signature recorder (development tool) | `npm run test:signature` |
| Time of day around the lion | `npm run test:daylight` |
| Cursor in the grass | `npm run test:grass` |
| Lion facing the cursor | `npm run test:gaze` and `npm run test:smoke` |
| Dragging and spinning the lion | `npm run test:motion` and `npm run test:smoke` |
| 3D scene or startup scheduling | `npm run test:startup` and `npm run test:smoke` |

Run `npm run check:full` for broad changes to shared styles, layout, rendering,
or startup behavior. It retains every check from the previous full suite and
prints individual runtimes. Browser and performance checks run sequentially so
resource contention does not distort timing assertions. The recorder studio
remains a separate development-tool check.

Individual browser commands use the existing `dist/`; rebuild after changing
source. Deployment reuses a build that passed `check` or `check:full` only while
both the source and the built files still match their recorded content hashes.
An unverified, stale, or missing build triggers a fresh build and quick check.

Browser checks use the Chromium build pinned by `playwright-core` (install it with
`npx playwright-core install chromium`). System Chromium is not used by default because
version mismatches can crash its renderer. Set `CHROMIUM_PATH`
to use another installation. Screenshots go to the ignored `.artifacts/` directory.

## Project content

Edit `src/data/projects.ts` and put project images in `public/projects/`.
`npm run generate:projects` updates the static project markup in `index.html` for
visitors without JavaScript; production builds run it automatically.

Cards show small copies of each project's first image from `public/project-previews/`.
Production builds bake them when projects or images change; run
`npm run generate:previews` to refresh them for development. Dialogs still use the originals.

Project search uses only `tags` and `additionalTags`. Comma-separated terms must
all match the same project. Matching additional tags appear temporarily on the
collapsed card; clearing search restores the original badges. Common aliases and
small typos are handled by `src/lib/technology-search.ts`. Matching starts with
the first character: prefixes such as `J` and `Ja` match `Java`. Short names and
aliases such as `C`, `Go`, `TS`, `JS`, and `SQL` require exact matches.
Matched text uses bold accent color
with an outlined badge. Search never indexes titles, summaries, or notes.

Search fills the existing frame slots from the top and fades only their contents.
The grid reserves room for later projects in earlier slots, keeping the crosses,
outlines, document height, and running A* maze stable while filtering. Starting a
search settles all remaining scroll entrances; clearing it keeps them settled.
Empty results show a short retry suggestion and a GitHub link in the center of
the first frame. The link changes color, animates its underline, and shifts its
arrow on hover or keyboard focus.
Unused frame outlines and crosses fade to 12% opacity while searching and return
to full strength when matching again. Their space stays reserved so filtering
does not move the page or restart the maze, and their drawing animation does
not replay with each search edit.
Filtered cards use the same expansion and collapse animations as the default
list, including the title, category, and preview image transitions.
Expanded summaries and project notes emphasize mentions of matching technologies,
including aliases and typo-corrected matches. This does not change which projects
the technology-only search returns.

See [project demo links](project-demos.md) for README anchors, video publishing,
and the distinction between source, recorded demos, and live applications.

## Gutter mazes

Two A* searches race down the side gutters on wide screens, with no interaction.
The outer edges are acacia limbs, baked with bark, knots, thorns, leaves, and shadows by
`scripts/generate-gutter-branches.mjs` and placed by `src/gutter-branches.js`.
When one side wins, a green run crosses its route and up to 16 fireflies lift off
behind it, starting only from cells in view. The fireflies go out one by one before the flash ends. Then the old walls clear and
the next maze, built during the flash, appears. These fades, like the flash, animate
only opacity, so the page-tall drawings are not repainted. `src/firefly-flight.js` plans
each flight once, and the browser's compositor plays it. Reduced
motion hides them. Browser zoom changes how many cells fit, so `resizeMaze` keeps
the shared walls and the round replays its decisions at the new size; zooming back
restores the original walls, and closed gutters hold the round. Set `MAZE_TEST_THEME=light` or `dark` to run
`scripts/test-gutter-maze.mjs` for one theme.

## Time of day

The lion's light follows the real sun over Toronto, wherever the visitor is:
daylight, a golden hour lit from the left after dawn and the right before dusk,
then moonlight. `src/daylight.js` finds the sun's height and
`src/emblem-lighting.js` holds the three looks and blends them. They change only
the lights, soil, and grass, never the lion's materials. The theme toggle still
sets the page theme, and each look has values for both.

In development, open <http://localhost:5173/?hour=21> to hold a Toronto hour and
show a slider for the rest of the day. In any build, `__setEmblemHour(21)` in
the console does the same, and `__setEmblemHour(null)` returns to the clock.

## Cursor in the grass

The lion's grass parts around the cursor and springs back behind it.
`src/grass-brush.js` follows the pointer, and `applyBrush` in
`src/grass-field.js` pushes the existing blade springs, so parted grass still
collides with the lion. Reduced motion turns it off.

## The lion and the cursor

The lion spins slowly. When a mouse or pen moves within about a grid cell of it, it
turns the shorter way round to face the cursor, within 46° sideways and 26° up or
down. It aims from its eyes, so a line drawn from them on screen runs through the cursor. It drifts back to the spin when the cursor leaves or stays still for three
seconds. Dragging takes over at once. After a throw, the lion notices a nearby
cursor as soon as it has its balance, and turns to it while the last rock dies away. `src/emblem-gaze.js` holds the distances,
speeds, and timing. Touch and reduced motion do not use it.

`src/emblem-motion.js` simulates the lion as a rigid bronze casting. It trails the hand
slightly while dragged. Once released, its path comes only from where it was, how it was
moving, its measured moments of inertia, gravity on its low center of weight, and
friction, so it falls and swings past upright before the slow spin returns. A sideways
throw sets which way it spins from then on. The physics
runs in small steps, so it moves the same on 60Hz and 144Hz displays.

## Performance

These choices keep scrolling and animation smooth. Check them before changing the code they cover:

- The page background uses no `filter` and no `background-attachment: fixed`. Either
  one repaints the screen on every scrolled frame. `.page-vignette` holds the
  parts that stay with the viewport.
- Badges have no `backdrop-filter`. There are about seventy, and each is a GPU pass.
- The compositor moves the technology logos. Writing their position from a script
  on each frame made the browser rebuild its layers.
- Grass physics is the largest script cost. Its inner loop avoids allocation, and a
  blade that touches nothing skips the remaining solver passes.
- The scene reports its state in `data-` attributes ten times a second, and at once when
  the motion state changes. Tests should wait for a value instead of reading the next frame.
- The lion renders at 2x, then steps down to the display's density, 1.5x, and 1x if
  frames stay slow.

Scrolling runs apart from the main thread, so gaps between `requestAnimationFrame`
calls do not show whether it stutters. Count presented frames in a trace instead.

## Resume

The header's resume button opens `public/Caleb_Habesh_Resume.pdf`. Build that file
from the Typst master rather than replacing it by hand:

```bash
npm run update:resume -- <master.typ> [YYYY-MM-DD]
```

The date defaults to today. The command passes it to Typst as the `updated` input,
which prints the date in the top margin. It then updates the link's cache version
in `index.html`. It stops without changing anything if the PDF lacks the
date or runs past one page. It needs `typst` and `pdftotext`.

## Emblem assets

`models/emblem/` contains the original Blender project and GLB, the Blender backup,
the vintage derivatives, the optimized GLB, and the generated collision field.
The browser uses packed assets and baked textures from `src/assets/`.

After editing `models/emblem/lion_emblem.blend`, run:

```bash
npm run weather:model
npm run generate:textures
```

The weathering step requires Blender and saves separate vintage files. It preserves
the original model. Optimization uses Meshopt compression and regenerates the
collision field and packed browser assets.

To regenerate individual assets:

- `npm run optimize:model`: optimize the vintage GLB and regenerate collision and packed assets.
- `npm run generate:collision`: rebuild the collision field from the optimized model.
- `npm run pack:emblem`: gzip the optimized model and collision field into `src/assets/`.
- `npm run generate:textures`: bake the procedural surface maps into WebP textures.
- `npm run generate:branches`: bake the wooden limbs along the gutters' edges.
- `npm run generate:engraving`: bake ካሌብ, scratched by hand into the back of the lion. It needs Noto Sans Ethiopic installed, so builds use the committed texture. `src/emblem-engraving.js` sets its place and size.
- `npm run generate:cracks`: bake the cracks as distances to their walls. The script lists each main path and splinters it. The depth, walls and light inside them are drawn in `src/emblem-textures.js`; its strength by time of day is `cracks` in `src/emblem-lighting.js`. Reduced motion holds it steady.
- `npm run generate:relief`: bake a soft dome for each flat segment of the optimized model, so light rolls over it.

Production builds run collision generation, packing, texture generation, and
paper baking when their inputs or generated outputs change. The cache hashes
generator code, its local dependencies, the dependency lockfile, and output
contents; file timestamps alone cannot hide a change. Cache records live in the
ignored `.artifacts/build/` directory. A fresh checkout regenerates everything
once. Delete `.artifacts/build/` to force regeneration on the next build, or use
the individual generation commands above.
Keep the generated files in `src/assets/` in version control so development works immediately.

The original model generator is `scripts/generate-emblem.py`. It requires Blender
and the external SVG specified by its `svg_path` argument; outputs go to `models/emblem/`.

## Notes

If the emblem's rotation hitches in Chrome, compare with the Simplify extension disabled.
A previous hitch disappeared with that extension disabled and did not reproduce in Firefox.

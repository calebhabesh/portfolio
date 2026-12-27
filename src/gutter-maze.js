import { CELL_STATE, createMazeSearch, generateMaze, resizeMaze, seededRandom } from "./maze-pathfinding.js";
import { createLimbs, placeLimbs } from "./gutter-branches.js";
import { planFireflyFlight } from "./firefly-flight.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const PENCIL_GRAIN_URL = new URL("./assets/pencil-grain.svg", import.meta.url).href;
const STEP_MS = 150;
const SEARCH_BATCH_SIZE = 6;
const REVEAL_MS = 900;
const REVEAL_FADE_MS = 560;
const ACTIVE_UPDATE_MS = 900;
const ACTIVE_FADE_OUT_MS = 240;
const ACTIVE_FADE_IN_MS = 320;
const ENTRY_MS = 500;
const PULSE_MS = 3200;
// The old walls clear before the new ones appear. Overlapping them would show
// two mazes at once, with lines that belong to neither.
const CLEAR_MS = 350;
const APPEAR_MS = 500;
// Build the next round after the winner's run, one side per frame.
const PREPARE_MS = 2900;
// Allow for clock jitter, so a 60Hz display never skips every other frame.
const FRAME_MS = 1000 / 60 - 2;
// The faint search squares cover two page-tall canvases, which are costly to
// redraw. Their slow fades look the same at 30fps.
const SEARCH_FRAME_MS = 1000 / 30 - 2;
const RUNNER_DELAY_MS = 260;
const RUNNER_MS = 1700;
const RUNNER_CELLS = 12;
const EXPLORED_TINTS = 48;
// Above 1, the tints leave green sooner: gold arrives 25% down, not halfway.
const EXPLORED_TINT_EASE = 2.4;
const FIREFLIES = 16;

// Explored cells shift from green through gold to red as the maze descends.
// Return exact hex values so equal rows always share one canvas color.
export function exploredTints(stops, count = EXPLORED_TINTS) {
  const channels = stops.map(stop => [1, 3, 5].map(index => parseInt(stop.slice(index, index + 2), 16)));
  return Array.from({ length: count }, (_, index) => {
    const position = (1 - (1 - index / (count - 1)) ** EXPLORED_TINT_EASE) * (stops.length - 1);
    const from = Math.min(stops.length - 2, Math.floor(position));
    return `#${channels[from].map((value, channel) => Math.round(value
      + (channels[from + 1][channel] - value) * (position - from)).toString(16).padStart(2, "0")).join("")}`;
  });
}
const FADE_IN = [{ opacity: 0 }, { opacity: 1 }];
const FADE_OUT = [{ opacity: 1 }, { opacity: 0 }];
const ease = value => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};

function sketchWalls(maze, unit) {
  const random = seededRandom(maze.seed ^ 0x5A17);
  const strokes = [[], []];
  const scale = unit / 52;
  const line = (x1, y1, x2, y2) => {
    const horizontal = y1 === y2;
    const points = [];
    // A grainy pencil stroke with a few closely retraced marks.
    // Keep its endpoints fixed so adjoining walls meet on the page grid.
    for (let point = 0; point <= 8; point++) {
      const t = point / 8;
      const drift = point === 0 || point === 8 ? 0 : (random() - 0.5) * 1.7 * scale;
      const x = x1 + (x2 - x1) * t + (horizontal ? 0 : drift);
      const y = y1 + (y2 - y1) * t + (horizontal ? drift : 0);
      points.push(`${point ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`);
    }
    strokes[0].push(points.join(""));
    // Retraces stay within the stroke.
    if (random() < 0.65) {
      const start = 0.1 + random() * 0.18;
      const end = 0.65 + random() * 0.25;
      const offset = (random() < 0.5 ? -1 : 1) * 0.35 * scale;
      const retrace = [];
      for (let point = 0; point <= 5; point++) {
        const t = start + (end - start) * point / 5;
        const drift = offset + (random() - 0.5) * 0.9 * scale;
        const x = x1 + (x2 - x1) * t + (horizontal ? 0 : drift);
        const y = y1 + (y2 - y1) * t + (horizontal ? drift : 0);
        retrace.push(`${point ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`);
      }
      strokes[1].push(retrace.join(""));
    }
  };
  for (let row = 0; row < maze.rows; row++) {
    for (let column = 0; column < maze.columns; column++) {
      const walls = maze.walls[row * maze.columns + column];
      const x = column * unit, y = row * unit;
      // Draw shared walls once, with their junctions on the page lattice.
      if (walls & 1) line(x, y, x + unit, y);
      // Wooden limbs stand in for the outer edges.
      if (column > 0 && walls & 8) line(x, y, x, y + unit);
      if (row === maze.rows - 1 && walls & 4) line(x, y + unit, x + unit, y + unit);
    }
  }
  return strokes.map(paths => paths.join(""));
}

function solutionCells(maze, path, unit) {
  return path.map(cell => {
    const x = (cell % maze.columns) * unit + 1;
    const y = Math.floor(cell / maze.columns) * unit + 1;
    return `M${x} ${y}h${unit - 2}v${unit - 2}h${2 - unit}Z`;
  }).join("");
}

function sizeCourse(course, left, geometry) {
  const { unit, height, drawingHeight, ratio } = geometry;
  const { element, maze, search, solution, context } = course;
  const width = maze.columns * unit;
  const svg = element.querySelector("svg");
  const canvas = element.querySelector("canvas");
  Object.assign(element.style, { left: `${left}px`, width: `${width}px`, height: `${height}px` });
  for (const layer of [svg, course.result]) {
    layer.setAttribute("viewBox", `0 0 ${width} ${drawingHeight}`);
    layer.style.height = `${drawingHeight}px`;
  }
  sketchWalls(maze, unit).forEach((stroke, index) => course.strokes[index].setAttribute("d", stroke));
  for (const target of svg.querySelectorAll("mask, mask rect")) {
    // Leave room for strokes that end on the outer edges.
    target.setAttribute("x", "-4");
    target.setAttribute("width", String(width + 8));
    target.setAttribute("height", String(drawingHeight));
  }
  if (element.dataset.outcome === "win") solution.setAttribute("d", solutionCells(maze, search.path, unit));
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(drawingHeight * ratio);
  canvas.style.height = `${drawingHeight}px`;
  context?.setTransform(canvas.width / width, 0, 0, canvas.height / drawingHeight, 0, 0);
  course.width = width;
  course.height = drawingHeight;
}

// The limbs and the light above them stay put while rounds change.
function createFrame(side) {
  const element = document.createElement("div");
  element.className = "gutter-maze-frame";
  element.dataset.side = side;
  const limbs = createLimbs(side);
  element.append(...limbs);
  return { element, limbs };
}

function sizeFrame({ element, limbs }, left, { unit, columns, height }) {
  const width = columns * unit;
  Object.assign(element.style, { left: `${left}px`, width: `${width}px`, height: `${height}px` });
  element.style.setProperty("--maze-left", `${left}px`);
  element.style.setProperty("--maze-width", `${width}px`);
  placeLimbs(limbs, width, unit);
}

function createCourse(maze, side, left, geometry) {
  const element = document.createElement("div");
  element.className = "gutter-maze-course";
  Object.assign(element.dataset, { side, seed: String(maze.seed), columns: String(maze.columns), rows: String(maze.rows), start: String(maze.start), goal: String(maze.goal) });
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.classList.add("gutter-maze-walls");
  svg.setAttribute("preserveAspectRatio", "none");
  const drawing = document.createElementNS(SVG_NS, "g");
  drawing.classList.add("gutter-maze-drawing");
  svg.append(drawing);
  const wall = document.createElementNS(SVG_NS, "path");
  wall.classList.add("gutter-maze-wall-stroke");
  const grainId = `maze-grain-${side}-${maze.seed}`;
  wall.setAttribute("mask", `url(#${grainId})`);
  drawing.append(wall);
  const retrace = document.createElementNS(SVG_NS, "path");
  retrace.classList.add("gutter-maze-wall-retrace");
  retrace.setAttribute("mask", `url(#${grainId})`);
  drawing.append(retrace);
  // Repeat the walls slightly lower to give them a cut side, as though
  // the maze stands off the page. A <use> keeps one copy of the geometry.
  wall.id = `${grainId}-wall`;
  const relief = document.createElementNS(SVG_NS, "use");
  relief.classList.add("gutter-maze-relief");
  relief.setAttribute("href", `#${wall.id}`);
  drawing.prepend(relief);
  // The result is a colored copy of the walls on its own layer. Fading that
  // layer avoids repainting the page-tall maze on every frame of the flash.
  const result = document.createElementNS(SVG_NS, "svg");
  result.classList.add("gutter-maze-result");
  result.setAttribute("preserveAspectRatio", "none");
  const solution = document.createElementNS(SVG_NS, "path");
  solution.classList.add("gutter-maze-solution");
  const resultWalls = document.createElementNS(SVG_NS, "use");
  resultWalls.setAttribute("href", `#${wall.id}`);
  result.append(resultWalls, solution);
  // Tile small grain images, rather than filtering the full-page maze.
  // Mask only the walls so the search and winning cell fills stay legible.
  const definitions = document.createElementNS(SVG_NS, "defs");
  const pattern = document.createElementNS(SVG_NS, "pattern");
  pattern.id = `${grainId}-tile`;
  pattern.setAttribute("patternUnits", "userSpaceOnUse");
  pattern.setAttribute("width", "64");
  pattern.setAttribute("height", "64");
  const grain = document.createElementNS(SVG_NS, "image");
  grain.setAttribute("href", PENCIL_GRAIN_URL);
  grain.setAttribute("width", "64");
  grain.setAttribute("height", "64");
  pattern.append(grain);
  const mask = document.createElementNS(SVG_NS, "mask");
  mask.id = grainId;
  mask.setAttribute("maskUnits", "userSpaceOnUse");
  mask.setAttribute("x", "0");
  mask.setAttribute("y", "0");
  const texture = document.createElementNS(SVG_NS, "rect");
  texture.setAttribute("fill", `url(#${pattern.id})`);
  mask.append(texture);
  definitions.append(pattern, mask);
  svg.append(definitions);
  const canvas = document.createElement("canvas");
  canvas.className = "gutter-maze-search";
  const context = canvas.getContext("2d");
  // Composited elements move cheaply over a page-tall maze: a pool of light
  // for the navigating square, and a trail of cells for the winner's run.
  const glow = document.createElement("div");
  glow.className = "gutter-maze-glow";
  const lantern = document.createElement("div");
  lantern.className = "gutter-maze-lantern";
  const runner = Array.from({ length: RUNNER_CELLS }, () => {
    const cell = document.createElement("div");
    cell.className = "gutter-maze-runner";
    return cell;
  });
  glow.append(lantern, ...runner);
  element.append(glow, svg, result, canvas);
  const course = { element, maze, search: createMazeSearch(maze), context, solution, result, strokes: [wall, retrace], lantern, runner,
    displayedStates: new Uint8Array(maze.walls.length), previousStates: new Uint8Array(maze.walls.length),
    activeCell: -1, previousActiveCell: -1 };
  sizeCourse(course, left, geometry);
  return course;
}

export function initGutterMazes() {
  const root = document.documentElement;
  const shell = document.querySelector(".page-shell");
  if (!shell) return;
  const container = document.createElement("div");
  container.id = "gutter-mazes-root";
  container.setAttribute("aria-hidden", "true");
  const frames = ["left", "right"].map(createFrame);
  // Fireflies rise in front of everything.
  const swarm = document.createElement("div");
  swarm.className = "gutter-maze-fireflies";
  document.body.append(container);
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let geometry, courses = [], upcoming = [], outgoing = [], fades = [], flights = [], frame, measureFrame;
  let elapsed = 0, previousTime, paintedAt = -Infinity, searchPaintedAt = -Infinity, revealedAt = ENTRY_MS, round = 0, resolvedAt;
  let activeUpdatedAt = ENTRY_MS;
  // One round keeps its progress and every size it has been drawn at, so
  // zooming in and back out returns to the same walls and search.
  let decisions = 0, nextStepAt = ENTRY_MS + STEP_MS, layouts = [], stashed;
  let colors, activeCellOpacity, frontierOpacity, exploredOpacity, searchPaintPending = true;
  let disposed = false;
  const seed = new Uint32Array(1);
  crypto.getRandomValues(seed);
  const random = seededRandom(seed[0]);

  const stop = () => {
    cancelAnimationFrame(frame);
    frame = undefined;
    previousTime = undefined;
    for (const animation of [...fades, ...flights]) if (animation.playState === "running") animation.pause();
  };
  const resumeAnimations = () => {
    for (const animation of [...fades, ...flights]) if (animation.playState === "paused") animation.play();
  };
  const clearFireflies = () => {
    for (const flight of flights) flight.cancel();
    flights = [];
    swarm.replaceChildren();
  };
  // Finish any change of round at once, leaving only the current maze.
  const settleRound = () => {
    for (const fade of fades) fade.cancel();
    for (const { element } of outgoing) element.remove();
    fades = [];
    outgoing = [];
    upcoming = [];
  };
  const showCourses = () => container.replaceChildren(...[...outgoing, ...courses].map(course => course.element),
    ...frames.map(({ element }) => element), swarm);
  const updateColors = () => {
    const style = getComputedStyle(root);
    colors = Object.fromEntries(["maze-frontier", "maze-path-fill"].map(name =>
      [name, style.getPropertyValue(`--${name}`).trim()]));
    colors.explored = exploredTints(["start", "middle", "end"].map(name =>
      style.getPropertyValue(`--maze-explored-${name}`).trim()));
    activeCellOpacity = parseFloat(style.getPropertyValue("--maze-active-cell-opacity"));
    frontierOpacity = parseFloat(style.getPropertyValue("--maze-frontier-opacity"));
    exploredOpacity = parseFloat(style.getPropertyValue("--maze-explored-opacity"));
    searchPaintPending = true;
  };
  const prepareSide = () => {
    const [first] = upcoming;
    const start = first ? first.maze.start : Math.floor(random() * geometry.columns);
    const goal = first ? first.maze.goal % geometry.columns : Math.floor(random() * geometry.columns);
    const maze = generateMaze(geometry.columns, geometry.rows, Math.floor(random() * 4294967296), start, goal);
    upcoming.push(createCourse(maze, first ? "right" : "left", first ? geometry.right : geometry.left, geometry));
  };
  const newRound = ({ fade = true } = {}) => {
    while (upcoming.length < 2) prepareSide();
    const next = upcoming, previous = fade ? courses : [];
    settleRound();
    clearFireflies();
    outgoing = previous;
    courses = next;
    // A new class keeps the fading maze apart from the one being searched.
    for (const { element } of outgoing) element.className = "gutter-maze-outgoing";
    layouts = [courses.map(course => course.maze)];
    if (outgoing.length) outgoing.at(-1).element.after(...courses.map(course => course.element));
    else showCourses();
    // The compositor plays these fades, so a busy main thread cannot stall them.
    if (fade && !reducedMotion.matches) {
      const timing = { easing: "ease-in-out", fill: "both" };
      const delay = outgoing.length ? CLEAR_MS : 0;
      fades = [...outgoing.map(({ element }) => element.animate(FADE_OUT, { ...timing, duration: CLEAR_MS })),
        ...courses.map(({ element }) => element.animate(FADE_IN, { ...timing, delay, duration: APPEAR_MS }))];
    }
    container.dataset.round = String(++round);
    elapsed = 0;
    decisions = 0;
    nextStepAt = ENTRY_MS + STEP_MS;
    resolvedAt = undefined;
    paintedAt = -Infinity;
    revealedAt = ENTRY_MS;
    activeUpdatedAt = ENTRY_MS;
    searchPaintPending = true;
  };
  const phase = () => elapsed < ENTRY_MS ? "entering"
    : resolvedAt === undefined ? "searching"
    : "celebrating";
  const advance = course => {
    const { search, element } = course;
    search.step();
    // These attributes expose real progress to browser checks, with no UI text.
    Object.assign(element.dataset, { expanded: String(search.expanded), frontier: String(search.frontierCount) });
  };
  const revealSearches = () => {
    // Snapshot progress independently of A*: decisions stay fast while the
    // peripheral illustration changes only once per batch.
    for (const course of courses) {
      course.previousStates = course.displayedStates;
      course.displayedStates = course.search.states.slice();
    }
    revealedAt = elapsed;
    searchPaintPending = true;
  };
  const updateActiveCells = () => {
    for (const course of courses) {
      course.previousActiveCell = course.activeCell;
      course.activeCell = course.search.current;
    }
    activeUpdatedAt = elapsed;
    searchPaintPending = true;
  };
  const activeHighlight = course => {
    if (resolvedAt !== undefined) {
      return { cell: course.finalHighlight.cell,
        opacity: course.finalHighlight.opacity * (1 - ease((elapsed - resolvedAt) / ACTIVE_FADE_OUT_MS)) };
    }
    const age = elapsed - activeUpdatedAt;
    const fadeOut = course.previousActiveCell >= 0 ? ACTIVE_FADE_OUT_MS : 0;
    // Finish fading the old square before showing the next selection.
    if (fadeOut > 0 && age < fadeOut) return { cell: course.previousActiveCell, opacity: 1 - ease(age / fadeOut) };
    return { cell: course.activeCell, opacity: ease((age - fadeOut) / ACTIVE_FADE_IN_MS) };
  };
  const releaseFireflies = course => {
    const { search, maze } = course;
    const { unit } = geometry;
    // The route spans the whole page. Spend the few lights on the part in view.
    const visible = search.path.map((cell, index) => ({ cell, index })).filter(({ cell }) => {
      const y = Math.floor(cell / maze.columns) * unit;
      return y >= scrollY && y + unit <= scrollY + innerHeight;
    });
    if (!visible.length) return;
    const random = seededRandom(maze.seed ^ 0xF1F7);
    const count = Math.min(FIREFLIES, visible.length);
    for (let index = 0; index < count; index++) {
      const spot = visible[Math.floor((index + random()) / count * visible.length)];
      const element = document.createElement("div");
      element.className = "gutter-maze-firefly";
      element.dataset.side = course.element.dataset.side;
      const left = element.dataset.side === "left" ? geometry.left : geometry.right;
      const x = spot.cell % maze.columns + 0.25 + random() * 0.5;
      const y = Math.floor(spot.cell / maze.columns) + 0.3 + random() * 0.4;
      // Each light lifts off just after the winning run crosses its cell.
      const delay = RUNNER_DELAY_MS + RUNNER_MS * spot.index / (search.path.length + RUNNER_CELLS) + random() * 200;
      // Every light is out before the walls start to change.
      const duration = PULSE_MS - delay;
      // The compositor plays the planned flight, so it stays smooth while
      // the emblem and the page keep the main thread busy.
      const flight = element.animate(planFireflyFlight(random, duration).map(sample => ({
        offset: sample.offset, opacity: sample.opacity,
        transform: `translate3d(${(left + (x + sample.x) * unit).toFixed(2)}px, ${((y + sample.y) * unit).toFixed(2)}px, 0) scale(${sample.scale.toFixed(3)})`,
      })), { delay, duration, fill: "both" });
      flight.currentTime = elapsed - resolvedAt;
      flights.push(flight);
      swarm.append(element);
    }
  };
  // Flights are planned in pixels, so a new grid size needs new ones.
  const replanFireflies = () => {
    clearFireflies();
    if (resolvedAt === undefined || reducedMotion.matches) return;
    for (const course of courses) if (course.element.dataset.outcome === "win") releaseFireflies(course);
  };
  const showOutcome = (course, won) => {
    const { element, search, solution, maze } = course;
    if (won) {
      // Fill the winning cells, preserving the same one-pixel grid inset
      // as the search squares. Only the genuine optimal path is revealed.
      solution.setAttribute("d", solutionCells(maze, search.path, geometry.unit));
      element.dataset.pathLength = String(search.path.length);
    }
    element.dataset.outcome = won ? "win" : "lose";
  };
  const resolve = () => {
    if (!courses.some(course => course.search.status === "found")) return;
    for (const course of courses) course.finalHighlight = activeHighlight(course);
    resolvedAt = elapsed;
    revealSearches();
    // Simultaneous finishes give both courses the green flash.
    for (const course of courses) showOutcome(course, course.search.status === "found");
    replanFireflies();
  };
  const resizeRound = () => {
    // Zoom changes how many cells fit. Carry the round over: keep the shared
    // walls and replay the same number of decisions instead of starting again.
    const { columns, rows } = geometry;
    const previous = courses;
    const overlap = ([maze]) => Math.min(maze.columns, columns) * Math.min(maze.rows, rows);
    let mazes = layouts.find(([maze]) => maze.columns === columns && maze.rows === rows);
    if (!mazes) {
      const closest = layouts.reduce((best, layout) => overlap(layout) > overlap(best) ? layout : best);
      mazes = closest.map(maze => resizeMaze(maze, columns, rows));
      layouts.push(mazes);
    }
    const totals = mazes.map(maze => {
      const search = createMazeSearch(maze);
      while (search.status === "searching") search.step();
      return search.expanded;
    });
    courses = mazes.map((maze, index) => {
      const course = createCourse(maze, index ? "right" : "left", index ? geometry.right : geometry.left, geometry);
      const { search, element } = course;
      const won = previous[index].element.dataset.outcome === "win";
      // A smaller maze may need fewer decisions than were already made. Leave
      // a short stretch to finish on screen, and never change a known winner.
      const limit = resolvedAt === undefined ? Math.max(0, Math.min(...totals) - 2 * SEARCH_BATCH_SIZE)
        : won ? totals[index] : totals[index] - 1;
      const replay = resolvedAt !== undefined && won ? limit : Math.min(decisions, limit);
      while (search.expanded < replay) search.step();
      Object.assign(element.dataset, { expanded: String(search.expanded), frontier: String(search.frontierCount) });
      course.displayedStates = search.states.slice();
      course.previousStates = search.states.slice();
      course.activeCell = search.current;
      if (resolvedAt !== undefined) {
        course.finalHighlight = { cell: -1, opacity: 0 };
        // Rejoin the result flash where it was, rather than replaying it.
        element.style.setProperty("--maze-result-delay", `${resolvedAt - elapsed}ms`);
        showOutcome(course, won);
      }
      return course;
    });
    showCourses();
    replanFireflies();
    searchPaintPending = true;
  };
  const placeCell = (element, cell, maze, opacity) => {
    element.style.opacity = String(cell < 0 ? 0 : opacity);
    if (cell < 0 || opacity <= 0) return;
    const { unit } = geometry;
    element.style.transform = `translate(${(cell % maze.columns) * unit}px, ${Math.floor(cell / maze.columns) * unit}px)`;
  };
  const paintRunners = () => {
    // Light the optimal route cell by cell, from its start to its goal.
    const progress = (elapsed - resolvedAt - RUNNER_DELAY_MS) / RUNNER_MS;
    for (const { search, maze, runner } of courses) {
      if (search.status !== "found") continue;
      const head = Math.floor(progress * (search.path.length + RUNNER_CELLS));
      runner.forEach((element, index) => {
        const cell = search.path[head - index];
        placeCell(element, progress < 0 || cell === undefined ? -1 : cell, maze, (1 - index / RUNNER_CELLS) ** 1.5);
      });
    }
  };
  const paintSearches = () => {
    const age = elapsed - revealedAt;
    const blend = ease(age / REVEAL_FADE_MS);
    const frontierOut = 1 - ease(age / ACTIVE_FADE_OUT_MS);
    const frontierIn = ease((age - ACTIVE_FADE_OUT_MS) / ACTIVE_FADE_IN_MS);
    for (const course of courses) {
      const { maze, displayedStates, previousStates, context, width, height } = course;
      if (!context) continue;
      context.clearRect(0, 0, width, height);
      if (reducedMotion.matches) continue;
      const { unit } = geometry;
      const fill = (cell, color, opacity) => {
        if (cell < 0 || opacity <= 0) return;
        context.fillStyle = color;
        context.globalAlpha = opacity;
        context.fillRect((cell % maze.columns) * unit + 1,
          Math.floor(cell / maze.columns) * unit + 1, unit - 2, unit - 2);
      };
      const dim = resolvedAt === undefined ? 1 : 1 - 0.55 * ease((elapsed - resolvedAt) / REVEAL_FADE_MS);
      const highlight = activeHighlight(course);
      const fillState = (cell, state, opacity) => {
        if (state === CELL_STATE.explored) fill(cell,
          colors.explored[Math.floor(Math.floor(cell / maze.columns) / maze.rows * colors.explored.length)], exploredOpacity * dim * opacity);
        else if (state === CELL_STATE.frontier) fill(cell, colors["maze-frontier"], frontierOpacity * dim * opacity);
      };
      for (let cell = 0; cell < maze.walls.length; cell++) {
        const opacity = cell === highlight.cell ? 1 - highlight.opacity : 1;
        if (previousStates[cell] === displayedStates[cell]) fillState(cell, displayedStates[cell], opacity);
        else if (previousStates[cell] === CELL_STATE.frontier || displayedStates[cell] === CELL_STATE.frontier) {
          // Keep unchanged frontier cells still. Changed yellow cells fade
          // away before the next batch fades in, just like the green square.
          fillState(cell, previousStates[cell], frontierOut * opacity);
          fillState(cell, displayedStates[cell], frontierIn * opacity);
        }
        else {
          fillState(cell, previousStates[cell], (1 - blend) * opacity);
          fillState(cell, displayedStates[cell], blend * opacity);
        }
      }
      fill(highlight.cell, colors["maze-path-fill"], activeCellOpacity * highlight.opacity);
      placeCell(course.lantern, highlight.cell, maze, highlight.opacity);
      context.globalAlpha = 1;
    }
  };
  const tick = now => {
    frame = undefined;
    // Suspended tabs and galleries resume from the same search decision.
    if (previousTime !== undefined) elapsed += Math.min(now - previousTime, 100);
    previousTime = now;
    if (resolvedAt === undefined && elapsed >= nextStepAt) {
      nextStepAt += STEP_MS;
      // More decisions per beat bring back the winning path sooner. Keep
      // the 900ms visual cadence and check both sides after every decision
      // so batching cannot skip the true winner or create a false tie.
      for (let step = 0; step < SEARCH_BATCH_SIZE && resolvedAt === undefined; step++) {
        for (const course of courses) advance(course);
        decisions++;
        resolve();
      }
    }
    if (resolvedAt === undefined && elapsed - revealedAt >= REVEAL_MS) revealSearches();
    if (resolvedAt === undefined && elapsed - activeUpdatedAt >= ACTIVE_UPDATE_MS) updateActiveCells();
    if (resolvedAt !== undefined) {
      if (elapsed >= resolvedAt + PULSE_MS) newRound();
      else if (elapsed >= resolvedAt + PREPARE_MS && upcoming.length < 2) prepareSide();
    } else if (fades.length && elapsed >= CLEAR_MS + APPEAR_MS) settleRound();
    const nextPhase = phase();
    if (container.dataset.state !== nextPhase) container.dataset.state = nextPhase;
    if (now - paintedAt >= FRAME_MS) {
      if (resolvedAt !== undefined && elapsed < resolvedAt + PULSE_MS) paintRunners();
      if (searchPaintPending && now - searchPaintedAt >= SEARCH_FRAME_MS) {
        paintSearches();
        searchPaintedAt = now;
        const fadingSearch = elapsed >= revealedAt && elapsed < revealedAt + REVEAL_FADE_MS;
        const fadingActive = resolvedAt === undefined
          ? elapsed >= activeUpdatedAt && elapsed < activeUpdatedAt + ACTIVE_FADE_OUT_MS + ACTIVE_FADE_IN_MS
          : elapsed < resolvedAt + ACTIVE_FADE_OUT_MS;
        searchPaintPending = fadingSearch || fadingActive;
      }
      paintedAt = now;
    }
    frame = requestAnimationFrame(tick);
  };
  const syncMotion = () => {
    if (!courses.length) { stop(); container.dataset.state = "hidden"; return; }
    if (document.hidden || root.style.overflow === "hidden") {
      stop();
      container.dataset.state = "paused";
      return;
    }
    if (reducedMotion.matches) {
      stop();
      container.dataset.state = "static";
      settleRound();
      clearFireflies();
      paintSearches();
      return;
    }
    container.dataset.state = phase();
    resumeAnimations();
    paintedAt = -Infinity;
    searchPaintPending = true;
    frame ??= requestAnimationFrame(tick);
  };
  const measure = () => {
    measureFrame = undefined;
    if (disposed) return;
    if (root.style.overflow === "hidden") { syncMotion(); return; }
    const unit = parseFloat(root.style.getPropertyValue("--grid-unit"));
    if (!(unit > 0)) return;
    // Measure in-flow content so the maze cannot inflate its own height or
    // prevent the page from shrinking after Notes collapse.
    const width = root.clientWidth;
    const height = Math.max(innerHeight, Math.ceil(document.body.getBoundingClientRect().height));
    container.style.height = `${height}px`;
    const bounds = shell.getBoundingClientRect();
    const gutterColumns = Math.round(Math.min(bounds.left, width - bounds.right) / unit);
    const columns = gutterColumns - 2;
    // A full cell separates each course from the screen edge and content.
    if (width <= 768 || columns < 3 || innerHeight < unit * 3) {
      stop();
      // Zooming in can close the gutters. Hold the round until they reopen.
      if (courses.length) stashed = { courses, geometry };
      settleRound();
      clearFireflies();
      courses = [];
      geometry = undefined;
      container.replaceChildren();
      container.dataset.state = "hidden";
      return;
    }
    const rows = Math.ceil(height / unit);
    const next = { unit, width, height, columns, rows, ratio: Math.min(devicePixelRatio || 1, 2), drawingHeight: rows * unit,
      left: unit, right: width - (columns + 1) * unit };
    if (stashed && decisions > 0) {
      ({ courses, geometry } = stashed);
      showCourses();
      replanFireflies();
    }
    stashed = undefined;
    if (!geometry || Object.keys(next).some(key => Math.abs(next[key] - geometry[key]) > 0.05)) {
      const sameMazeSize = geometry && columns === geometry.columns && rows === geometry.rows;
      const alreadyVisible = courses.length > 0;
      geometry = next;
      settleRound();
      frames.forEach((side, index) => sizeFrame(side, index ? geometry.right : geometry.left, geometry));
      if (sameMazeSize) {
        // Browser zoom changes CSS pixels and canvas density. Resize the
        // drawing in place, preserving the searches and their animation clock.
        courses.forEach((course, index) => sizeCourse(course, index ? geometry.right : geometry.left, geometry));
        replanFireflies();
      } else if (alreadyVisible && decisions > 0) {
        resizeRound();
      } else {
        newRound({ fade: !alreadyVisible });
        // Nothing has been searched yet, but resizing a visible
        // illustration must not restart its entrance fade on every event.
        if (alreadyVisible) elapsed = ENTRY_MS;
      }
    }
    updateColors();
    syncMotion();
  };
  const onResize = () => {
    cancelAnimationFrame(measureFrame);
    measureFrame = undefined;
    measure();
  };
  const onRootChange = records => {
    updateColors();
    // A theme switch changes only colors, so skip measuring the page.
    const themeOnly = records.every(record => record.attributeName === "data-theme");
    if (themeOnly || root.style.overflow === "hidden") syncMotion();
    else onResize();
  };
  const observer = new MutationObserver(onRootChange);
  observer.observe(root, { attributes: true, attributeFilter: ["style", "data-theme"] });
  const shellObserver = new ResizeObserver(onResize);
  shellObserver.observe(shell);
  shellObserver.observe(document.body);
  window.addEventListener("resize", onResize, { passive: true });
  document.addEventListener("visibilitychange", syncMotion);
  reducedMotion.addEventListener("change", syncMotion);
  measure();

  return () => {
    disposed = true;
    stop();
    cancelAnimationFrame(measureFrame);
    observer.disconnect();
    shellObserver.disconnect();
    window.removeEventListener("resize", onResize);
    document.removeEventListener("visibilitychange", syncMotion);
    reducedMotion.removeEventListener("change", syncMotion);
    container.remove();
  };
}

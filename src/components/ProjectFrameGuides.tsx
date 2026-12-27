import React from "react";

type Stroke = { d: string; width: number; opacity: number; axis: "vertical" | "horizontal" };
// How long one cross takes to draw. Must match the corner delays in styles.css.
const CROSS_MS = 100;
type Habit = "retrace" | "double" | "return" | "scratch";

const positions = ["top-left", "top-right", "bottom-right", "bottom-left"];
const habits: Habit[] = ["retrace", "double", "return", "scratch"];

// Seeding by project keeps static HTML, hydration, and rerenders identical.
function seededRandom(text: string) {
  let state = 2166136261;
  for (const char of text) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

// Draw one arm of a cross the way a hand does: a quick, slightly bowed line
// through the corner, pressed harder partway, then gone over in its own habit.
function drawAxis(axis: Stroke["axis"], habit: Habit, random: () => number): Stroke[] {
  const between = (low: number, high: number) => low + random() * (high - low);
  const sign = () => random() < 0.5 ? -1 : 1;
  // `along` runs down the stroke from the corner at 0, `aside` across it.
  const point = (along: number, aside: number) => (axis === "vertical" ? [16 + aside, 16 + along] : [16 + along, 16 + aside])
    .map(value => Math.round(value * 10) / 10).join(" ");
  const tilt = between(0.02, 0.09) * sign(), bow = between(0.3, 0.9) * sign();
  // One end always overshoots the corner further than the other.
  const long = between(11.5, 14.5), short = between(7, 10);
  const [start, end] = random() < 0.5 ? [-long, short] : [-short, long];
  const line = (from: number, to: number, shift = 0, slant = tilt, bend = bow) => {
    const middle = (from + to) / 2;
    return `M${point(from, from * slant + shift)}Q${point(middle, middle * slant + shift + bend)} ${point(to, to * slant + shift)}`;
  };
  const stroke = (d: string, width: number, opacity = 1): Stroke => ({ d, width, opacity, axis });
  const side = sign();
  const strokes = [
    stroke(line(start, end), 2.2),
    stroke(line(start * between(0.35, 0.6), end * between(0.3, 0.7), 0.25 * side, tilt, bow * 0.5), between(2.9, 3.4), 0.9),
  ];
  if (habit === "retrace") {
    // A second pass from a different angle, crossing the first.
    strokes.push(stroke(line(start * 0.8, end * 1.08, 0.4 * side, tilt - 0.17 * side, -bow), 1.6, 0.85));
  } else if (habit === "double") {
    strokes.push(stroke(line(start * between(0.55, 0.75), end * between(0.75, 0.95), 2.9 * side, tilt * 0.4), 1.6, 0.8));
  } else if (habit === "return") {
    // The pencil turns at the end and comes back without lifting.
    const turn = end * 0.98;
    strokes.push(stroke(`${line(start * 0.25, turn)}L${point(end * between(0.15, 0.35), turn * tilt + 3.4 * side)}`, 1.6, 0.85));
  } else {
    // Two short tries beside the line.
    strokes.push(
      stroke(line(start * 0.85, start * 0.2, 2.4 * side, tilt + 0.05 * side), 1.6, 0.8),
      stroke(line(end * 0.25, end * 0.8, -2.5 * side, tilt + 0.07 * side), 1.4, 0.7),
    );
  }
  return strokes;
}

// Every corner on the page is its own drawing, and no two on a frame share habits.
function sketchCrosses(seed: string) {
  const random = seededRandom(seed);
  const order = [...habits];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const offset = 1 + Math.floor(random() * 3);
  return positions.map((_, index) => [
    ...drawAxis("vertical", order[index], random),
    ...drawAxis("horizontal", order[(index + offset) % 4], random),
  ]);
}

// The pencil makes one stroke at a time, and longer strokes take longer.
function strokeTimes(strokes: Stroke[]) {
  const lengths = strokes.map(({ d }) => {
    const points = (d.match(/-?[\d.]+ -?[\d.]+/g) || []).map(pair => pair.split(" ").map(Number));
    return points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - points[i][0], y - points[i][1]), 0);
  });
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let drawn = 0;
  return lengths.map(length => {
    const start = Math.round(drawn / total * CROSS_MS);
    drawn += length;
    return { start, duration: Math.round(drawn / total * CROSS_MS) - start };
  });
}

// The portrait uses these too; generate-static-projects.mjs writes them to index.html.
export function FrameCorners({ seed, weight = 1 }: { seed: string; weight?: number }) {
  const crosses = sketchCrosses(seed);
  const times = crosses.map(strokeTimes);
  return positions.map((position, index) => (
    <span key={position} className={`project-frame-corner project-frame-corner--${position}`}>
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        {crosses[index].map((stroke, strokeIndex) => (
          <path
            key={strokeIndex}
            d={stroke.d}
            strokeWidth={Math.round(stroke.width * weight * 100) / 100}
            opacity={stroke.opacity}
            pathLength="1"
            className={`project-cross-stroke--${stroke.axis}`}
            style={{
              "--stroke-delay": `${times[index][strokeIndex].start}ms`,
              "--stroke-time": `${times[index][strokeIndex].duration}ms`,
            } as React.CSSProperties}
          />
        ))}
      </svg>
    </span>
  ));
}

export function ProjectFrameGuides({ projectId }: { projectId: string }) {
  return (
    <span className="project-frame-guides" aria-hidden="true">
      <svg className="project-frame-outline" width="100%" height="100%" fill="none">
        <rect width="100%" height="100%" pathLength="1" />
      </svg>
      <FrameCorners seed={projectId} />
    </span>
  );
}

// The cursor moves through the grass like a hand. It follows the pointer with a
// little lag, and its strength eases in and out so blades are never snapped.
const RADIUS = 0.22;
const FOLLOW_SECONDS = 0.045, ENTER_SECONDS = 0.1, LEAVE_SECONDS = 0.3;
const MAX_STROKE = 0.35;

const ease = (delta, seconds) => 1 - Math.exp(-delta / seconds);
function smoothstep(low, high, value) {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

// How hard blades are pushed aside, from -1 to 1. It passes smoothly through
// zero under the cursor and is strongest a short way to either side.
export function partingPush(offset) {
  const t = offset / RADIUS;
  return t * Math.exp(0.5 * (1 - t * t));
}

// How closely a stroke from `from` to `to` passed a blade, from 0 to 1. Fast
// strokes can cross many blades between two frames, so none are skipped.
export function strokeContact(position, from, to) {
  const nearest = Math.max(Math.min(from, to), Math.min(Math.max(from, to), position));
  const t = (position - nearest) / RADIUS;
  return Math.exp(-t * t);
}

// Full contact among the blades, fading out just above their tips.
export function brushHeight(y, root, height) {
  return smoothstep(root - 0.16, root - 0.04, y) * (1 - smoothstep(root + height * 0.85, root + height + 0.14, y));
}

// `x` and `y` are where the cursor's ray slopes: any two numbers that move with
// the pointer. The caller turns them into a position at each blade's depth.
export function createGrassBrush() {
  const brush = { x: 0, y: 0, previousX: 0, previousY: 0, strength: 0 };
  return {
    brush,
    update(delta, target) {
      brush.previousX = brush.x;
      brush.previousY = brush.y;
      if (target) {
        // Appear at the pointer rather than sweeping in from the last place.
        if (brush.strength < 0.01) {
          brush.x = brush.previousX = target.x;
          brush.y = brush.previousY = target.y;
        }
        brush.x += (target.x - brush.x) * ease(delta, FOLLOW_SECONDS);
        brush.y += (target.y - brush.y) * ease(delta, FOLLOW_SECONDS);
      }
      brush.strength += ((target ? 1 : 0) - brush.strength) * ease(delta, target ? ENTER_SECONDS : LEAVE_SECONDS);
      if (!target && brush.strength < 0.005) brush.strength = 0;
      return brush;
    },
  };
}

export const limitStroke = distance => Math.max(-MAX_STROKE, Math.min(MAX_STROKE, distance));

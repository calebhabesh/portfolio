import { GRAVITY, INERTIA } from "./emblem-motion.js";

// The lion turns to face a cursor that comes near, then drifts back to its spin.
export const MAX_YAW = 0.8;
export const MAX_PITCH = 0.45;
export const MAX_TURN_SPEED = 2.6;
export const STILL_SECONDS = 3;
// After a release, let the throw play out before the lion reacts.
export const REST_SECONDS = 0.5;
// It reacts once it has its balance: not tipped, swinging, or spinning too far.
const BALANCED_TILT = 0.7;
const BALANCED_SWING = 2.5;
const BALANCED_SPIN = 2;
// It braces against a leftover sideways rock, which dies sooner than on its own.
const BRACED_DAMPING = 3;
// Ignore a cursor that is only passing by.
const NOTICE_SECONDS = 0.12;
// Quick, like a hunter, but heavy enough to gather speed, and damped so it settles without swinging past.
const APPROACH = 2.8;
const RESPONSE = 10;
const SPIN_RESPONSE = 1.5;
// Treat the cursor as this far in front of the lion's center, in scene units.
// Nearer makes it turn further for the same cursor.
const CURSOR_DEPTH = 1.35;
// The eyes sit above the center the lion turns on, and it rests tipped back a touch.
const EYE_HEIGHT = 0.15;
const RESTING_PITCH = -0.025;

const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));

// Whether a cursor is close enough to face. The limits differ so a cursor on
// the edge cannot flicker.
export function isNear(pointer, bounds, cell, facing) {
  const outside = Math.hypot(
    Math.max(0, bounds.left - pointer.x, pointer.x - bounds.left - bounds.width),
    Math.max(0, bounds.top - pointer.y, pointer.y - bounds.top - bounds.height),
  );
  return outside <= cell * (facing ? 2.25 : 1.25);
}

// Point the eyes, not the center of the lion, at the cursor. `ray` holds the
// cursor's slopes from the camera, so on screen the gaze runs through the cursor.
export function aimFrom(ray, camera, pivotY) {
  const reach = camera.z - CURSOR_DEPTH;
  const x = camera.x + ray.x * reach, y = camera.y + ray.y * reach - pivotY;
  const distance = Math.hypot(x, CURSOR_DEPTH);
  const down = Math.asin(Math.min(1, EYE_HEIGHT / Math.hypot(distance, y))) - Math.atan2(y, distance);
  return { yaw: clamp(Math.atan2(x, CURSOR_DEPTH), MAX_YAW), pitch: clamp(down - RESTING_PITCH, MAX_PITCH) };
}

// Take the shorter way round. Almost opposite the cursor both ways are alike,
// so keep turning the way the lion already moves.
export function turnToward(yaw, target, speed) {
  const turn = Math.atan2(Math.sin(target - yaw), Math.cos(target - yaw));
  return Math.abs(turn) > Math.PI - 0.6 && turn * speed < 0 ? turn + Math.sign(speed) * Math.PI * 2 : turn;
}

export function isBalanced(tilt, swing, spin) {
  return tilt < BALANCED_TILT && swing < BALANCED_SWING && Math.abs(spin) < BALANCED_SPIN;
}

export function createGaze(spinSpeed) {
  let still = Infinity, near = 0, rest = 0;
  const gaze = {
    active: false, facing: false, spinSpeed,
    yaw: 0, pitch: 0, roll: 0, yawSpeed: spinSpeed, pitchSpeed: 0, rollSpeed: 0,
    // Whether the cursor has moved recently enough to be worth measuring.
    get attentive() { return still < STILL_SECONDS; },
    moved() { still = 0; },
    // A hand on the lion takes over completely.
    yield() {
      gaze.active = gaze.facing = false;
      near = 0;
      rest = REST_SECONDS;
    },
    // Returns whether the gaze moves the lion this frame. `readPose` gives its
    // angles and speeds, or null while it is off balance, so the gaze picks up
    // the motion already under way.
    update(delta, target, readPose) {
      still += delta;
      rest = Math.max(0, rest - delta);
      near = target && still < STILL_SECONDS && rest === 0 ? near + delta : 0;
      gaze.facing = near > 0 && (gaze.facing || near >= NOTICE_SECONDS);
      if (!gaze.active) {
        if (!gaze.facing) return false;
        const pose = readPose();
        if (!pose) return false;
        Object.assign(gaze, pose, { active: true });
      }
      const yawSpeed = gaze.facing
        ? clamp(turnToward(gaze.yaw, target.yaw, gaze.yawSpeed) * APPROACH, MAX_TURN_SPEED) : gaze.spinSpeed;
      const pitchSpeed = ((gaze.facing ? target.pitch : 0) - gaze.pitch) * APPROACH;
      gaze.yawSpeed += (yawSpeed - gaze.yawSpeed) * (1 - Math.exp(-(gaze.facing ? RESPONSE : SPIN_RESPONSE) * delta));
      gaze.pitchSpeed += (pitchSpeed - gaze.pitchSpeed) * (1 - Math.exp(-RESPONSE * delta));
      gaze.yaw += gaze.yawSpeed * delta;
      gaze.pitch += gaze.pitchSpeed * delta;
      gaze.rollSpeed = (gaze.rollSpeed - Math.sin(gaze.roll) * GRAVITY / INERTIA.z * delta) * Math.exp(-BRACED_DAMPING * delta);
      gaze.roll += gaze.rollSpeed * delta;
      // Hand back to the plain spin once nothing distinguishes the two.
      if (!gaze.facing && Math.abs(gaze.pitch) < 0.0005 && Math.abs(gaze.pitchSpeed) < 0.002
        && Math.abs(gaze.roll) < 0.001 && Math.abs(gaze.rollSpeed) < 0.004
        && Math.abs(gaze.yawSpeed - gaze.spinSpeed) < 0.004) gaze.active = false;
      return true;
    },
  };
  return gaze;
}

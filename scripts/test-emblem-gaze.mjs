import assert from "node:assert/strict";
import { aimFrom, createGaze, isBalanced, isNear, MAX_PITCH, MAX_TURN_SPEED, MAX_YAW, REST_SECONDS, STILL_SECONDS, turnToward } from "../src/emblem-gaze.js";

const SPIN = 0.4, STEP = 1 / 60;
const bounds = { left: 1000, top: 100, width: 360, height: 312 };
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

assert.ok(isNear({ x: 1180, y: 256 }, bounds, 52, false));
assert.ok(!isNear({ x: 600, y: 256 }, bounds, 52, true), "A distant cursor must be ignored.");
assert.ok(!isNear({ x: 1450, y: 256 }, bounds, 52, false));
assert.ok(isNear({ x: 1450, y: 256 }, bounds, 52, true), "A faced cursor must keep a little more room.");

// On screen, a line drawn out of the eyes must run through the cursor.
const camera = { x: 0, y: 0.16, z: 4.4 }, pivotY = 0.126, eyeHeight = 0.15;
const project = ([x, y, z]) => [x / (camera.z - z), (y - camera.y) / (camera.z - z)];
for (let x = -0.3; x <= 0.31; x += 0.05) for (let y = -0.1; y <= 0.16; y += 0.05) {
  const { yaw, pitch } = aimFrom({ x, y }, camera, pivotY), down = pitch - 0.025;
  if (Math.abs(yaw) > MAX_YAW - 0.001 || Math.abs(pitch) > MAX_PITCH - 0.001) continue;
  const along = length => [
    Math.sin(yaw) * (length * Math.cos(down) + eyeHeight * Math.sin(down)),
    pivotY + eyeHeight * Math.cos(down) - length * Math.sin(down),
    Math.cos(yaw) * (length * Math.cos(down) + eyeHeight * Math.sin(down)),
  ];
  const miss = Math.min(...Array.from({ length: 4000 }, (_, index) => {
    const [px, py] = project(along(index / 1500));
    return Math.hypot(px - x, py - y);
  }));
  assert.ok(miss < 0.002, `The gaze must pass through the cursor (${x.toFixed(2)}, ${y.toFixed(2)} missed by ${miss.toFixed(4)}).`);
}
assert.ok(aimFrom({ x: 0.1, y: 0 }, camera, pivotY).yaw > 0, "A cursor on the right must turn the lion right.");
assert.ok(aimFrom({ x: 0, y: -0.1 }, camera, pivotY).pitch > aimFrom({ x: 0, y: 0.1 }, camera, pivotY).pitch, "A lower cursor must tip the lion down.");
assert.ok(turnToward(3, -3, SPIN) > 0 && turnToward(Math.PI, 0.1, SPIN) > 0 && turnToward(Math.PI, -0.1, -SPIN) < 0);

for (let start = -3.1; start < 3.2; start += 0.1) {
  const gaze = createGaze(SPIN), target = { yaw: MAX_YAW, pitch: -MAX_PITCH };
  let yaw = start, speed = SPIN, travelled = 0;
  const run = (seconds, aim, moving) => {
    for (let time = 0; time < seconds; time += STEP) {
      if (moving) gaze.moved();
      const moved = gaze.update(STEP, aim, () => ({ yaw, pitch: 0, roll: 0, yawSpeed: speed, pitchSpeed: 0, rollSpeed: 0 }));
      const next = moved ? gaze.yaw : yaw + SPIN * STEP;
      const nextSpeed = (next - yaw) / STEP;
      assert.ok(Math.abs(nextSpeed - speed) < 0.35, "The turn must change speed gradually.");
      assert.ok(Math.abs(nextSpeed) <= MAX_TURN_SPEED + 1e-6, "The lion must turn calmly.");
      travelled += Math.abs(next - yaw);
      yaw = next;
      speed = nextSpeed;
    }
  };
  run(0.1, target, true);
  assert.equal(gaze.active, false, "A passing cursor must not turn the lion.");
  run(5, target, true);
  assert.ok(Math.abs(wrap(yaw - target.yaw)) < 0.01 && Math.abs(gaze.pitch - target.pitch) < 0.005, "The lion must settle facing the cursor.");
  assert.ok(travelled < Math.PI + 1.3, "The lion must take the shorter way round.");
  run(STILL_SECONDS + 5, target, false);
  assert.equal(gaze.active, false, "A still cursor must let the spin resume.");
  assert.ok(Math.abs(speed - SPIN) < 0.005);
  gaze.yield();
  run(REST_SECONDS - 0.1, target, true);
  assert.equal(gaze.active, false, "The lion must rest after a drag before it turns.");
  run(5, target, true);
  assert.equal(gaze.facing, true);
  run(5, null, true);
  assert.equal(gaze.active, false, "The spin must resume when the cursor leaves.");
}

// A cursor nearby interrupts the settling once the lion has its balance.
assert.ok(isBalanced(0.6, 1, 1) && !isBalanced(1.2, 0, 0) && !isBalanced(0, 4, 0) && !isBalanced(0, 0, -3));
for (const spin of [SPIN, -SPIN]) for (const roll of [-0.6, 0.6]) for (const swing of [-2, 0, 2]) {
  const gaze = createGaze(spin), target = { yaw: 0.5, pitch: 0.2 };
  const pose = { yaw: 2, pitch: 0.3, roll, yawSpeed: 1.5, pitchSpeed: swing, rollSpeed: swing };
  for (let time = 0; time < 1; time += STEP) {
    gaze.moved();
    assert.equal(gaze.update(STEP, target, () => null), false, "Off balance, the throw must play out.");
  }
  let last = pose;
  for (let time = 0; time < 5; time += STEP) {
    gaze.moved();
    assert.ok(gaze.update(STEP, target, () => pose), "Balanced again, it must react at once.");
    for (const angle of ["yaw", "pitch", "roll"]) {
      assert.ok(Math.abs(gaze[angle] - last[angle]) < 0.06, "It must pick up the motion without a jump.");
      assert.ok(Math.abs(gaze[`${angle}Speed`] - last[`${angle}Speed`]) < 0.4, "It must pick up the speed without a jolt.");
    }
    last = { ...gaze };
  }
  assert.ok(Math.abs(wrap(gaze.yaw - 0.5)) < 0.01 && Math.abs(gaze.pitch - 0.2) < 0.01 && Math.abs(gaze.roll) < 0.01, "It must end up level and facing the cursor.");
  for (let time = 0; time < 8; time += STEP) gaze.update(STEP, null, () => pose);
  assert.ok(!gaze.active && Math.abs(gaze.yawSpeed - spin) < 0.005, "It must go back to its own direction.");
}
console.log("Emblem gaze passed: nearby cursors only, interrupted settling, shorter turns, smooth speeds, rests, and a return to the spin.");

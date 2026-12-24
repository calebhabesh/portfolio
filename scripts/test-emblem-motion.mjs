import assert from "node:assert/strict";
import * as THREE from "three";
import { coast, followGrip, GRAVITY, INERTIA, MAX_DRAG_SPEED, moveGrip, spinAfter } from "../src/emblem-motion.js";

const SPIN = 0.4, Y = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0);
const create = () => ({ current: new THREE.Quaternion(), grip: new THREE.Quaternion(), angularVelocity: new THREE.Vector3() });
const UP = Y, Z = new THREE.Vector3(0, 0, 1);
const rotation = (axis, angle) => new THREE.Quaternion().setFromAxisAngle(axis, angle);

for (const rate of [30, 60, 144]) {
  const delta = 1 / rate;
  // Dragging: a slight lag, no bounce, and a firm hold.
  const held = create();
  moveGrip(held, rotation(Y, 0.6));
  followGrip(held, delta);
  assert.ok(held.current.angleTo(held.grip) > 0.3, "The casting must trail the hand.");
  let previous = Infinity;
  for (let time = 0; time < 1; time += delta) {
    followGrip(held, delta);
    const lead = held.current.angleTo(held.grip);
    assert.ok(lead <= previous + 1e-6, "The casting must not bounce around the hand.");
    assert.ok(held.angularVelocity.length() <= MAX_DRAG_SPEED + 1e-9);
    previous = lead;
  }
  assert.ok(previous < 0.001 && held.angularVelocity.length() < 0.01, "A held casting must come to rest.");
  for (let index = 0; index < 20; index++) moveGrip(held, rotation(Y, 0.5));
  assert.ok(held.current.angleTo(held.grip) < 1.21, "The hand must slip instead of winding up.");

}

const topOf = motion => UP.clone().applyQuaternion(motion.current);
const tiltOf = motion => topOf(motion).angleTo(Y);
const energyOf = ({ current, angularVelocity }) => {
  const local = angularVelocity.clone().applyQuaternion(current.clone().invert());
  return local.clone().multiply(local).dot(INERTIA) / 2 - GRAVITY * UP.clone().applyQuaternion(current).y;
};

// Without friction it must obey the physics of a free casting: constant energy,
// and constant spin momentum about the upright axis.
for (const [axis, angle, velocity] of [[X, 2, [0, 0, 0]], [Z, 2.4, [0.5, 1, 0]], [X, 0.4, [2, 3, -1]]]) {
  const free = create();
  free.current.copy(rotation(axis, angle));
  free.angularVelocity.set(...velocity);
  const spinOf = () => free.angularVelocity.clone().applyQuaternion(free.current.clone().invert())
    .multiply(INERTIA).applyQuaternion(free.current).y;
  const energy = energyOf(free), spin = spinOf();
  for (let frame = 0; frame < 600; frame++) {
    coast(free, 1 / 60, 0, UP, 0);
    assert.ok(Math.abs(energyOf(free) - energy) < 0.06, `A frictionless casting must keep its energy (${energy.toFixed(3)} became ${energyOf(free).toFixed(3)}).`);
    assert.ok(Math.abs(spinOf() - spin) < 1e-6, "Gravity must not change its spin momentum.");
  }
}

// Small swings must take the time a real pendulum of this shape would.
for (const [axis, inertia] of [[X, INERTIA.x], [Z, INERTIA.z]]) {
  const swing = create();
  swing.current.copy(rotation(axis, 0.1));
  let time = 0;
  while (topOf(swing).dot(axis === X ? Z : X) * (axis === X ? 1 : -1) > 0) { coast(swing, 1 / 240, 0, UP, 0); time += 1 / 240; }
  assert.ok(Math.abs(time * 4 - 2 * Math.PI * Math.sqrt(inertia / GRAVITY)) < 0.05, "Its swings must match a pendulum's.");
}

// With friction, from every kind of release, it falls, swings less each time, and stops.
let longest = 0;
for (const axis of [X, Z, new THREE.Vector3(1, 0, 1).normalize()]) for (const tilt of [0.4, 1.2, 2.4, 3]) for (const flick of [0, 3, -3]) {
  const thrown = create();
  thrown.current.copy(rotation(Y, 0.7).multiply(rotation(axis, tilt)));
  thrown.angularVelocity.set(flick / 3, flick, 0);
  const before = thrown.angularVelocity.clone();
  let energy = Infinity, time = 0, settled = false;
  for (; time < 15 && !settled; time += 1 / 60) {
    const speed = thrown.angularVelocity.clone();
    settled = coast(thrown, 1 / 60, SPIN, UP);
    if (!time) assert.ok(thrown.angularVelocity.distanceTo(before) < 0.35, "It must leave the hand as it was moving.");
    assert.ok(thrown.angularVelocity.distanceTo(speed) < 0.5, "Its speed must never jump.");
    // The motor only ever adds the energy of its slow spin.
    const now = energyOf(thrown);
    assert.ok(now < energy + 0.02, "It must not gain energy as it swings.");
    energy = Math.min(energy, now);
  }
  longest = Math.max(longest, time);
  assert.ok(settled, `It must settle (${axis.toArray()} ${tilt} ${flick}, tilt ${tiltOf(thrown).toFixed(3)}).`);
}
assert.ok(longest < 12, `It must settle in good time (${longest.toFixed(1)}s).`);

// Lying as in a deep roll and let go, it passes upright, then swings back by less each time.
const dropped = create();
dropped.current.copy(rotation(Z, 2.3));
const peaks = [];
let rising = false, lastTilt = 2.3;
for (let time = 0; time < 10; time += 1 / 120) {
  coast(dropped, 1 / 120, 0, UP);
  const tilt = tiltOf(dropped);
  if (rising && tilt < lastTilt) peaks.push(lastTilt);
  rising = tilt > lastTilt;
  lastTilt = tilt;
}
const swings = peaks.filter(peak => peak > 0.02);
assert.ok(swings.length >= 2 && swings.length <= 5 && swings.every((peak, index) => peak < (swings[index - 1] ?? 2.3) * 0.7),
  `It must swing a few times, less each time (${swings.map(peak => peak.toFixed(2))}).`);

// A throw to the left keeps it spinning left, without ever turning back.
assert.deepEqual([spinAfter(2, SPIN), spinAfter(-2, SPIN), spinAfter(0.1, -SPIN), spinAfter(-0.3, SPIN)], [SPIN, -SPIN, -SPIN, SPIN]);
const left = create();
left.angularVelocity.set(0, -3, 0);
for (let frame = 0; frame < 600; frame++) {
  coast(left, 1 / 60, spinAfter(-3, SPIN), UP);
  assert.ok(left.angularVelocity.y < -SPIN + 0.001, "A left throw must not reverse.");
}

// The same throw must follow the same path on every display.
const ends = [30, 60, 144].map(rate => {
  const thrown = create();
  thrown.current.copy(rotation(Z, 1.5));
  thrown.angularVelocity.set(0.5, 2.5, 0);
  for (let frame = 0; frame < rate * 2; frame++) coast(thrown, 1 / rate, SPIN, UP);
  return thrown.current;
});
assert.ok(ends[0].angleTo(ends[2]) < 0.05 && ends[1].angleTo(ends[2]) < 0.05, "Motion must not depend on frame rate.");
console.log(`Emblem motion passed: a trailing grip, true pendulum swings, conserved energy, and settling within ${longest.toFixed(1)}s; a deep roll swings back ${swings.map(peak => Math.round(peak * 57.3) + "°").join(", ")}.`);

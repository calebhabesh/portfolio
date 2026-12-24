import * as THREE from "three";

// The lion is a rigid bronze casting, free to turn any way about its center and
// weighted low. A hand can turn it. Once released, only gravity, its momentum,
// and friction decide its path: nothing steers it toward a pose.
export const MAX_DRAG_SPEED = 4.8;
// How closely the casting follows the hand. Critically damped, so it never bounces.
const GRIP = 15;
// The hand can lead by this much before it slips.
const MAX_LEAD = 1.2;
// How hard it is to turn about its width, height, and depth, per unit of mass.
// Measured from the model as solid metal: 1.66 wide, 1.94 tall, and 0.32 deep.
export const INERTIA = new THREE.Vector3(0.2256, 0.1644, 0.3768);
// Gravity times how far the weight hangs below the center. It rocks forward and
// back about every 2.3 seconds, and more slowly from side to side.
export const GRAVITY = 1.75;
// The pivot and grass take some of each swing. The constant drag ends the last one,
// and stays weak enough that it cannot hold the casting off level.
const SWING_DAMPING = 1.25;
const SWING_DRAG = 0.02;
// The same for the upright axis, where the motor's steady spin takes over again.
const SPIN_DAMPING = 0.55;
const SPIN_DRAG = 0.12;
const THROW_SPEED = 0.6;
const MAX_STEP = 1 / 240;

const difference = new THREE.Quaternion();
const step = new THREE.Quaternion();
const axis = new THREE.Vector3();

// The shortest rotation from one orientation to another, as axis times angle.
function rotationBetween(from, to, out) {
  difference.copy(from).invert().premultiply(to);
  const sign = difference.w < 0 ? -1 : 1;
  const sine = Math.hypot(difference.x, difference.y, difference.z);
  if (sine < 1e-7) return out.set(0, 0, 0);
  const angle = 2 * Math.atan2(sine, Math.abs(difference.w));
  return out.set(difference.x, difference.y, difference.z).multiplyScalar(sign * angle / sine);
}

function turn(motion, seconds) {
  const speed = motion.angularVelocity.length();
  if (speed < 1e-6) return;
  step.setFromAxisAngle(axis.copy(motion.angularVelocity).divideScalar(speed), speed * seconds);
  motion.current.premultiply(step).normalize();
}

const error = new THREE.Vector3();

// Fixed small steps keep the motion the same at any frame rate.
function inSteps(delta, advance) {
  const count = Math.max(1, Math.ceil(delta / MAX_STEP - 1e-9));
  for (let index = 0; index < count; index += 1) advance(delta / count);
}

// Turn the hand's orientation, letting it slip when it gets too far ahead.
export function moveGrip(motion, rotation) {
  motion.grip.premultiply(rotation).normalize();
  const lead = motion.current.angleTo(motion.grip);
  if (lead > MAX_LEAD) motion.grip.slerpQuaternions(motion.current, motion.grip.clone(), MAX_LEAD / lead);
}

export function followGrip(motion, delta) {
  inSteps(delta, (seconds) => {
    rotationBetween(motion.current, motion.grip, error);
    motion.angularVelocity.multiplyScalar(1 - 2 * GRIP * seconds).addScaledVector(error, GRIP * GRIP * seconds);
    motion.angularVelocity.clampLength(0, MAX_DRAG_SPEED);
    turn(motion, seconds);
  });
}

const inverse = new THREE.Quaternion();
const before = new THREE.Quaternion();
const bodyUp = new THREE.Vector3();
const momentum = new THREE.Vector3();

// Convert between spin and angular momentum. The casting resists each of its own
// axes differently, so its momentum can point away from the axis it turns on.
function toMomentum(motion, out) {
  inverse.copy(motion.current).invert();
  return out.copy(motion.angularVelocity).applyQuaternion(inverse).multiply(INERTIA).applyQuaternion(motion.current);
}
function toVelocity(motion, from) {
  inverse.copy(motion.current).invert();
  motion.angularVelocity.copy(from).applyQuaternion(inverse).divide(INERTIA).applyQuaternion(motion.current);
}

const slow = (speed, damping, drag, seconds) => Math.max(0, speed - (speed * damping + drag) * seconds);

// A sideways throw decides which way the lion spins from then on. Anything
// slower keeps the direction it had.
export function spinAfter(speed, spin) {
  return Math.abs(speed) > THROW_SPEED ? Math.sign(speed) * Math.abs(spin) : spin;
}

// Let the released casting move freely. `restingUp` is the direction in the
// model that points up at rest. Returns whether it is back in its steady spin.
export function coast(motion, delta, spinSpeed, restingUp, friction = 1) {
  const velocity = motion.angularVelocity;
  inSteps(delta, (seconds) => {
    // The low weight pulls the casting's top back toward straight up.
    bodyUp.copy(restingUp).applyQuaternion(motion.current);
    toMomentum(motion, momentum);
    momentum.x -= bodyUp.z * GRAVITY * seconds;
    momentum.z += bodyUp.x * GRAVITY * seconds;
    toVelocity(motion, momentum);
    if (friction) {
      const swing = Math.hypot(velocity.x, velocity.z);
      const kept = swing > 1e-9 ? slow(swing, SWING_DAMPING * friction, SWING_DRAG * friction, seconds) / swing : 0;
      velocity.x *= kept;
      velocity.z *= kept;
      const excess = velocity.y - spinSpeed;
      velocity.y = spinSpeed + Math.sign(excess) * slow(Math.abs(excess), SPIN_DAMPING * friction, SPIN_DRAG * friction, seconds);
      toMomentum(motion, momentum);
    }
    // Turning keeps the momentum, not the spin, which is what makes it tumble.
    // Take the spin from halfway through the turn, so no energy creeps in.
    before.copy(motion.current);
    turn(motion, seconds / 2);
    toVelocity(motion, momentum);
    motion.current.copy(before);
    turn(motion, seconds);
    toVelocity(motion, momentum);
  });
  bodyUp.copy(restingUp).applyQuaternion(motion.current);
  return Math.hypot(bodyUp.x, bodyUp.z) < 0.006 && bodyUp.y > 0
    && Math.hypot(velocity.x, velocity.z) < 0.012 && Math.abs(velocity.y - spinSpeed) < 0.012;
}

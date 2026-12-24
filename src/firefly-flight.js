const STEP_MS = 60;

const smooth = value => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * t * (t * (t * 6 - 15) + 10);
};

// Plan one firefly's flight as evenly spaced samples, in grid cells.
// Wandering velocities are integrated into a path, so direction and speed
// change gradually, and unrelated frequencies keep a flight from repeating.
export function planFireflyFlight(random, duration) {
  const between = (low, high) => low + random() * (high - low);
  const wave = (low, high, strength) => ({ rate: between(low, high), phase: between(0, Math.PI * 2), strength });
  const sum = (waves, t) => waves.reduce((total, { rate, phase, strength }) => total + strength * Math.sin(rate * t + phase), 0);
  // Nearer lights look larger and brighter, and cover more ground.
  const depth = random();
  const speed = 0.65 + depth * 0.6;
  const sideways = [wave(0.7, 1.5, 0.3), wave(1.9, 3.1, 0.2), wave(3.8, 5.6, 0.09)];
  const vertical = [wave(0.9, 1.7, 0.2), wave(2.3, 3.7, 0.13), wave(4.2, 6, 0.05)];
  const climb = between(0.3, 0.46), breeze = between(-0.1, 0.1);
  // Real fireflies brighten quickly, then dim slowly, each at its own pace.
  let pulseStart = 0, pulseLength = between(1100, 1700);
  const goOut = duration - between(0, Math.min(900, duration * 0.3)), dimming = Math.min(between(600, 1000), duration * 0.4);
  const steps = Math.max(2, Math.ceil(duration / STEP_MS));
  const samples = [];
  let x = 0, y = 0;
  for (let step = 0; step <= steps; step++) {
    const time = step / steps * duration, seconds = time / 1000;
    if (time > pulseStart + pulseLength) {
      pulseStart += pulseLength;
      pulseLength = between(1100, 2000);
    }
    const pulse = (time - pulseStart) / pulseLength;
    const glow = pulse < 0.28 ? smooth(pulse / 0.28) : 1 - smooth((pulse - 0.28) / 0.72);
    const awake = smooth(time / 500) * smooth((goOut - time) / dimming);
    samples.push({
      offset: step / steps, x, y,
      opacity: awake * (0.3 + 0.7 * glow) * (0.72 + 0.28 * depth),
      scale: (0.7 + 0.5 * depth) * (0.9 + 0.16 * glow),
    });
    // Glow in place first, then ease into flight.
    const lift = smooth((time - 150) / 1300) * speed * (duration / steps) / 1000;
    x += (sum(sideways, seconds) + breeze) * lift;
    y -= (climb + sum(vertical, seconds)) * lift;
  }
  return samples;
}

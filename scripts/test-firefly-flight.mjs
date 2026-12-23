import assert from "node:assert/strict";
import { planFireflyFlight } from "../src/firefly-flight.js";
import { seededRandom } from "../src/maze-pathfinding.js";

const climbs = [];
for (let seed = 1; seed <= 2000; seed++) {
  const duration = 1000 + seed % 34 * 100;
  const flight = planFireflyFlight(seededRandom(seed), duration);
  assert.deepEqual(planFireflyFlight(seededRandom(seed), duration), flight, "A seed must repeat its flight.");
  assert.deepEqual([flight[0].offset, flight.at(-1).offset], [0, 1]);
  assert.equal(flight[0].opacity, 0, "A light must fade in.");
  assert.ok(flight.at(-1).opacity < 1e-9, "A light must go out before its flight ends.");
  assert.ok(flight.every(sample => sample.opacity >= 0 && sample.opacity <= 1));
  const step = duration / (flight.length - 1) / 1000;
  const velocity = flight.slice(1).map((sample, index) => [(sample.x - flight[index].x) / step, (sample.y - flight[index].y) / step]);
  assert.ok(Math.hypot(...velocity[0]) < 0.02, "A light must ease into flight, not jump.");
  for (let index = 0; index < velocity.length; index++) {
    assert.ok(Math.hypot(...velocity[index]) < 1.6, "Flights must stay slow.");
    // A sharp turn or a speed step would show up as a jump in velocity.
    if (index) assert.ok(Math.hypot(velocity[index][0] - velocity[index - 1][0], velocity[index][1] - velocity[index - 1][1]) < 0.22,
      "Speed and direction must change gradually.");
    assert.ok(Math.abs(flight[index + 1].opacity - flight[index].opacity) < 0.4, "The glow must swell, not blink.");
  }
  if (duration > 3000) climbs.push(-flight.at(-1).y);
}
climbs.sort((a, b) => a - b);
assert.ok(climbs[climbs.length >> 1] > 0.4, "Most lights must climb.");
assert.ok(climbs.at(-1) - climbs[0] > 0.8, "Flights must differ from each other.");
console.log("Firefly flights passed: gradual turns and speeds, soft glows, and varied climbs across 2,000 flights.");

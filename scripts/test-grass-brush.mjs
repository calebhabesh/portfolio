import assert from "node:assert/strict";
import { brushHeight, createGrassBrush, limitStroke, partingPush, strokeContact } from "../src/grass-brush.js";

assert.equal(partingPush(0), 0, "Blades under the cursor must not jump to one side.");
for (let offset = 0.01; offset < 1; offset += 0.01) {
  assert.ok(partingPush(offset) > 0 && partingPush(offset) <= 1);
  assert.ok(Math.abs(partingPush(offset) + partingPush(-offset)) < 1e-12, "Grass must part evenly.");
  assert.ok(Math.abs(partingPush(offset) - partingPush(offset - 0.01)) < 0.1, "The push must vary smoothly.");
}
assert.ok(partingPush(0.9) < 0.01, "Distant grass must stay still.");
assert.equal(strokeContact(0.5, 0, 1), 1, "A fast stroke must touch every blade it crosses.");
assert.ok(strokeContact(2, 0, 1) < 0.01);
assert.equal(brushHeight(-0.7, -0.89, 0.5), 1);
assert.equal(brushHeight(0.3, -0.89, 0.5), 0, "A cursor on the lion's face must not move the grass.");
assert.equal(limitStroke(9), limitStroke(1));

const { brush, update } = createGrassBrush();
update(1 / 60, { x: 0.8, y: 0.2 });
assert.deepEqual([brush.x, brush.previousX], [0.8, 0.8], "The brush must appear at the pointer, without a sweep.");
let previous = brush.strength;
for (let frame = 0; frame < 60; frame++) {
  update(1 / 60, { x: -0.4, y: 0.2 });
  assert.ok(brush.strength >= previous && brush.strength - previous < 0.2, "Contact must ease in.");
  previous = brush.strength;
}
assert.ok(Math.abs(brush.x + 0.4) < 0.001 && brush.strength > 0.99);
for (let frame = 0; frame < 180; frame++) update(1 / 60, null);
assert.equal(brush.strength, 0, "The grass must be released once the cursor leaves.");
console.log("Grass brush passed: even parting, smooth falloff, fast strokes, height, and easing.");

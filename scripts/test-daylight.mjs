import assert from "node:assert/strict";
import { atTorontoHour, daylightAt, sunPosition, torontoHour } from "../src/daylight.js";

// Published Toronto sunrise and sunset times, in UTC. At the horizon the
// geometric sun sits 0.83 degrees low, from refraction and its own radius.
for (const [event, instant] of [
  ["June sunrise", "2026-06-21T09:36:00Z"], ["June sunset", "2026-06-22T01:03:00Z"],
  ["December sunrise", "2026-12-21T12:48:00Z"], ["December sunset", "2026-12-21T21:44:00Z"],
]) {
  const { elevation, rising } = sunPosition(new Date(instant));
  assert.ok(Math.abs(elevation + 0.83) < 0.6, `${event} is off: the sun is at ${elevation.toFixed(2)} degrees.`);
  assert.equal(rising, event.includes("sunrise"), `${event} puts the sun on the wrong side.`);
}

// Toronto's clock applies in summer and winter time.
assert.equal(torontoHour(new Date("2026-07-01T16:30:00Z")), 12.5);
assert.equal(torontoHour(new Date("2026-01-15T17:30:00Z")), 12.5);

for (const day of ["2026-06-21T16:00:00Z", "2026-12-21T17:00:00Z"].map(value => new Date(value))) {
  assert.equal(daylightAt(atTorontoHour(12.5, day)).day, 1, "Noon must be full daylight all year.");
  assert.equal(daylightAt(atTorontoHour(0.5, day)).night, 1, "Midnight must be full night all year.");
  let previous = daylightAt(atTorontoHour(0, day));
  let goldenPeak = 0;
  for (let minute = 1; minute < 1440; minute++) {
    const date = atTorontoHour(minute / 60, day);
    assert.ok(Math.abs(torontoHour(date) - minute / 60) < 0.001, "A preview must land on its hour.");
    const light = daylightAt(date);
    assert.ok(Math.abs(light.day + light.golden + light.night - 1) < 1e-9);
    for (const name of ["day", "golden", "night"]) {
      assert.ok(light[name] >= -1e-9 && light[name] <= 1 + 1e-9);
      assert.ok(Math.abs(light[name] - previous[name]) < 0.05, "Light must change gradually.");
    }
    // The low sun changes sides here, so none of it may be showing.
    if (light.rising !== previous.rising) assert.ok(light.golden < 1e-9, "The sun jumped across the lion.");
    goldenPeak = Math.max(goldenPeak, light.golden);
    previous = light;
  }
  assert.ok(goldenPeak > 0.99, "Every day needs a golden hour.");
}
console.log("Daylight passed: sun position, Toronto clock, gradual light, and side changes.");

// Lights the lion by the real sun over Toronto. Solar position depends only on
// the instant and the place, so the visitor's own timezone never matters.
const LATITUDE = 43.653, LONGITUDE = -79.383;
const RADIANS = Math.PI / 180;
const HOUR_MS = 3_600_000;

const torontoClock = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Toronto", hourCycle: "h23", hour: "numeric", minute: "numeric", second: "numeric",
});

export function torontoHour(date) {
  const part = Object.fromEntries(torontoClock.formatToParts(date).map(({ type, value }) => [type, Number(value)]));
  return part.hour + part.minute / 60 + part.second / 3600;
}

// The same day in Toronto, moved to another hour. Used for previews.
export function atTorontoHour(hour, date = new Date()) {
  return new Date(date.getTime() + (hour - torontoHour(date)) * HOUR_MS);
}

// Low-precision solar position, good to a fraction of a degree.
export function sunPosition(date) {
  const days = date.getTime() / 86_400_000 - 10957.5;
  const meanAnomaly = (357.529 + 0.98560028 * days) * RADIANS;
  const meanLongitude = 280.459 + 0.98564736 * days;
  const longitude = (meanLongitude + 1.915 * Math.sin(meanAnomaly) + 0.02 * Math.sin(2 * meanAnomaly)) * RADIANS;
  const tilt = 23.439 * RADIANS;
  const rightAscension = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude));
  const declination = Math.asin(Math.sin(tilt) * Math.sin(longitude));
  const siderealTime = (280.46062 + 360.98564737 * days + LONGITUDE) * RADIANS;
  const hourAngle = siderealTime - rightAscension;
  const latitude = LATITUDE * RADIANS;
  return {
    elevation: Math.asin(Math.sin(latitude) * Math.sin(declination)
      + Math.cos(latitude) * Math.cos(declination) * Math.cos(hourAngle)) / RADIANS,
    // The sun climbs until it crosses due south, then sinks.
    rising: Math.sin(hourAngle) < 0,
  };
}

function smoothstep(low, high, value) {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

// How much of each kind of light is present. The three always add up to one.
export function daylightAt(date) {
  const { elevation, rising } = sunPosition(date);
  const day = smoothstep(3, 11, elevation);
  const night = 1 - smoothstep(-9, -2, elevation);
  return { day, night, golden: 1 - day - night, rising, elevation };
}

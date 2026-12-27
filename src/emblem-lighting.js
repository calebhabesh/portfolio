import * as THREE from "three";
import { daylightAt } from "./daylight.js";

const color = (hex) => new THREE.Color(hex);
const direction = (x, y, z) => new THREE.Vector3(x, y, z);

// Each look changes only the light, never the lion's materials. `cracks` is how
// strongly the light held inside the lion shows. Midday is the
// original studio lighting. `sun` and `sky` multiply the grass and soil colors.
const LOOKS = {
  day: {
    exposure: { light: 1.08, dark: 1.18 },
    environment: 1,
    skyColor: color(0xfff8e8), groundColor: color(0x315e45), ambient: { light: 1.6, dark: 1.4 },
    keyColor: color(0xfff1d6), nearKey: 2.1, farKey: 2.1, keyHeight: 3.5,
    rimColor: color(0xa8c8ff), rim: { light: 1.15, dark: 1.3 },
    sunDirection: direction(-0.55, 0.72, 0.62),
    sun: new THREE.Color(1, 1, 1), sky: { light: new THREE.Color(1, 1, 1), dark: new THREE.Color(1, 1, 1) },
    shadow: new THREE.Vector2(0.05, -0.03),
    cracks: 1.2,
  },
  // `near` is the side the low sun shines from.
  golden: {
    exposure: { light: 1.06, dark: 1.12 },
    environment: 0.85,
    skyColor: color(0xffe2c2), groundColor: color(0x4a4030), ambient: { light: 1.3, dark: 1.1 },
    keyColor: color(0xffc88f), nearKey: 3.7, farKey: 0.9, keyHeight: 1.9,
    rimColor: color(0xffb070), rim: { light: 2.2, dark: 2.6 },
    sunDirection: direction(-0.86, 0.38, 0.42),
    sun: new THREE.Color(1.5, 0.98, 0.52),
    sky: { light: new THREE.Color(0.92, 0.76, 0.66), dark: new THREE.Color(0.82, 0.66, 0.58) },
    shadow: new THREE.Vector2(0.17, -0.06),
    cracks: 1.35,
  },
  night: {
    exposure: { light: 0.98, dark: 0.92 },
    environment: 0.56,
    skyColor: color(0xd2dff8), groundColor: color(0x2c4048), ambient: { light: 1.3, dark: 1.1 },
    keyColor: color(0xd3e1ff), nearKey: 2.6, farKey: 0.8, keyHeight: 4.2,
    rimColor: color(0xb8d2ff), rim: { light: 2.4, dark: 3 },
    sunDirection: direction(-0.45, 0.85, 0.45),
    sun: new THREE.Color(0.30, 0.48, 0.92),
    sky: { light: new THREE.Color(0.22, 0.33, 0.62), dark: new THREE.Color(0.17, 0.27, 0.52) },
    shadow: new THREE.Vector2(0.04, -0.03),
    cracks: 1.7,
  },
};
const NAMES = Object.keys(LOOKS);

export function createEmblemLighting(scene, renderer) {
  const ambient = new THREE.HemisphereLight();
  const keyLeft = new THREE.DirectionalLight();
  const keyRight = new THREE.DirectionalLight();
  const rim = new THREE.DirectionalLight();
  rim.position.set(0, 3, -3.5);
  scene.add(ambient, keyLeft, keyRight, rim);

  // Shared by the grass and soil shaders, which light themselves.
  const uniforms = {
    uSunDirection: { value: new THREE.Vector3() },
    uSunLight: { value: new THREE.Color() },
    uSkyLight: { value: new THREE.Color() },
    uShadowOffset: { value: new THREE.Vector2() },
  };
  // Time in seconds, which the scene advances, and strength.
  const crackLight = { value: new THREE.Vector2(0, 0) };
  const skyTint = new THREE.Color();
  let date = new Date();
  // 0 is the light theme and 1 the dark one; a switch eases between them.
  let darkness = 0;
  const themed = ({ light, dark }) => light + (dark - light) * darkness;
  let phase = daylightAt(date);

  function apply() {
    phase = daylightAt(date);
    const number = (read) => NAMES.reduce((total, name) => total + phase[name] * read(LOOKS[name]), 0);
    const blend = (target, read) => {
      target.setScalar(0);
      for (const name of NAMES) target.addScaledVector(read(LOOKS[name]), phase[name]);
    };
    const tint = (target, read) => {
      target.setRGB(
        number((look) => read(look).r), number((look) => read(look).g), number((look) => read(look).b),
        THREE.ColorManagement.workingColorSpace,
      );
    };
    renderer.toneMappingExposure = number((look) => themed(look.exposure));
    scene.environmentIntensity = number((look) => look.environment);
    tint(ambient.color, (look) => look.skyColor);
    tint(ambient.groundColor, (look) => look.groundColor);
    ambient.intensity = number((look) => themed(look.ambient));
    tint(keyLeft.color, (look) => look.keyColor);
    keyRight.color.copy(keyLeft.color);
    tint(rim.color, (look) => look.rimColor);
    rim.intensity = number((look) => themed(look.rim));

    // The low sun lights the left side after dawn and the right before dusk.
    // The moon stays on the left. Sides trade only while neither key leads.
    const sunset = phase.rising ? 0 : phase.golden;
    const near = number((look) => look.nearKey), far = number((look) => look.farKey);
    const swing = sunset * (LOOKS.golden.nearKey - LOOKS.golden.farKey);
    keyLeft.intensity = near - swing;
    keyRight.intensity = far + swing;
    const keyHeight = number((look) => look.keyHeight);
    keyLeft.position.set(-3.2, keyHeight, 4);
    keyRight.position.set(3.2, keyHeight, 4);

    blend(uniforms.uSunDirection.value, (look) => look.sunDirection);
    uniforms.uSunDirection.value.x -= 2 * sunset * LOOKS.golden.sunDirection.x;
    uniforms.uSunDirection.value.normalize();
    tint(uniforms.uSunLight.value, (look) => look.sun);
    tint(uniforms.uSkyLight.value, (look) => skyTint.lerpColors(look.sky.light, look.sky.dark, darkness));
    blend(uniforms.uShadowOffset.value, (look) => look.shadow);
    uniforms.uShadowOffset.value.x -= 2 * sunset * LOOKS.golden.shadow.x;
    crackLight.value.y = number((look) => look.cracks);
  }

  return {
    uniforms,
    crackLight,
    get phase() { return phase; },
    setDate(next) { date = next; apply(); },
    setDarkness(next) { darkness = next; apply(); },
  };
}

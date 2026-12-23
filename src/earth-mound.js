import * as THREE from "three";

// The heap reaches slightly past the grass so loose soil shows around it.
const RADIUS_X = 1.27;
const RADIUS_Z = 0.8;
const HEAP_DROP = 0.105;
const RINGS = 30;
const SEGMENTS = 144;
const CLUMP_COUNT = 420;
const CRUMB_COUNT = 1500;
const FIBER_COUNT = 190;
const STONE_COUNT = 16;

// An analytic shadow keeps the lion grounded without a shadow-map pass.
// The grass and soil share it, so both darken together as the lion turns.
export const EMBLEM_SHADOW_GLSL = `
  uniform vec2 uEmblemAxis;
  uniform vec2 uShadowOffset;
  float emblemShadow(vec2 ground) {
    vec2 offsetGround = ground - uShadowOffset;
    float axisLength = length(uEmblemAxis);
    vec2 axis = axisLength > 0.001 ? uEmblemAxis / axisLength : vec2(1.0, 0.0);
    float along = dot(offsetGround, axis) / mix(0.30, 0.66, axisLength);
    float across = dot(offsetGround, vec2(-axis.y, axis.x)) / 0.27;
    return exp(-(along * along * along * along + across * across));
  }
`;

const NOISE_GLSL = `
  float soilHash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float soilNoise(vec3 p) {
    vec3 cell = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(soilHash(cell), soilHash(cell + vec3(1, 0, 0)), f.x),
          mix(soilHash(cell + vec3(0, 1, 0)), soilHash(cell + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(soilHash(cell + vec3(0, 0, 1)), soilHash(cell + vec3(1, 0, 1)), f.x),
          mix(soilHash(cell + vec3(0, 1, 1)), soilHash(cell + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
`;

function hash(x, z) {
  const value = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

function noise(x, z) {
  const cellX = Math.floor(x), cellZ = Math.floor(z);
  const fx = x - cellX, fz = z - cellZ;
  const tx = fx * fx * (3 - 2 * fx), tz = fz * fz * (3 - 2 * fz);
  const near = hash(cellX, cellZ) * (1 - tx) + hash(cellX + 1, cellZ) * tx;
  const far = hash(cellX, cellZ + 1) * (1 - tx) + hash(cellX + 1, cellZ + 1) * tx;
  return near * (1 - tz) + far * tz;
}

// Spilled soil has uneven lobes rather than a clean elliptical edge. The broad
// lobes mirror left to right, and fine ones even out toward both ends, so the
// heap reaches equally far on each side of the lion.
function rimScale(angle) {
  const x = Math.cos(angle), z = Math.sin(angle);
  const broad = noise(Math.abs(x) * 2.3 + 9, z * 2.3 + 4);
  const fine = noise(x * 8 + 3, z * 8 + 7);
  const ends = THREE.MathUtils.smoothstep(Math.abs(x), 0.6, 0.95);
  return 0.9 + broad * 0.14 + THREE.MathUtils.lerp(fine, 0.5, ends) * 0.09;
}

// Map a point in the unit disc to a spot whose surrounding soil reaches at
// least `margin` further out, so grass follows the heap's uneven outline.
export function plantingSpot(angle, radius, margin) {
  const rim = rimScale(angle);
  return {
    x: Math.cos(angle) * radius * (rim * RADIUS_X - margin),
    z: Math.sin(angle) * radius * (rim * RADIUS_Z - margin),
  };
}

// Height of the loose heap relative to the ground the lion stands over.
export function heapHeight(x, z) {
  const unitX = x / RADIUS_X, unitZ = z / RADIUS_Z;
  const radius = Math.hypot(unitX, unitZ) / rimScale(Math.atan2(unitZ, unitX));
  const slope = THREE.MathUtils.clamp((radius - 0.62) / 0.38, 0, 1);
  const lumps = (noise(x * 9, z * 9) - 0.5) * 0.03 + (noise(x * 24, z * 24) - 0.5) * 0.018;
  // Stay under the lion's clearance in the middle and thin out at the edge.
  return -HEAP_DROP * slope ** 1.35 + lumps * (0.45 + slope * 0.8) * (radius > 1 ? 0.2 : 1);
}

function createHeapGeometry() {
  const positions = [0, heapHeight(0, 0), 0];
  const indices = [];
  for (let ring = 1; ring <= RINGS; ring += 1) {
    for (let segment = 0; segment < SEGMENTS; segment += 1) {
      const angle = (segment / SEGMENTS) * Math.PI * 2;
      const reach = (ring / RINGS) * rimScale(angle);
      const x = Math.cos(angle) * reach * RADIUS_X;
      const z = Math.sin(angle) * reach * RADIUS_Z;
      positions.push(x, heapHeight(x, z), z);
    }
  }
  for (let segment = 0; segment < SEGMENTS; segment += 1) {
    indices.push(0, 1 + ((segment + 1) % SEGMENTS), 1 + segment);
  }
  for (let row = 0; row < RINGS - 1; row += 1) {
    for (let segment = 0; segment < SEGMENTS; segment += 1) {
      const next = (segment + 1) % SEGMENTS;
      const a = 1 + row * SEGMENTS + segment;
      const b = 1 + row * SEGMENTS + next;
      indices.push(a, b, a + SEGMENTS, b, b + SEGMENTS, a + SEGMENTS);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// Dent an icosahedron into an irregular lump. Shared corners hash alike, so
// the faceted surface stays closed.
function createClumpGeometry(detail, roughness) {
  const geometry = new THREE.IcosahedronGeometry(1, detail);
  const positions = geometry.attributes.position;
  for (let index = 0; index < positions.count; index += 1) {
    const x = positions.getX(index), y = positions.getY(index), z = positions.getZ(index);
    const key = hash(Math.round(x * 50) + Math.round(y * 50) * 0.37, Math.round(z * 50));
    const scale = 1 - roughness * 0.5 + key * roughness;
    positions.setXYZ(index, x * scale, y * scale, z * scale);
  }
  geometry.computeVertexNormals();
  return geometry;
}

// A dry root fiber: a thin ribbon that arches out of the soil and back.
function createFiberGeometry() {
  const positions = [];
  const indices = [];
  for (let index = 0; index <= 6; index += 1) {
    const t = index / 6;
    const y = Math.sin(t * Math.PI) * 0.22;
    const z = Math.sin(t * 5) * 0.13;
    positions.push(t - 0.5, y - 0.06, z, t - 0.5, y + 0.06, z);
    if (index < 6) {
      const base = index * 2;
      indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function createSoilMaterial(uniforms, kind) {
  const material = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    side: kind === "fiber" ? THREE.DoubleSide : THREE.FrontSide,
    toneMapped: false,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>
        varying vec3 vSoilPosition;
        varying vec3 vSoilNormal;
        varying float vSoilTone;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vSoilPosition = (instanceMatrix * vec4(position, 1.0)).xyz;
          vSoilNormal = mat3(instanceMatrix) * normal;
          vSoilTone = fract(sin(dot(instanceMatrix[3].xz, vec2(91.7, 47.3))) * 4375.85);
        #else
          vSoilPosition = position;
          vSoilNormal = normal;
          vSoilTone = 0.35;
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 vSoilPosition;
        varying vec3 vSoilNormal;
        varying float vSoilTone;
        uniform float uSoilLight;
        uniform vec3 uSunDirection;
        uniform vec3 uSunLight;
        uniform vec3 uSkyLight;
        ${EMBLEM_SHADOW_GLSL}
        ${NOISE_GLSL}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        vec3 soilNormal = normalize(vSoilNormal);
        float clumps = soilNoise(vSoilPosition * 13.0);
        float crumbs = soilNoise(vSoilPosition * 43.0 + 7.0);
        float grit = soilNoise(vSoilPosition * 110.0 + 19.0);
        float relief = clumps * 0.5 + crumbs * 0.32 + grit * 0.18;
        // Nudge the normal with the noise slope so crumbs catch the light.
        vec3 slope = vec3(
          soilNoise(vSoilPosition * 43.0 + vec3(7.5, 7.0, 7.0)) - crumbs,
          0.0,
          soilNoise(vSoilPosition * 43.0 + vec3(7.0, 7.0, 7.5)) - crumbs
        );
        soilNormal = normalize(soilNormal - slope * 2.1);
        float sun = max(0.0, dot(soilNormal, uSunDirection));
        ${{
    stone: `
        vec3 soil = mix(vec3(0.17, 0.12, 0.085), vec3(0.46, 0.36, 0.26), relief);
        `,
    fiber: `
        vec3 soil = mix(vec3(0.24, 0.13, 0.065), vec3(0.56, 0.39, 0.21), vSoilTone);
        `,
    earth: `
        // Dry red savanna topsoil over darker, faintly layered earth.
        vec3 topsoil = mix(vec3(0.09, 0.036, 0.016), vec3(0.50, 0.245, 0.115), smoothstep(0.22, 0.78, relief));
        float layer = soilNoise(vec3(vSoilPosition.x * 3.0, vSoilPosition.y * 55.0, vSoilPosition.z * 3.0));
        vec3 subsoil = mix(vec3(0.085, 0.036, 0.018), vec3(0.29, 0.125, 0.055), relief * 0.6 + layer * 0.4);
        vec3 soil = mix(topsoil, subsoil, smoothstep(-0.015, -0.075, vSoilPosition.y + (clumps - 0.5) * 0.03));
        soil = mix(soil, vec3(0.58, 0.43, 0.25), smoothstep(0.74, 0.90, grit) * 0.6);
        soil *= mix(0.55, 1.0, smoothstep(0.16, 0.40, crumbs));
        soil *= 0.72 + 0.5 * vSoilTone;
        `,
  }[kind]}
        float underside = mix(0.62, 1.0, smoothstep(-0.13, -0.02, vSoilPosition.y))
          * mix(0.62, 1.0, smoothstep(-0.7, 0.5, soilNormal.y));
        float contact = 1.0 - 0.68 * emblemShadow(vSoilPosition.xz);
        diffuseColor.rgb = soil * (uSkyLight * 0.34 + uSunLight * sun * 0.92) * underside * contact * uSoilLight;`);
  };
  material.customProgramCacheKey = () => `portfolio-soil-v3-${kind}`;
  return material;
}

export function createEarthMound(scene, groundY, emblemAxis, random, daylight) {
  const uniforms = { ...daylight, uEmblemAxis: emblemAxis, uSoilLight: { value: 1 } };
  const group = new THREE.Group();
  group.position.y = groundY;
  const soilMaterial = createSoilMaterial(uniforms, "earth");
  const stoneMaterial = createSoilMaterial(uniforms, "stone");
  const fiberMaterial = createSoilMaterial(uniforms, "fiber");
  const heap = new THREE.Mesh(createHeapGeometry(), soilMaterial);
  const dummy = new THREE.Object3D();
  group.add(heap);

  function scatter(geometry, material, count, place) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    for (let index = 0; index < count; index += 1) {
      const angle = random() * Math.PI * 2;
      place(angle);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    }
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  }
  function settle(angle, radius, lift) {
    const reach = radius * rimScale(angle);
    const x = Math.cos(angle) * reach * RADIUS_X;
    const z = Math.sin(angle) * reach * RADIUS_Z;
    dummy.position.set(x, heapHeight(x, z) + lift, z);
    dummy.rotation.set(random() * 6, random() * 6, random() * 6);
  }

  const scattered = [
    // Lumps gather on the slope, where they break up the heap's outline.
    scatter(createClumpGeometry(1, 0.55), soilMaterial, CLUMP_COUNT, (angle) => {
      const size = 0.012 + random() ** 2.2 * 0.03;
      settle(angle, 0.5 + random() ** 0.6 * 0.52, size * 0.2);
      dummy.scale.set(size * (0.8 + random() * 0.6), size * (0.7 + random() * 0.4), size);
    }),
    // Fine crumbs cover everything and trail off past the edge.
    scatter(createClumpGeometry(0, 0.7), soilMaterial, CRUMB_COUNT, (angle) => {
      const spill = random() < 0.16;
      const size = (0.004 + random() ** 2 * 0.009) * (spill ? 0.85 : 1);
      settle(angle, spill ? 1 + random() ** 2 * 0.1 : 0.42 + random() ** 0.7 * 0.6, size * 0.4);
      dummy.scale.set(size * (0.8 + random() * 0.7), size, size);
    }),
    scatter(createClumpGeometry(1, 0.2), stoneMaterial, STONE_COUNT, (angle) => {
      const size = 0.007 + random() ** 2 * 0.012;
      settle(angle, 0.72 + random() * 0.26, size * 0.3);
      dummy.scale.set(size * 1.3, size * 0.8, size);
    }),
    scatter(createFiberGeometry(), fiberMaterial, FIBER_COUNT, (angle) => {
      const length = 0.035 + random() * 0.075;
      settle(angle, 0.6 + random() ** 0.7 * 0.44, 0.004);
      dummy.rotation.set((random() - 0.5) * 1.4, random() * 6.3, (random() - 0.5) * 0.7);
      dummy.scale.set(length, length * (0.5 + random() * 0.7), length);
    }),
  ];
  scene.add(group);

  return {
    setDarkness(darkness) {
      uniforms.uSoilLight.value = 1.12 + (0.88 - 1.12) * darkness;
    },
    dispose() {
      scene.remove(group);
      heap.geometry.dispose();
      for (const mesh of scattered) {
        mesh.geometry.dispose();
        mesh.dispose();
      }
      soilMaterial.dispose();
      stoneMaterial.dispose();
      fiberMaterial.dispose();
    },
  };
}

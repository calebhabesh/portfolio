import * as THREE from "three";
import { brushHeight, limitStroke, partingPush, strokeContact } from "./grass-brush.js";
import { createEarthMound, EMBLEM_SHADOW_GLSL, heapHeight, plantingSpot } from "./earth-mound.js";

const UP = new THREE.Vector3(0, 1, 0);
const BLADE_COUNT = 9;
// One blade per tuft is a taller stalk that can carry a seed head.
const STALK_INDEX = 4;
const PACKED_BEND_ATTRIBUTE_COUNT = Math.ceil(BLADE_COUNT / 2);
const PROBE_LEVELS = [0.1, 0.3, 0.5, 0.7, 0.9];
const COLLISION_RADIUS = 0.08;
const CONTACT_SEARCH_RADIUS = 0.22;
const CONTACT_SOLVER_ITERATIONS = 3;
const MAX_ROTATION_PER_SUBSTEP = 0.035;
const MAX_TRANSLATION_PER_SUBSTEP = 0.035;
const MAX_TIME_PER_SUBSTEP = 0.02;
const DISTANCE_FIELD_CELL_SIZE = 0.035;
const MAX_NORMALIZED_BEND = 1;
// How far the cursor parts a blade, as a share of its height, and how much of
// its own movement it passes on.
const BRUSH_LEAN = 0.95;
const BRUSH_DRAG = 8;

function seededRandom(seed = 41729) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function createSignedDistanceField(collider) {
  const bounds = collider.geometry.boundingBox.clone().expandByScalar(CONTACT_SEARCH_RADIUS);
  const size = bounds.getSize(new THREE.Vector3());
  const dimensions = [size.x, size.y, size.z].map((axisSize) => (
    Math.max(3, Math.min(72, Math.ceil(axisSize / DISTANCE_FIELD_CELL_SIZE) + 1))
  ));
  const step = new THREE.Vector3(
    size.x / (dimensions[0] - 1),
    size.y / (dimensions[1] - 1),
    size.z / (dimensions[2] - 1),
  );
  const values = new Float32Array(dimensions[0] * dimensions[1] * dimensions[2]);
  const insideMask = new Uint8Array(values.length);
  const point = new THREE.Vector3();
  const closestHit = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };

  function valueIndex(x, y, z) {
    return x + dimensions[0] * (y + dimensions[1] * z);
  }

  const ray = new THREE.Ray(
    new THREE.Vector3(),
    new THREE.Vector3(0, 0, 1),
  );
  for (let y = 0; y < dimensions[1]; y += 1) {
    const sampleY = bounds.min.y + step.y * y;
    for (let x = 0; x < dimensions[0]; x += 1) {
      const sampleX = bounds.min.x + step.x * x;
      ray.origin.set(sampleX, sampleY, bounds.min.z - step.z);

      collider.components.forEach((component) => {
        if (
          sampleX < component.bounds.min.x
          || sampleX > component.bounds.max.x
          || sampleY < component.bounds.min.y
          || sampleY > component.bounds.max.y
        ) return;

        const intersections = component.bvh.raycast(
          ray,
          THREE.DoubleSide,
          0,
          size.z + CONTACT_SEARCH_RADIUS * 2,
        );
        intersections.sort((first, second) => first.distance - second.distance);
        const hitPositions = [];
        intersections.forEach((intersection) => {
          const hitZ = ray.origin.z + intersection.distance;
          const previousHit = hitPositions.at(-1);
          if (previousHit === undefined || Math.abs(hitZ - previousHit) > 1e-4) {
            hitPositions.push(hitZ);
          }
        });
        if (hitPositions.length < 2) return;

        const pairedHitCount = hitPositions.length - (hitPositions.length % 2);
        for (let hitIndex = 0; hitIndex < pairedHitCount; hitIndex += 2) {
          const intervalStart = hitPositions[hitIndex];
          const intervalEnd = hitPositions[hitIndex + 1];
          for (let z = 0; z < dimensions[2]; z += 1) {
            const sampleZ = bounds.min.z + step.z * z;
            if (sampleZ >= intervalStart - 1e-5 && sampleZ <= intervalEnd + 1e-5) {
              insideMask[valueIndex(x, y, z)] = 1;
            }
          }
        }
      });
    }
  }

  const unionNormals = new Float32Array(values.length * 3);
  const unionDepth = new Float32Array(values.length);
  const assignedNormal = new Uint8Array(values.length);
  const normalQueue = new Int32Array(values.length);
  let queueStart = 0;
  let queueEnd = 0;
  const boundaryDepth = Math.min(step.x, step.y, step.z) * 0.5;
  const neighborOffsets = [
    [-1, 0, 0],
    [1, 0, 0],
    [0, -1, 0],
    [0, 1, 0],
    [0, 0, -1],
    [0, 0, 1],
  ];

  for (let z = 0; z < dimensions[2]; z += 1) {
    for (let y = 0; y < dimensions[1]; y += 1) {
      for (let x = 0; x < dimensions[0]; x += 1) {
        const index = valueIndex(x, y, z);
        if (!insideMask[index]) continue;

        let normalX = 0;
        let normalY = 0;
        let normalZ = 0;
        neighborOffsets.forEach(([offsetX, offsetY, offsetZ]) => {
          const neighborX = x + offsetX;
          const neighborY = y + offsetY;
          const neighborZ = z + offsetZ;
          if (
            neighborX < 0 || neighborX >= dimensions[0]
            || neighborY < 0 || neighborY >= dimensions[1]
            || neighborZ < 0 || neighborZ >= dimensions[2]
            || !insideMask[valueIndex(neighborX, neighborY, neighborZ)]
          ) {
            normalX += offsetX;
            normalY += offsetY;
            normalZ += offsetZ;
          }
        });
        const normalLength = Math.hypot(normalX, normalY, normalZ);
        if (normalLength < 1e-6) continue;

        unionNormals[index * 3] = normalX / normalLength;
        unionNormals[index * 3 + 1] = normalY / normalLength;
        unionNormals[index * 3 + 2] = normalZ / normalLength;
        unionDepth[index] = boundaryDepth;
        assignedNormal[index] = 1;
        normalQueue[queueEnd] = index;
        queueEnd += 1;
      }
    }
  }

  const layerSize = dimensions[0] * dimensions[1];
  while (queueStart < queueEnd) {
    const index = normalQueue[queueStart];
    queueStart += 1;
    const z = Math.floor(index / layerSize);
    const layerIndex = index - z * layerSize;
    const y = Math.floor(layerIndex / dimensions[0]);
    const x = layerIndex - y * dimensions[0];

    neighborOffsets.forEach(([offsetX, offsetY, offsetZ]) => {
      const neighborX = x + offsetX;
      const neighborY = y + offsetY;
      const neighborZ = z + offsetZ;
      if (
        neighborX < 0 || neighborX >= dimensions[0]
        || neighborY < 0 || neighborY >= dimensions[1]
        || neighborZ < 0 || neighborZ >= dimensions[2]
      ) return;
      const neighborIndex = valueIndex(neighborX, neighborY, neighborZ);
      if (!insideMask[neighborIndex] || assignedNormal[neighborIndex]) return;

      unionNormals[neighborIndex * 3] = unionNormals[index * 3];
      unionNormals[neighborIndex * 3 + 1] = unionNormals[index * 3 + 1];
      unionNormals[neighborIndex * 3 + 2] = unionNormals[index * 3 + 2];
      unionDepth[neighborIndex] = unionDepth[index]
        + (offsetX !== 0 ? step.x : offsetY !== 0 ? step.y : step.z);
      assignedNormal[neighborIndex] = 1;
      normalQueue[queueEnd] = neighborIndex;
      queueEnd += 1;
    });
  }

  for (let z = 0; z < dimensions[2]; z += 1) {
    for (let y = 0; y < dimensions[1]; y += 1) {
      for (let x = 0; x < dimensions[0]; x += 1) {
        const index = valueIndex(x, y, z);
        if (insideMask[index]) {
          values[index] = -Math.max(boundaryDepth, unionDepth[index]);
          continue;
        }
        point.set(
          bounds.min.x + step.x * x,
          bounds.min.y + step.y * y,
          bounds.min.z + step.z * z,
        );
        collider.bvh.closestPointToPoint(point, closestHit);
        values[index] = closestHit.distance;
      }
    }
  }

  function sampleDistance(samplePoint) {
    if (!bounds.containsPoint(samplePoint)) return Infinity;

    const gridX = (samplePoint.x - bounds.min.x) / step.x;
    const gridY = (samplePoint.y - bounds.min.y) / step.y;
    const gridZ = (samplePoint.z - bounds.min.z) / step.z;
    const x0 = Math.min(dimensions[0] - 2, Math.max(0, Math.floor(gridX)));
    const y0 = Math.min(dimensions[1] - 2, Math.max(0, Math.floor(gridY)));
    const z0 = Math.min(dimensions[2] - 2, Math.max(0, Math.floor(gridZ)));
    const tx = THREE.MathUtils.clamp(gridX - x0, 0, 1);
    const ty = THREE.MathUtils.clamp(gridY - y0, 0, 1);
    const tz = THREE.MathUtils.clamp(gridZ - z0, 0, 1);
    const c000 = values[valueIndex(x0, y0, z0)];
    const c100 = values[valueIndex(x0 + 1, y0, z0)];
    const c010 = values[valueIndex(x0, y0 + 1, z0)];
    const c110 = values[valueIndex(x0 + 1, y0 + 1, z0)];
    const c001 = values[valueIndex(x0, y0, z0 + 1)];
    const c101 = values[valueIndex(x0 + 1, y0, z0 + 1)];
    const c011 = values[valueIndex(x0, y0 + 1, z0 + 1)];
    const c111 = values[valueIndex(x0 + 1, y0 + 1, z0 + 1)];
    const x00 = THREE.MathUtils.lerp(c000, c100, tx);
    const x10 = THREE.MathUtils.lerp(c010, c110, tx);
    const x01 = THREE.MathUtils.lerp(c001, c101, tx);
    const x11 = THREE.MathUtils.lerp(c011, c111, tx);
    return THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(x00, x10, ty),
      THREE.MathUtils.lerp(x01, x11, ty),
      tz,
    );
  }

  const gradientSample = new THREE.Vector3();
  function sampleGradient(samplePoint, target) {
    gradientSample.copy(samplePoint);
    gradientSample.x += step.x;
    const positiveX = sampleDistance(gradientSample);
    gradientSample.x -= step.x * 2;
    const negativeX = sampleDistance(gradientSample);
    gradientSample.copy(samplePoint);
    gradientSample.y += step.y;
    const positiveY = sampleDistance(gradientSample);
    gradientSample.y -= step.y * 2;
    const negativeY = sampleDistance(gradientSample);
    gradientSample.copy(samplePoint);
    gradientSample.z += step.z;
    const positiveZ = sampleDistance(gradientSample);
    gradientSample.z -= step.z * 2;
    const negativeZ = sampleDistance(gradientSample);
    target.set(
      (positiveX - negativeX) / (step.x * 2),
      (positiveY - negativeY) / (step.y * 2),
      (positiveZ - negativeZ) / (step.z * 2),
    );
    if (!Number.isFinite(target.lengthSq()) || target.lengthSq() < 1e-8) {
      target.set(0, 1, 0);
    } else {
      target.normalize();
    }
    return target;
  }

  function sampleUnionNormal(samplePoint, target) {
    if (!bounds.containsPoint(samplePoint)) return target.set(0, 1, 0);

    const gridX = (samplePoint.x - bounds.min.x) / step.x;
    const gridY = (samplePoint.y - bounds.min.y) / step.y;
    const gridZ = (samplePoint.z - bounds.min.z) / step.z;
    const x0 = Math.min(dimensions[0] - 2, Math.max(0, Math.floor(gridX)));
    const y0 = Math.min(dimensions[1] - 2, Math.max(0, Math.floor(gridY)));
    const z0 = Math.min(dimensions[2] - 2, Math.max(0, Math.floor(gridZ)));
    const tx = THREE.MathUtils.clamp(gridX - x0, 0, 1);
    const ty = THREE.MathUtils.clamp(gridY - y0, 0, 1);
    const tz = THREE.MathUtils.clamp(gridZ - z0, 0, 1);

    function interpolateComponent(component) {
      const c000 = unionNormals[valueIndex(x0, y0, z0) * 3 + component];
      const c100 = unionNormals[valueIndex(x0 + 1, y0, z0) * 3 + component];
      const c010 = unionNormals[valueIndex(x0, y0 + 1, z0) * 3 + component];
      const c110 = unionNormals[valueIndex(x0 + 1, y0 + 1, z0) * 3 + component];
      const c001 = unionNormals[valueIndex(x0, y0, z0 + 1) * 3 + component];
      const c101 = unionNormals[valueIndex(x0 + 1, y0, z0 + 1) * 3 + component];
      const c011 = unionNormals[valueIndex(x0, y0 + 1, z0 + 1) * 3 + component];
      const c111 = unionNormals[valueIndex(x0 + 1, y0 + 1, z0 + 1) * 3 + component];
      const x00 = THREE.MathUtils.lerp(c000, c100, tx);
      const x10 = THREE.MathUtils.lerp(c010, c110, tx);
      const x01 = THREE.MathUtils.lerp(c001, c101, tx);
      const x11 = THREE.MathUtils.lerp(c011, c111, tx);
      return THREE.MathUtils.lerp(
        THREE.MathUtils.lerp(x00, x10, ty),
        THREE.MathUtils.lerp(x01, x11, ty),
        tz,
      );
    }

    target.set(
      interpolateComponent(0),
      interpolateComponent(1),
      interpolateComponent(2),
    );
    if (target.lengthSq() < 1e-8) return sampleGradient(samplePoint, target);
    return target.normalize();
  }

  return {
    bounds,
    dimensions,
    step,
    values,
    unionNormals,
    sampleDistance,
    sampleGradient,
    sampleUnionNormal,
  };
}

function createTuftGeometry() {
  const random = seededRandom(70121);
  const segmentCount = 6;
  const positions = [];
  const normals = [];
  const uvs = [];
  const bladeIndices = [];
  const bladeHeights = [];
  const indices = [];
  const bladeTemplates = [];

  for (let bladeIndex = 0; bladeIndex < BLADE_COUNT; bladeIndex += 1) {
    const angle = (bladeIndex / BLADE_COUNT) * Math.PI * 2 + (random() - 0.5) * 0.7;
    const rightX = Math.cos(angle);
    const rightZ = Math.sin(angle);
    const normalX = -rightZ;
    const normalZ = rightX;
    const leanAngle = angle + (random() - 0.5) * 1.5;
    const leanX = Math.cos(leanAngle);
    const leanZ = Math.sin(leanAngle);
    const rootRadius = 0.015 + random() * 0.105;
    const rootX = Math.cos(angle) * rootRadius;
    const rootZ = Math.sin(angle) * rootRadius;
    const isStalk = bladeIndex === STALK_INDEX;
    const bladeHeight = (0.78 + random() * 0.32) * (isStalk ? 1.16 : 1);
    // Slightly wider than life so the veins survive at the hero's size.
    const bladeWidth = 0.038 + random() * 0.022;
    const leanAmount = 0.08 + random() * 0.12;
    const vertexOffset = positions.length / 3;
    bladeTemplates.push({
      rootX,
      rootZ,
      height: bladeHeight,
      leanX: leanX * leanAmount,
      leanZ: leanZ * leanAmount,
    });

    for (let segmentIndex = 0; segmentIndex <= segmentCount; segmentIndex += 1) {
      const heightRatio = segmentIndex / segmentCount;
      const curve = heightRatio * heightRatio;
      const centerX = rootX + leanX * leanAmount * curve;
      const centerZ = rootZ + leanZ * leanAmount * curve;
      // Sturdy base, full body, and a fine but not sub-pixel tip.
      const baseFlare = 0.65 + 0.35 * Math.min(1, heightRatio * 3.0);
      const taper = isStalk ? 1 : Math.max(0.1, 1.0 - 0.9 * Math.pow(heightRatio, 1.7));
      const halfWidth = bladeWidth * baseFlare * taper * 0.5;
      const y = bladeHeight * heightRatio;

      positions.push(
        centerX - rightX * halfWidth,
        y,
        centerZ - rightZ * halfWidth,
        centerX + rightX * halfWidth,
        y,
        centerZ + rightZ * halfWidth,
      );
      normals.push(normalX, 0.1 * heightRatio, normalZ, normalX, 0.1 * heightRatio, normalZ);
      uvs.push(0, heightRatio, 1, heightRatio);
      bladeIndices.push(bladeIndex, bladeIndex);
      bladeHeights.push(bladeHeight, bladeHeight);
    }

    for (let segmentIndex = 0; segmentIndex < segmentCount; segmentIndex += 1) {
      const lowerLeft = vertexOffset + segmentIndex * 2;
      const lowerRight = lowerLeft + 1;
      const upperLeft = lowerLeft + 2;
      const upperRight = lowerLeft + 3;
      indices.push(lowerLeft, lowerRight, upperLeft, lowerRight, upperRight, upperLeft);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute(
    "grassBladeIndex",
    new THREE.Float32BufferAttribute(bladeIndices, 1),
  );
  geometry.setAttribute(
    "grassBladeHeight",
    new THREE.Float32BufferAttribute(bladeHeights, 1),
  );
  geometry.setIndex(indices);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return { geometry, bladeTemplates };
}

const GRASS_BASE = { light: new THREE.Color(0x52662e), dark: new THREE.Color(0x5e6e34) };
const GRASS_TIP = { light: new THREE.Color(0xc0a957), dark: new THREE.Color(0xc8b05d) };

function createGrassMaterial(timeUniform, colorUniforms, emblemAxis, daylight) {
  const material = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, daylight);
    shader.uniforms.uGrassTime = timeUniform;
    shader.uniforms.uEmblemAxis = emblemAxis;
    shader.uniforms.uGrassBaseColor = colorUniforms.base;
    shader.uniforms.uGrassTipColor = colorUniforms.tip;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uGrassTime;
        attribute float grassBladeIndex;
        attribute float grassBladeHeight;
        attribute vec4 instanceBend0;
        attribute vec4 instanceBend1;
        attribute vec4 instanceBend2;
        attribute vec4 instanceBend3;
        attribute vec4 instanceBend4;
        attribute float instancePhase;
        varying float vGrassHeight;
        varying vec2 vGrassUv;
        varying vec2 vGrassGround;
        varying vec2 vGrassNormal;
        varying float vGrassSeed;
        varying float vGrassStalk;

        vec2 getGrassBend(float bladeIndex) {
          if (bladeIndex < 0.5) return instanceBend0.xy;
          if (bladeIndex < 1.5) return instanceBend0.zw;
          if (bladeIndex < 2.5) return instanceBend1.xy;
          if (bladeIndex < 3.5) return instanceBend1.zw;
          if (bladeIndex < 4.5) return instanceBend2.xy;
          if (bladeIndex < 5.5) return instanceBend2.zw;
          if (bladeIndex < 6.5) return instanceBend3.xy;
          if (bladeIndex < 7.5) return instanceBend3.zw;
          return instanceBend4.xy;
        }`,
      )
      .replace(
        "#include <begin_vertex>",
        `vec3 transformed = vec3(position);
        float grassHeight = clamp(uv.y, 0.0, 1.0);
        float bendWeight = pow(grassHeight, 1.2);
        vec2 grassBend = getGrassBend(grassBladeIndex);
        float instanceHeight = length(instanceMatrix[1].xyz);
        float normalizedBend = clamp(
          length(grassBend) / max(0.001, grassBladeHeight * instanceHeight),
          0.0,
          0.96
        );
        float uprightScale = sqrt(max(0.001, 1.0 - normalizedBend * normalizedBend));
        transformed.y *= uprightScale;
        float spatialPhase = instancePhase + grassBladeIndex * 0.43
          + instanceMatrix[3].x * 1.7 + instanceMatrix[3].z * 2.1;
        float broadWind = sin(uGrassTime * 0.82 + spatialPhase) * 0.018;
        float fineWind = sin(uGrassTime * 1.73 + spatialPhase * 1.61) * 0.008;
        float crossWind = cos(uGrassTime * 0.67 + spatialPhase * 1.23) * 0.012;
        transformed.x += (grassBend.x + broadWind + fineWind) * bendWeight;
        transformed.z += (grassBend.y + crossWind + fineWind * 0.45) * bendWeight;
        vGrassHeight = grassHeight;
        vGrassUv = uv;
        vGrassGround = (instanceMatrix * vec4(transformed, 1.0)).xz;
        vGrassNormal = (mat3(instanceMatrix) * vec3(normal.x, 0.0, normal.z)).xz;
        vGrassSeed = fract(sin(instancePhase * 12.9898 + grassBladeIndex * 78.233) * 43758.5453);
        vGrassStalk = 1.0 - step(0.5, abs(grassBladeIndex - ${STALK_INDEX}.0));`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform vec3 uGrassBaseColor;
        uniform vec3 uGrassTipColor;
        uniform vec3 uSunDirection;
        uniform vec3 uSunLight;
        uniform vec3 uSkyLight;
        varying float vGrassHeight;
        varying vec2 vGrassUv;
        varying vec2 vGrassGround;
        varying vec2 vGrassNormal;
        varying float vGrassSeed;
        varying float vGrassStalk;
        ${EMBLEM_SHADOW_GLSL}

        float grassHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float grassNoise(vec2 p) {
          vec2 cell = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(grassHash(cell), grassHash(cell + vec2(1.0, 0.0)), f.x),
            mix(grassHash(cell + vec2(0.0, 1.0)), grassHash(cell + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float across = (vGrassUv.x - 0.5) * 2.0;
        float edgeFactor = abs(across);
        // The stalk is wide enough for a seed head. Trim it back to a thin
        // stem below the head. Only about one tuft in five has seeded; the rest
        // of the stalks taper like ordinary blades.
        float seeded = vGrassStalk * step(0.8, fract(vGrassSeed * 7.31));
        float head = seeded * smoothstep(0.66, 0.70, vGrassHeight);
        float husk = abs(fract(vGrassHeight * 34.0 - edgeFactor * 0.9 + vGrassSeed * 5.0) - 0.5) * 2.0;
        if (vGrassStalk > 0.5) {
          float headWidth = 1.0 - smoothstep(0.80, 1.0, vGrassHeight) * 0.75;
          float stem = 0.36 * (1.0 - smoothstep(0.5, 1.0, vGrassHeight) * 0.7);
          float outline = mix(stem, headWidth * (0.44 + 0.12 * husk), head);
          if (edgeFactor > outline) discard;
        }

        // Long parallel veins, broken up along the blade like dry fiber.
        float fiber = grassNoise(vec2(vGrassUv.x * 9.0 + vGrassSeed * 40.0, vGrassHeight * 5.0));
        float veins = 0.5 + 0.5 * sin(vGrassUv.x * 34.0 + fiber * 3.0);
        // Fade detail finer than a pixel so distant blades do not shimmer.
        float detail = 1.0 - smoothstep(0.12, 0.42, fwidth(vGrassUv.x));
        float blotch = grassNoise(vec2(vGrassUv.x * 2.2 + vGrassSeed * 17.0, vGrassHeight * 8.0 + vGrassSeed * 31.0));
        float midrib = 1.0 - smoothstep(0.04, 0.24, edgeFactor);

        // Each blade dries at its own rate: some stay olive, others go russet.
        float dryness = clamp(vGrassHeight * 1.15 + 0.12 + (vGrassSeed - 0.5) * 0.75 + (blotch - 0.5) * 0.35, 0.0, 1.0);
        vec3 bladeColor = mix(uGrassBaseColor, uGrassTipColor, dryness);
        vec3 russet = uGrassTipColor * vec3(0.80, 0.56, 0.42);
        bladeColor = mix(bladeColor, russet, smoothstep(0.80, 1.0, fract(vGrassSeed * 3.7)) * 0.62);
        bladeColor = mix(bladeColor, russet, smoothstep(0.80, 1.0, vGrassHeight) * blotch * 0.7);
        bladeColor *= mix(1.0, 0.80 + 0.32 * veins, detail);
        bladeColor *= 1.0 + midrib * 0.16 * detail;
        bladeColor *= 0.86 + 0.26 * blotch;
        bladeColor = mix(bladeColor, mix(uGrassTipColor, russet, 0.3) * (0.84 + husk * 0.22), head * 0.85);

        // Thin blades glow with light from either side; a folded cross-section
        // keeps one half brighter, giving each blade some body.
        vec2 sunDirection = normalize(uSunDirection.xz);
        vec2 bladeNormal = normalize(vGrassNormal);
        float facing = abs(dot(bladeNormal, sunDirection));
        float fold = across * dot(vec2(bladeNormal.y, -bladeNormal.x), sunDirection);
        vec3 bladeLight = uSkyLight * 0.72 + uSunLight * (facing * 0.34 + fold * 0.20);
        float rootShade = mix(0.30, 1.12, smoothstep(0.0, 0.62, vGrassHeight));
        float contact = 1.0 - 0.55 * emblemShadow(vGrassGround) * (1.0 - vGrassHeight * 0.65);
        diffuseColor.rgb = bladeColor * bladeLight * rootShade * contact;`,
      );
  };
  material.customProgramCacheKey = () => "portfolio-savanna-grass-v6";
  return material;
}

export function createGrassField(scene, collider, groundY, distanceField, daylight) {
  const isCompact = window.innerWidth < 680;
  const tuftCount = isCompact ? 72 : 110;
  const { geometry, bladeTemplates } = createTuftGeometry();
  const bendValues = Array.from(
    { length: PACKED_BEND_ATTRIBUTE_COUNT },
    () => new Float32Array(tuftCount * 4),
  );
  const bendAttributes = bendValues.map(
    (values) => new THREE.InstancedBufferAttribute(values, 4),
  );
  const phaseValues = new Float32Array(tuftCount);
  const phaseAttribute = new THREE.InstancedBufferAttribute(phaseValues, 1);
  bendAttributes.forEach((attribute, index) => {
    attribute.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(`instanceBend${index}`, attribute);
  });
  geometry.setAttribute("instancePhase", phaseAttribute);

  const timeUniform = { value: 0 };
  const emblemAxis = { value: new THREE.Vector2(1, 0) };
  const axisVector = new THREE.Vector3();
  const mound = createEarthMound(scene, groundY, emblemAxis, seededRandom(90217), daylight);
  const colorUniforms = {
    base: { value: new THREE.Color(0x52662e) },
    tip: { value: new THREE.Color(0xc0a957) },
  };
  const material = createGrassMaterial(timeUniform, colorUniforms, emblemAxis, daylight);
  const mesh = new THREE.InstancedMesh(geometry, material, tuftCount);
  mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  scene.add(mesh);

  const random = seededRandom();
  const states = [];
  const matrix = new THREE.Matrix4();
  const orientation = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const root = new THREE.Vector3();

  for (let index = 0; index < tuftCount; index += 1) {
    const fieldAngle = index * Math.PI * (3 - Math.sqrt(5)) + (random() - 0.5) * 0.2;
    const fieldRadius = Math.sqrt((index + 0.45) / tuftCount);
    const edgeTaper = THREE.MathUtils.smoothstep(1 - fieldRadius, 0, 0.26);
    // Blades root up to 0.12 from their tuft's center. Leave a little more
    // than that so none of them stands past the edge of the soil.
    const spot = plantingSpot(fieldAngle, fieldRadius, 0.15);
    const x = spot.x + (random() - 0.5) * 0.05;
    const z = spot.z + (random() - 0.5) * 0.04;
    const height = (0.39 + random() * 0.18) * THREE.MathUtils.lerp(0.48, 1, edgeTaper);
    const rotation = random() * Math.PI * 2;
    // Root each tuft just inside the heap, following its slope.
    root.set(x, groundY + Math.min(0, heapHeight(x, z)) - 0.004, z);
    orientation.setFromAxisAngle(UP, rotation);
    scale.set(1, height, 1);
    matrix.compose(root, orientation, scale);
    mesh.setMatrixAt(index, matrix);
    phaseValues[index] = random() * Math.PI * 2;

    states.push({
      root: root.clone(),
      height,
      phase: phaseValues[index],
      rotationCos: Math.cos(rotation),
      rotationSin: Math.sin(rotation),
      blades: bladeTemplates.map(() => ({
        bend: new THREE.Vector2(),
        velocity: new THREE.Vector2(),
        // Where the cursor is holding this blade.
        leanX: 0,
        leanZ: 0,
        frequency: 7 + random() * 1.8,
        dampingRatio: 0.98 + random() * 0.08,
      })),
    });
  }
  mesh.instanceMatrix.needsUpdate = true;
  phaseAttribute.needsUpdate = true;

  if (!distanceField) throw new Error("The precomputed grass collision field is missing.");
  const distanceFieldBuildTime = 0;
  const inverseOrientation = new THREE.Quaternion();
  const inverseMatrix = new THREE.Matrix4();
  const inverseRotation = inverseMatrix.elements;
  const probePoint = new THREE.Vector3();
  const tuftCenter = new THREE.Vector3();
  const localPoint = new THREE.Vector3();
  const localNormal = new THREE.Vector3();
  const localSurfacePoint = new THREE.Vector3();
  const worldNormal = new THREE.Vector3();
  const surfacePoint = new THREE.Vector3();
  const previousSurfacePoint = new THREE.Vector3();
  const surfaceDelta = new THREE.Vector3();
  const lateral = new THREE.Vector2();
  const flattenDirection = new THREE.Vector2();
  const startOrientation = new THREE.Quaternion();
  const stepPrevious = new THREE.Quaternion();
  const stepCurrent = new THREE.Quaternion();
  const startPosition = new THREE.Vector3();
  const stepPreviousPosition = new THREE.Vector3();
  const stepCurrentPosition = new THREE.Vector3();
  let collisionEvents = 0;
  let maximumBend = 0;
  let maximumPenetration = 0;

  function integrateBlade(blade, delta) {
    const stiffness = blade.frequency * blade.frequency;
    const damping = 2 * blade.dampingRatio * blade.frequency;
    blade.velocity.x += (stiffness * (blade.leanX - blade.bend.x) - damping * blade.velocity.x) * delta;
    blade.velocity.y += (stiffness * (blade.leanZ - blade.bend.y) - damping * blade.velocity.y) * delta;
    blade.bend.addScaledVector(blade.velocity, delta);
  }

  // Wind is constant within a physics step, so each blade needs it only once.
  let windX = 0;
  let windZ = 0;
  function setBladeWind(state, bladeIndex, time) {
    const spatialPhase = state.phase + bladeIndex * 0.43
      + state.root.x * 1.7 + state.root.z * 2.1;
    const fineWind = Math.sin(time * 1.73 + spatialPhase * 1.61) * 0.008;
    windX = Math.sin(time * 0.82 + spatialPhase) * 0.018 + fineWind;
    windZ = Math.cos(time * 0.67 + spatialPhase * 1.23) * 0.012 + fineWind * 0.45;
  }

  function positionProbe(state, blade, template, heightRatio) {
    const bladeWorldHeight = state.height * template.height;
    const normalizedBend = THREE.MathUtils.clamp(
      Math.sqrt(blade.bend.x * blade.bend.x + blade.bend.y * blade.bend.y) / Math.max(0.001, bladeWorldHeight),
      0,
      MAX_NORMALIZED_BEND,
    );
    const uprightScale = Math.sqrt(Math.max(0, 1 - normalizedBend * normalizedBend));
    const heightCompression = uprightScale;
    const curve = heightRatio * heightRatio;
    const templateX = template.rootX + template.leanX * curve;
    const templateZ = template.rootZ + template.leanZ * curve;
    const localX = templateX + windX * heightRatio;
    const localZ = templateZ + windZ * heightRatio;
    return probePoint.set(
      state.root.x + state.rotationCos * localX + state.rotationSin * localZ
        + blade.bend.x * heightRatio,
      state.root.y + bladeWorldHeight * heightRatio * heightCompression,
      state.root.z - state.rotationSin * localX + state.rotationCos * localZ
        + blade.bend.y * heightRatio,
    );
  }

  // Bring the current probe into the lion's frame and measure its distance.
  function probeDistance(colliderPosition) {
    const x = probePoint.x - colliderPosition.x;
    const y = probePoint.y - colliderPosition.y;
    const z = probePoint.z - colliderPosition.z;
    localPoint.set(
      inverseRotation[0] * x + inverseRotation[4] * y + inverseRotation[8] * z,
      inverseRotation[1] * x + inverseRotation[5] * y + inverseRotation[9] * z,
      inverseRotation[2] * x + inverseRotation[6] * y + inverseRotation[10] * z,
    );
    return distanceField.distanceAt(localPoint.x, localPoint.y, localPoint.z);
  }

  function resolveProbe(
    state,
    blade,
    template,
    heightRatio,
    delta,
    previousColliderOrientation,
    currentColliderOrientation,
    previousColliderPosition,
    currentColliderPosition,
    sweepDistance,
    measureResidual,
  ) {
    positionProbe(state, blade, template, heightRatio);
    const signedDistance = probeDistance(currentColliderPosition);
    const effectiveRadius = COLLISION_RADIUS + Math.min(sweepDistance * 0.35, 0.04);
    if (!Number.isFinite(signedDistance) || signedDistance >= effectiveRadius) return false;

    if (signedDistance < 0) distanceField.sampleUnionNormal(localPoint, localNormal);
    else distanceField.sampleGradient(localPoint, localNormal);
    localSurfacePoint.copy(localPoint).addScaledVector(localNormal, -signedDistance);
    surfacePoint
      .copy(localSurfacePoint)
      .applyQuaternion(currentColliderOrientation)
      .add(currentColliderPosition);
    previousSurfacePoint
      .copy(localSurfacePoint)
      .applyQuaternion(previousColliderOrientation)
      .add(previousColliderPosition);
    worldNormal.copy(localNormal).applyQuaternion(currentColliderOrientation).normalize();
    const penetration = Math.min(
      COLLISION_RADIUS * 2.8,
      effectiveRadius - signedDistance,
    );
    surfaceDelta.subVectors(surfacePoint, previousSurfacePoint);
    lateral.set(worldNormal.x, worldNormal.z);
    let lateralAuthority = lateral.length();
    if (lateralAuthority < 1e-4) {
      lateral.set(surfaceDelta.x, surfaceDelta.z);
      lateralAuthority = 0.24;
    }
    if (lateral.lengthSq() < 1e-7) {
      lateral.set(probePoint.x - state.root.x, probePoint.z - state.root.z);
      lateralAuthority = 0.24;
    }
    if (lateral.lengthSq() < 1e-7) {
      lateral.set(1, 0);
      lateralAuthority = 0.24;
    }
    lateral.normalize();

    const flattenWeight = THREE.MathUtils.smoothstep(-worldNormal.y, 0.2, 0.92);
    if (flattenWeight > 0) {
      flattenDirection.copy(blade.bend);
      if (flattenDirection.lengthSq() < 1e-7) flattenDirection.copy(lateral);
      else flattenDirection.normalize();
      lateral.lerp(flattenDirection, flattenWeight).normalize();
      lateralAuthority = THREE.MathUtils.lerp(
        lateralAuthority,
        1,
        flattenWeight,
      );
    }

    const bendCorrection = penetration
      / (Math.max(0.1, heightRatio) * Math.max(0.24, lateralAuthority));
    blade.bend.addScaledVector(lateral, bendCorrection);
    const inverseDelta = 1 / Math.max(delta, 1 / 1000);
    blade.velocity.multiplyScalar(0.78);
    blade.velocity.x += surfaceDelta.x * inverseDelta * 0.32 * heightRatio;
    blade.velocity.y += surfaceDelta.z * inverseDelta * 0.32 * heightRatio;
    blade.velocity.addScaledVector(lateral, penetration * inverseDelta * 0.012);

    const maximumOffset = state.height * template.height * MAX_NORMALIZED_BEND;
    if (blade.bend.lengthSq() > maximumOffset * maximumOffset) {
      blade.bend.setLength(maximumOffset);
    }
    if (measureResidual) {
      positionProbe(state, blade, template, heightRatio);
      const residualPenetration = -probeDistance(currentColliderPosition);
      if (
        Number.isFinite(residualPenetration)
        && residualPenetration > maximumPenetration
      ) {
        maximumPenetration = residualPenetration;
      }
    }
    return true;
  }

  function physicsStep(
    time,
    delta,
    previousColliderOrientation,
    currentColliderOrientation,
    previousColliderPosition,
    currentColliderPosition,
  ) {
    inverseOrientation.copy(currentColliderOrientation).invert();
    inverseMatrix.makeRotationFromQuaternion(inverseOrientation);
    const sweepDistance = Math.min(
      collider.radius * previousColliderOrientation.angleTo(currentColliderOrientation)
        + previousColliderPosition.distanceTo(currentColliderPosition),
      collider.radius * 0.3,
    );

    for (const state of states) {
      for (const blade of state.blades) integrateBlade(blade, delta);

      tuftCenter
        .set(state.root.x, state.root.y + state.height * 0.52, state.root.z)
        .sub(currentColliderPosition)
        .applyQuaternion(inverseOrientation);
      const broadphaseRadius = state.height * 0.72 + CONTACT_SEARCH_RADIUS + sweepDistance;
      const canContact = distanceField.bounds.distanceToPoint(tuftCenter) <= broadphaseRadius;

      for (let bladeIndex = 0; bladeIndex < BLADE_COUNT; bladeIndex += 1) {
        const blade = state.blades[bladeIndex];
        const template = bladeTemplates[bladeIndex];
        if (canContact) {
          setBladeWind(state, bladeIndex, time);
          for (let iteration = 0; iteration < CONTACT_SOLVER_ITERATIONS; iteration += 1) {
            let touched = false;
            for (const heightRatio of PROBE_LEVELS) {
              if (
                resolveProbe(
                  state,
                  blade,
                  template,
                  heightRatio,
                  delta,
                  previousColliderOrientation,
                  currentColliderOrientation,
                  previousColliderPosition,
                  currentColliderPosition,
                  sweepDistance,
                  iteration === CONTACT_SOLVER_ITERATIONS - 1,
                )
              ) {
                collisionEvents += 1;
                touched = true;
              }
            }
            // Nothing moved this blade, so another pass would find the same.
            if (!touched) break;
          }
        }

        const bladeHeight = state.height * template.height;
        const maximumOffset = bladeHeight * MAX_NORMALIZED_BEND;
        if (blade.bend.lengthSq() > maximumOffset * maximumOffset) {
          blade.bend.setLength(maximumOffset);
        }
        const maximumVelocity = bladeHeight * 5.2;
        if (blade.velocity.lengthSq() > maximumVelocity * maximumVelocity) {
          blade.velocity.setLength(maximumVelocity);
        }
      }
    }
  }

  // Part the grass around the cursor. `brush` holds the slopes of its ray from
  // `eye`, so rows at every depth open where the cursor appears on screen.
  let brushed = false;
  function applyBrush(brush, eye) {
    if (brush.strength === 0 && !brushed) return;
    brushed = brush.strength > 0;
    for (const state of states) {
      const depth = eye.z - state.root.z;
      const x = eye.x + brush.x * depth, previousX = eye.x + brush.previousX * depth;
      const reach = brush.strength * brushHeight(eye.y + brush.y * depth, state.root.y, state.height);
      const stroke = limitStroke(x - previousX) * reach * BRUSH_DRAG;
      state.blades.forEach((blade, index) => {
        const { rootX, rootZ } = bladeTemplates[index];
        const bladeX = state.root.x + state.rotationCos * rootX + state.rotationSin * rootZ;
        const push = partingPush(bladeX - x) * reach;
        blade.leanX = push * state.height * BRUSH_LEAN;
        // Open slightly toward the front and back too, not only sideways.
        blade.leanZ = Math.abs(push) * Math.sign(state.root.z || 1) * state.height * 0.16;
        if (stroke !== 0) blade.velocity.x += stroke * strokeContact(bladeX, previousX, x);
      });
    }
  }

  function updateBendAttributes() {
    maximumBend = 0;
    states.forEach((state, index) => {
      state.blades.forEach((blade, bladeIndex) => {
        maximumBend = Math.max(maximumBend, blade.bend.length());
        const attributeIndex = Math.floor(bladeIndex / 2);
        const attributeOffset = index * 4 + (bladeIndex % 2) * 2;
        bendValues[attributeIndex][attributeOffset] =
          state.rotationCos * blade.bend.x - state.rotationSin * blade.bend.y;
        bendValues[attributeIndex][attributeOffset + 1] =
          state.rotationSin * blade.bend.x + state.rotationCos * blade.bend.y;
      });
    });
    bendAttributes.forEach((attribute) => {
      attribute.needsUpdate = true;
    });
  }

  function update(
    time,
    frameDelta,
    previousColliderOrientation,
    currentColliderOrientation,
    previousColliderPosition,
    currentColliderPosition,
  ) {
    timeUniform.value = time;
    axisVector.set(1, 0, 0).applyQuaternion(currentColliderOrientation);
    emblemAxis.value.set(axisVector.x, axisVector.z);
    maximumPenetration = 0;
    const timeSubsteps = Math.ceil(frameDelta / MAX_TIME_PER_SUBSTEP);
    const rotationSubsteps = Math.ceil(
      previousColliderOrientation.angleTo(currentColliderOrientation) / MAX_ROTATION_PER_SUBSTEP,
    );
    const translationSubsteps = Math.ceil(
      previousColliderPosition.distanceTo(currentColliderPosition)
        / MAX_TRANSLATION_PER_SUBSTEP,
    );
    const substeps = Math.min(
      24,
      Math.max(1, timeSubsteps, rotationSubsteps, translationSubsteps),
    );
    const substepDelta = frameDelta / substeps;
    startOrientation.copy(previousColliderOrientation);
    startPosition.copy(previousColliderPosition);

    for (let step = 0; step < substeps; step += 1) {
      stepPrevious.copy(startOrientation).slerp(currentColliderOrientation, step / substeps);
      stepCurrent
        .copy(startOrientation)
        .slerp(currentColliderOrientation, (step + 1) / substeps);
      stepPreviousPosition
        .copy(startPosition)
        .lerp(currentColliderPosition, step / substeps);
      stepCurrentPosition
        .copy(startPosition)
        .lerp(currentColliderPosition, (step + 1) / substeps);
      physicsStep(
        time + substepDelta * step,
        substepDelta,
        stepPrevious,
        stepCurrent,
        stepPreviousPosition,
        stepCurrentPosition,
      );
    }
    updateBendAttributes();
  }

  function setDarkness(darkness) {
    mound.setDarkness(darkness);
    colorUniforms.base.value.lerpColors(GRASS_BASE.light, GRASS_BASE.dark, darkness);
    colorUniforms.tip.value.lerpColors(GRASS_TIP.light, GRASS_TIP.dark, darkness);
  }

  updateBendAttributes();

  return {
    update,
    setDarkness,
    applyBrush,
    get collisionEvents() {
      return collisionEvents;
    },
    get maximumBend() {
      return maximumBend;
    },
    get maximumPenetration() {
      return maximumPenetration;
    },
    get initializationMilliseconds() {
      return distanceFieldBuildTime;
    },
    dispose() {
      scene.remove(mesh);
      mound.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}

import * as THREE from "three";

const COLLISION_FIELD_MAGIC = 0x31464453;
const COLLISION_FIELD_VERSION = 2;
const COLLISION_FIELD_HEADER_BYTES = 76;

function createSampler({ bounds, dimensions, step, values, distanceScale, unionNormals }) {
  const gradientSample = new THREE.Vector3();

  function valueIndex(x, y, z) {
    return x + dimensions[0] * (y + dimensions[1] * z);
  }

  const [countX, countY, countZ] = dimensions;
  const { x: minX, y: minY, z: minZ } = bounds.min;
  const { x: maxX, y: maxY, z: maxZ } = bounds.max;
  const { x: stepX, y: stepY, z: stepZ } = step;
  const layerSize = countX * countY;

  // The grass takes thousands of samples per frame, so this avoids vectors,
  // closures, and calls.
  function distanceAt(x, y, z) {
    if (!(x >= minX && x <= maxX && y >= minY && y <= maxY && z >= minZ && z <= maxZ)) return Infinity;

    const gridX = (x - minX) / stepX;
    const gridY = (y - minY) / stepY;
    const gridZ = (z - minZ) / stepZ;
    // Grid positions are never negative here, so truncating rounds down.
    const x0 = Math.min(countX - 2, gridX | 0);
    const y0 = Math.min(countY - 2, gridY | 0);
    const z0 = Math.min(countZ - 2, gridZ | 0);
    const tx = Math.min(1, gridX - x0);
    const ty = Math.min(1, gridY - y0);
    const tz = Math.min(1, gridZ - z0);
    const near = x0 + countX * y0 + layerSize * z0;
    const far = near + layerSize;
    const x00 = values[near] * (1 - tx) + values[near + 1] * tx;
    const x10 = values[near + countX] * (1 - tx) + values[near + countX + 1] * tx;
    const x01 = values[far] * (1 - tx) + values[far + 1] * tx;
    const x11 = values[far + countX] * (1 - tx) + values[far + countX + 1] * tx;
    return ((x00 * (1 - ty) + x10 * ty) * (1 - tz) + (x01 * (1 - ty) + x11 * ty) * tz) * distanceScale;
  }

  function sampleDistance(samplePoint) {
    return distanceAt(samplePoint.x, samplePoint.y, samplePoint.z);
  }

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
      const componentAt = (x, y, z) => (
        unionNormals[valueIndex(x, y, z) * 3 + component] / 127
      );
      const c000 = componentAt(x0, y0, z0);
      const c100 = componentAt(x0 + 1, y0, z0);
      const c010 = componentAt(x0, y0 + 1, z0);
      const c110 = componentAt(x0 + 1, y0 + 1, z0);
      const c001 = componentAt(x0, y0, z0 + 1);
      const c101 = componentAt(x0 + 1, y0, z0 + 1);
      const c011 = componentAt(x0, y0 + 1, z0 + 1);
      const c111 = componentAt(x0 + 1, y0 + 1, z0 + 1);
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

  return { bounds, dimensions, step, distanceAt, sampleDistance, sampleGradient, sampleUnionNormal };
}

export function parseCollisionField(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  if (view.byteLength < COLLISION_FIELD_HEADER_BYTES) {
    throw new Error("The emblem collision field is truncated.");
  }
  if (view.getUint32(0, true) !== COLLISION_FIELD_MAGIC) {
    throw new Error("The emblem collision field has an invalid signature.");
  }
  if (view.getUint32(4, true) !== COLLISION_FIELD_VERSION) {
    throw new Error("The emblem collision field uses an unsupported version.");
  }

  const dimensions = [
    view.getUint32(8, true),
    view.getUint32(12, true),
    view.getUint32(16, true),
  ];
  const bounds = new THREE.Box3(
    new THREE.Vector3(
      view.getFloat32(20, true),
      view.getFloat32(24, true),
      view.getFloat32(28, true),
    ),
    new THREE.Vector3(
      view.getFloat32(32, true),
      view.getFloat32(36, true),
      view.getFloat32(40, true),
    ),
  );
  const step = new THREE.Vector3(
    view.getFloat32(44, true),
    view.getFloat32(48, true),
    view.getFloat32(52, true),
  );
  const floorSafetyRadius = view.getFloat32(56, true);
  const colliderRadius = view.getFloat32(60, true);
  const valueCount = view.getUint32(64, true);
  const normalCount = view.getUint32(68, true);
  const distanceScale = view.getFloat32(72, true);
  const expectedValueCount = dimensions[0] * dimensions[1] * dimensions[2];
  if (
    valueCount !== expectedValueCount
    || normalCount !== valueCount * 3
    || !Number.isFinite(distanceScale)
    || distanceScale <= 0
  ) {
    throw new Error("The emblem collision field dimensions are inconsistent.");
  }

  const valuesEnd = COLLISION_FIELD_HEADER_BYTES + valueCount * Int16Array.BYTES_PER_ELEMENT;
  if (valuesEnd + normalCount > arrayBuffer.byteLength) {
    throw new Error("The emblem collision field data is incomplete.");
  }
  const values = new Int16Array(arrayBuffer, COLLISION_FIELD_HEADER_BYTES, valueCount);
  const unionNormals = new Int8Array(arrayBuffer, valuesEnd, normalCount);
  return {
    ...createSampler({ bounds, dimensions, step, values, distanceScale, unionNormals }),
    floorSafetyRadius,
    colliderRadius,
  };
}

export const collisionFieldFormat = {
  magic: COLLISION_FIELD_MAGIC,
  version: COLLISION_FIELD_VERSION,
  headerBytes: COLLISION_FIELD_HEADER_BYTES,
};

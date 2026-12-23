import { BRANCH_ART } from "./gutter-branch-art.js";

const { cell, limbCells, limbWidth } = BRANCH_ART;
// Shrink the artwork evenly, so its bark and thorns keep their proportions.
const LIMB_SCALE = 0.78;
const LIMBS = [
  new URL("./assets/gutter-branches/limb-0.webp", import.meta.url).href,
  new URL("./assets/gutter-branches/limb-1.webp", import.meta.url).href,
];

// The two acacia limbs along a gutter's edges. They repeat far apart, and each
// starts at its own height so no two look alike side by side.
export function createLimbs(side) {
  return LIMBS.map((source, edge) => {
    const limb = document.createElement("div");
    limb.className = "gutter-maze-limb";
    limb.style.backgroundImage = `url("${source}")`;
    limb.dataset.offset = String((side === "left" ? 0 : 7) + edge * 4);
    return limb;
  });
}

export function placeLimbs(limbs, width, unit) {
  const thickness = limbWidth * LIMB_SCALE * unit / cell;
  limbs.forEach((limb, edge) => Object.assign(limb.style, {
    left: `${edge * width - thickness / 2}px`,
    width: `${thickness}px`,
    backgroundSize: `100% ${limbCells * LIMB_SCALE * unit}px`,
    backgroundPositionY: `${-limb.dataset.offset * unit}px`,
  }));
}

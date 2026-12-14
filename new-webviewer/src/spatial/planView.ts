/** The one top-down mapping used by every floor plan: screen x is world x, screen y is world z. */
export interface PlanView {
  /** World point at the centre of the canvas. */
  x: number;
  z: number;
  /** World units across the shorter side. */
  span: number;
}

export function planTransform(view: PlanView, width: number, height: number) {
  const scale = Math.min(width, height) / view.span;
  return {
    scale,
    toScreen: ([x, z]: [number, number]): [number, number] => [width / 2 + (x - view.x) * scale, height / 2 + (z - view.z) * scale],
    toWorld: (sx: number, sy: number): [number, number] => [view.x + (sx - width / 2) / scale, view.z + (sy - height / 2) / scale],
  };
}

/** A view that shows all of a box. */
export function fitView(min: [number, number], max: [number, number], width: number, height: number): PlanView {
  const spanX = Math.max(max[0] - min[0], 1e-6);
  const spanZ = Math.max(max[1] - min[1], 1e-6);
  const scale = Math.min(width / spanX, height / spanZ) * 0.92;
  return { x: (min[0] + max[0]) / 2, z: (min[1] + max[1]) / 2, span: Math.min(width, height) / scale };
}

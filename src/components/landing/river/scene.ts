/**
 * Shared river geometry for the feeOS landscape.
 *
 * The same analytic curves are compiled into the GLSL renderer and used in
 * JavaScript to project the rivers onto the screen, so SVG overlays line up
 * with the rendered water exactly.
 *
 * World space: y up, z forward (toward the horizon), x right. Water at y = 0.
 */

export const Z_SPLIT = 84;

export const TRUNK = { w: 6.2, a: 3.2, f: 0.06, ph: 0.9, off: -1.4 };

/** One branch per destination, ordered left → right on screen. */
export const BRANCHES = [
  { key: "dev", s: -0.6, amp: 14.0, f: 0.034, ph: 0.4, w: 4.6 },
  { key: "treasury", s: -0.19, amp: 12.0, f: 0.042, ph: 2.1, w: 3.8 },
  { key: "liquidity", s: 0.15, amp: 15.0, f: 0.037, ph: 3.9, w: 3.8 },
  { key: "community", s: 0.5, amp: 16.0, f: 0.03, ph: 1.0, w: 4.4 },
] as const;

export const SUN = (() => {
  const v = [0.5, 0.014, 1];
  const l = Math.hypot(v[0], v[1], v[2]);
  return v.map((x) => x / l) as [number, number, number];
})();

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function trunkX(z: number) {
  return TRUNK.off + TRUNK.a * Math.sin(z * TRUNK.f + TRUNK.ph);
}

export function branchX(i: number, z: number) {
  const b = BRANCHES[i];
  const u = Math.max(z - Z_SPLIT, 0);
  return trunkX(z) + b.s * u * smooth(0, 22, u) + b.amp * (1 + u * 0.012) * Math.sin(b.f * u + b.ph) * smooth(0, 30, u);
}

/** The trunk widens toward the viewer so the foreground river feels close. */
export function trunkW(z: number) {
  return TRUNK.w * (1.9 - 0.9 * smooth(0, Z_SPLIT, z));
}

export function branchW(i: number, z: number) {
  const u = Math.max(z - Z_SPLIT, 0);
  return TRUNK.w + (BRANCHES[i].w - TRUNK.w) * smooth(0, 25, u);
}

/* ------------------------------------------------------------------ */
/* Camera                                                              */
/* ------------------------------------------------------------------ */

export interface Cam {
  x: number;
  y: number;
  z: number;
  /** radians, positive turns right */
  yaw: number;
  /** tangent of the vertical half field of view */
  tanV: number;
  /** horizon position as a fraction of viewport height from the top */
  horizon: number;
  /** +1 flows away from the viewer, -1 toward */
  flow: number;
}

export type ScenePreset = "hero" | "closeup" | "cta";

export function cameraFor(preset: ScenePreset, aspect: number): Cam {
  const portrait = aspect < 0.85;
  if (preset === "hero") {
    if (portrait) return { x: -0.6, y: 30, z: 10, yaw: 0.04, tanV: 0.78, horizon: 0.36, flow: 1 };
    const wide = aspect > 2;
    return { x: 0, y: 14.5, z: 16, yaw: 0, tanV: wide ? 0.44 : 0.5, horizon: wide ? 0.56 : 0.58, flow: 1 };
  }
  if (preset === "closeup") {
    if (portrait) return { x: 1.5, y: 3.2, z: 36, yaw: 0.22, tanV: 0.7, horizon: 0.5, flow: 1 };
    return { x: 0.5, y: 2.6, z: 34, yaw: 0.18, tanV: 0.42, horizon: 0.5, flow: 1 };
  }
  // cta — low over the trunk, the river arriving from the mountains toward the viewer
  if (portrait) return { x: -1.6, y: 4.2, z: 18, yaw: 0.06, tanV: 0.72, horizon: 0.46, flow: -1 };
  return { x: -1.4, y: 3.8, z: 16, yaw: 0.05, tanV: 0.4, horizon: 0.5, flow: -1 };
}

/** Project a world point to CSS pixels. Returns null when behind the camera. */
export function project(cam: Cam, W: number, H: number, x: number, y: number, z: number) {
  const rx = x - cam.x;
  const ry = y - cam.y;
  const rz = z - cam.z;
  const c = Math.cos(cam.yaw);
  const s = Math.sin(cam.yaw);
  const cx = rx * c - rz * s;
  const cz = rx * s + rz * c;
  if (cz < 0.3) return null;
  const aspect = W / H;
  const uvx = cx / cz / (cam.tanV * aspect);
  const uvH = 1 - 2 * cam.horizon;
  const uvy = ry / cz / cam.tanV + uvH;
  return { x: (uvx * 0.5 + 0.5) * W, y: (1 - (uvy * 0.5 + 0.5)) * H, depth: cz, scale: H / 2 / (cam.tanV * cz) };
}

export interface RibbonPoint {
  x: number;
  y: number;
  /** half width in px */
  hw: number;
}

/**
 * Sample the river path for branch i (trunk + branch) in screen space.
 * `nTrunk` points between zStart and the split, `nBranch` from the split to zEnd.
 */
export function riverPath(cam: Cam, W: number, H: number, i: number, nTrunk: number, nBranch: number, zEnd = 240): RibbonPoint[] {
  const pts: RibbonPoint[] = [];
  const zStart = cam.z + Math.max(6, cam.y * 1.4);
  for (let k = 0; k < nTrunk; k++) {
    const z = zStart + ((Z_SPLIT - zStart) * k) / nTrunk;
    const p = project(cam, W, H, trunkX(z), 0, z);
    if (p) pts.push({ x: p.x, y: p.y, hw: trunkW(z) * p.scale });
  }
  for (let k = 0; k < nBranch; k++) {
    const u = k / (nBranch - 1);
    // denser sampling near the split where curvature is visible
    const z = Z_SPLIT + (zEnd - Z_SPLIT) * Math.pow(u, 1.6);
    const p = project(cam, W, H, branchX(i, z), 0, z);
    if (p) pts.push({ x: p.x, y: p.y, hw: branchW(i, z) * p.scale });
  }
  return pts;
}

/* ------------------------------------------------------------------ */
/* GLSL constants                                                      */
/* ------------------------------------------------------------------ */

const f = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

export const GLSL_RIVER = `
const float ZS = ${f(Z_SPLIT)};
const float T_W = ${f(TRUNK.w)};
const float T_A = ${f(TRUNK.a)};
const float T_F = ${f(TRUNK.f)};
const float T_PH = ${f(TRUNK.ph)};
const float T_OFF = ${f(TRUNK.off)};
const vec3 SUN = normalize(vec3(${SUN.map(f).join(", ")}));
${BRANCHES.map((b, i) => `const vec4 B${i} = vec4(${f(b.s)}, ${f(b.amp)}, ${f(b.f)}, ${f(b.ph)}); const float BW${i} = ${f(b.w)};`).join("\n")}
`;

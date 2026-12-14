import { CodeXml, Droplets, Landmark, UsersRound, type LucideIcon } from "lucide-react";

export interface Dest {
  key: string;
  label: string;
  sub: string;
  icon: LucideIcon;
  color: string;
}

export const DESTS: Dest[] = [
  { key: "dev", label: "Development", sub: "Development wallet", icon: CodeXml, color: "#FF571A" },
  { key: "treasury", label: "Treasury", sub: "Squads multisig", icon: Landmark, color: "#FF782D" },
  { key: "liquidity", label: "Liquidity", sub: "Meteora pool", icon: Droplets, color: "#FFAB52" },
  { key: "community", label: "Community", sub: "Community vault", icon: UsersRound, color: "#8F271B" },
];

export const PRESETS = [
  { id: "balanced", name: "Balanced", alloc: [40, 25, 20, 15] },
  { id: "builder", name: "Builder-first", alloc: [55, 20, 15, 10] },
  { id: "liquidity", name: "Deep liquidity", alloc: [25, 15, 45, 15] },
  { id: "community", name: "Community-led", alloc: [25, 20, 15, 40] },
] as const;

export type PresetId = (typeof PRESETS)[number]["id"];

export interface Pt {
  x: number;
  y: number;
}
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FlowLayout {
  orientation: "horizontal" | "vertical";
  W: number;
  H: number;
  source: Box;
  vault: Box;
  dests: Box[];
  /** centreline per destination: source → vault → destination */
  paths: Pt[][];
  /** index where each path reaches the vault */
  split: number;
  /** the diagram's frame, used to place the controls */
  frame: { left: number; right: number; bottom: number };
}

export const N_TRUNK = 18;
export const N_BRANCH = 46;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function bezier(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

export const NODE = { sourceW: 214, sourceH: 116, vaultW: 222, vaultH: 132, destW: 272, destH: 84 };

/** Horizontal diagram inside a rect (desktop). */
export function horizontalLayout(W: number, H: number, area: { left: number; right: number; top: number; bottom: number }): FlowLayout {
  const { left, right, top, bottom } = area;
  const midY = (top + bottom) / 2;
  const source: Box = { x: left, y: midY - NODE.sourceH / 2, w: NODE.sourceW, h: NODE.sourceH };
  const vaultX = left + (right - left) * 0.36 - NODE.vaultW / 2;
  const vault: Box = { x: Math.max(vaultX, left + NODE.sourceW + 70), y: midY - NODE.vaultH / 2, w: NODE.vaultW, h: NODE.vaultH };
  const gap = Math.max(10, Math.min(28, (bottom - top - NODE.destH * 4) / 3));
  const total = NODE.destH * 4 + gap * 3;
  const y0 = midY - total / 2;
  const dests: Box[] = [0, 1, 2, 3].map((i) => ({ x: right - NODE.destW, y: y0 + i * (NODE.destH + gap), w: NODE.destW, h: NODE.destH }));

  const a: Pt = { x: source.x + source.w, y: midY };
  const b: Pt = { x: vault.x, y: midY };
  const c: Pt = { x: vault.x + vault.w, y: midY };
  const paths = dests.map((d) => {
    const pts: Pt[] = [];
    for (let k = 0; k < N_TRUNK; k++) pts.push({ x: lerp(a.x, b.x, k / N_TRUNK), y: midY });
    const e: Pt = { x: d.x, y: d.y + d.h / 2 };
    const dx = (e.x - c.x) * 0.5;
    for (let k = 0; k < N_BRANCH; k++) {
      const t = k / (N_BRANCH - 1);
      // straight through the vault, then out
      if (k === 0) pts.push({ ...c, x: c.x });
      else pts.push(bezier(c, { x: c.x + dx, y: c.y }, { x: e.x - dx, y: e.y }, e, t));
    }
    // first branch point sits on the vault's left edge so the line passes underneath the card
    pts[N_TRUNK] = { x: b.x + 1, y: midY };
    return pts;
  });
  return { orientation: "horizontal", W, H, source, vault, dests, paths, split: N_TRUNK, frame: { left, right, bottom: Math.max(bottom, y0 + total) } };
}

/** Vertical diagram (mobile): source on top, vault, then a 2×2 grid of destinations. */
export function verticalLayout(W: number): FlowLayout {
  const pad = 0;
  const colW = (W - pad * 2 - 12) / 2;
  const source: Box = { x: pad, y: 0, w: W - pad * 2, h: 96 };
  const vault: Box = { x: W / 2 - 110, y: 150, w: 220, h: 118 };
  const destTop = vault.y + vault.h + 74;
  const dh = 118;
  const dests: Box[] = [0, 1, 2, 3].map((i) => ({ x: pad + (i % 2) * (colW + 12), y: destTop + Math.floor(i / 2) * (dh + 12), w: colW, h: dh }));
  const H = destTop + dh * 2 + 12;
  const a: Pt = { x: W / 2, y: source.y + source.h };
  const b: Pt = { x: W / 2, y: vault.y };
  const c: Pt = { x: W / 2, y: vault.y + vault.h };
  const paths = dests.map((d, i) => {
    const pts: Pt[] = [];
    for (let k = 0; k < N_TRUNK; k++) pts.push({ x: W / 2, y: lerp(a.y, b.y, k / N_TRUNK) });
    // the second row routes between the first-row cards
    const e: Pt = i < 2 ? { x: d.x + d.w / 2, y: d.y } : { x: i === 2 ? d.x + 18 : d.x + d.w - 18, y: d.y };
    const via = i < 2 ? null : { x: W / 2 + (i === 2 ? -6 : 6), y: d.y - 8 };
    for (let k = 0; k < N_BRANCH; k++) {
      const t = k / (N_BRANCH - 1);
      if (!via) pts.push(bezier(c, { x: c.x, y: c.y + 40 }, { x: e.x, y: e.y - 40 }, e, t));
      else pts.push(bezier(c, { x: c.x, y: c.y + 60 }, { x: via.x, y: via.y - 40 }, { x: e.x, y: e.y }, t));
    }
    pts[N_TRUNK] = { x: W / 2, y: b.y + 1 };
    return pts;
  });
  return { orientation: "vertical", W, H, source, vault, dests, paths, split: N_TRUNK, frame: { left: 0, right: W, bottom: H } };
}

/* ------------------------------------------------------------------ */
/* polyline helpers                                                    */
/* ------------------------------------------------------------------ */

export function cumulative(pts: Pt[]) {
  const out = [0];
  for (let i = 1; i < pts.length; i++) out.push(out[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  return out;
}

export function pointAt(pts: Pt[], cum: number[], d: number): Pt {
  const total = cum[cum.length - 1];
  const t = Math.max(0, Math.min(total, d));
  let i = 1;
  while (i < cum.length - 1 && cum[i] < t) i++;
  const seg = cum[i] - cum[i - 1] || 1;
  const f = (t - cum[i - 1]) / seg;
  return { x: lerp(pts[i - 1].x, pts[i].x, f), y: lerp(pts[i - 1].y, pts[i].y, f) };
}

export function smoothPath(pts: Pt[]) {
  if (!pts.length) return "";
  let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) d += `L${pts[i].x.toFixed(1)},${pts[i].y.toFixed(1)}`;
  return d;
}

/** Closed ribbon polygon around a centreline with per-point half widths. */
export function ribbon(pts: Pt[], hw: number[]) {
  const n = pts.length;
  if (n < 2) return "";
  const L: Pt[] = [];
  const R: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[Math.min(n - 1, i + 1)];
    let dx = p1.x - p0.x;
    let dy = p1.y - p0.y;
    const l = Math.hypot(dx, dy) || 1;
    dx /= l;
    dy /= l;
    // left of the direction of travel
    L.push({ x: pts[i].x + dy * hw[i], y: pts[i].y - dx * hw[i] });
    R.push({ x: pts[i].x - dy * hw[i], y: pts[i].y + dx * hw[i] });
  }
  let d = `M${L[0].x.toFixed(1)},${L[0].y.toFixed(1)}`;
  for (let i = 1; i < n; i++) d += `L${L[i].x.toFixed(1)},${L[i].y.toFixed(1)}`;
  for (let i = n - 1; i >= 0; i--) d += `L${R[i].x.toFixed(1)},${R[i].y.toFixed(1)}`;
  return d + "Z";
}

export const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const range = (p: number, a: number, b: number) => clamp01((p - a) / (b - a));
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

import { clsx, type ClassValue } from "clsx";

export const cn = (...v: ClassValue[]) => clsx(v);

export const SOL_PRICE = 150;
export const USDC_PER_SOL = 150;

export function fmt(n: number, d = 2, opts: { sign?: boolean; compact?: boolean } = {}) {
  const abs = Math.abs(n);
  let s: string;
  if (opts.compact && abs >= 10000) {
    s = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(abs);
  } else {
    s = new Intl.NumberFormat("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }).format(abs);
  }
  const sign = n < 0 ? "-" : opts.sign && n > 0 ? "+" : "";
  return sign + s;
}

export function usd(n: number, d = 2) {
  const sign = n < 0 ? "-" : "";
  return sign + "$" + new Intl.NumberFormat("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }).format(Math.abs(n));
}

export function toUsd(amount: number, token: string) {
  if (token === "USDC") return amount;
  if (token === "FEE") return amount * 0.0042;
  return amount * SOL_PRICE;
}

export function short(addr: string, a = 4, b = 4) {
  if (!addr) return "";
  if (addr.length <= a + b + 1) return addr;
  return `${addr.slice(0, a)}…${addr.slice(-b)}`;
}

export function timeAgo(t: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  const mo = Math.round(d / 30);
  return `${mo}mo ago`;
}

export function dateFmt(t: number, withTime = false) {
  const d = new Date(t);
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

export function pct(n: number, d = 0) {
  return `${fmt(n, d)}%`;
}

export const DAY = 86_400_000;
export const HOUR = 3_600_000;

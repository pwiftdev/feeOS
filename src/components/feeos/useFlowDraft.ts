"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "@/components/session/Session";
import { errorMessage, type CoinInfo, type Leg, type LegType } from "@/lib/api";
import { toast } from "@/store/useToast";
import { LEG_META } from "./legs";

export interface DraftLeg {
  id: string;
  type: LegType;
  label: string;
  address: string;
  percent: string;
}

let seq = 1;
export const newLeg = (type: LegType, percent: string, label = "", address = ""): DraftLeg => ({
  id: `leg-${Date.now().toString(36)}-${seq++}`,
  type,
  label: label || (type === "usdc" ? "Treasury" : type === "wallet" ? "Team" : ""),
  address,
  percent,
});

export const PRESETS: { id: string; name: string; note: string; legs: () => DraftLeg[] }[] = [
  {
    id: "fee",
    name: "$FEE strategy",
    note: "20% buyback & burn · 20% USDC treasury · 60% liquidity",
    legs: () => [newLeg("buyback_burn", "20"), newLeg("usdc", "20", "Treasury"), newLeg("liquidity", "60")],
  },
  { id: "burn", name: "Buyback & burn", note: "50% buys back and burns, 50% stays with you", legs: () => [newLeg("buyback_burn", "50")] },
  {
    id: "team",
    name: "Team & treasury",
    note: "30% to a team wallet, 20% to a USDC treasury",
    legs: () => [newLeg("wallet", "30", "Team"), newLeg("usdc", "20", "Treasury")],
  },
  {
    id: "growth",
    name: "Deep liquidity",
    note: "40% liquidity, 20% buyback & burn",
    legs: () => [newLeg("liquidity", "40"), newLeg("buyback_burn", "20")],
  },
];

export const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// Accepts a bare mint or a link that contains one (pump.fun, DexScreener, Solscan, Birdeye…).
// Prefers an address ending in "pump", the Pump.fun vanity suffix.
export function extractMint(input: string) {
  const text = input.trim();
  if (ADDRESS.test(text)) return text;
  const found = text.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/g) ?? [];
  return found.find((a) => a.endsWith("pump")) ?? found[0] ?? text;
}
export const SINGLE: LegType[] = ["buyback_burn", "liquidity", "holder_rewards"];

export const BLOCKERS: Record<string, string> = {
  not_creator: "Your connected wallet did not create this coin. Connect the creator wallet to route its fees.",
  fee_sharing_coin:
    "This coin uses Pump.fun fee sharing, so Pump already splits its fees between shareholders. feeOS routes coins whose creator wallet receives fees directly.",
  non_sol_quote: "This coin trades against a token other than SOL. feeOS routes SOL creator fees for now.",
};

export function toBps(percent: string) {
  const value = Number(percent);
  return Number.isFinite(value) ? Math.round(value * 100) : NaN;
}

export function toLeg(d: DraftLeg): Leg {
  return d.type === "wallet" || d.type === "usdc"
    ? { type: d.type, label: d.label.trim(), address: d.address.trim(), bps: toBps(d.percent) }
    : { type: d.type, bps: toBps(d.percent) };
}

function fromLegs(legs: Leg[]): DraftLeg[] {
  return legs.map((l) => newLeg(l.type, String(l.bps / 100), "label" in l ? l.label : "", "address" in l ? l.address : ""));
}

export interface Issue {
  legId?: string;
  target?: "coin";
  message: string;
}

export function useFlowDraft() {
  const { session, flow, api, refreshFlow, flowLoading } = useSession();
  const [mint, setMint] = useState("");
  const [coin, setCoin] = useState<CoinInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [coinError, setCoinError] = useState("");
  const [hist, setHist] = useState<{ legs: DraftLeg[]; past: DraftLeg[][]; future: DraftLeg[][] }>({ legs: [], past: [], future: [] });
  const legs = hist.legs;
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const loaded = useRef(false);

  const check = useCallback(
    async (target: string) => {
      if (!api) return;
      setCoinError("");
      setCoin(null);
      const value = extractMint(target);
      if (value !== target) setMint(value);
      if (!ADDRESS.test(value)) {
        setCoinError("Paste the coin's mint address from Pump.fun.");
        return;
      }
      setChecking(true);
      try {
        setCoin(await api.coin(value));
      } catch (e) {
        setCoinError(errorMessage(e));
      } finally {
        setChecking(false);
      }
    },
    [api],
  );

  // Unsaved edits survive a refresh: they are kept in this browser until saved.
  const draftKey = session ? `feeos:draft:${session.wallet}` : null;
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    if (loaded.current || flowLoading || !session) return;
    loaded.current = true;
    let stored: { mint: string; legs: DraftLeg[]; base: number | null } | null = null;
    try {
      stored = JSON.parse(localStorage.getItem(`feeos:draft:${session.wallet}`) || "null");
    } catch {}
    const usable = stored && Array.isArray(stored.legs) && stored.base === (flow?.version ?? null);
    if (usable && stored) {
      setMint(stored.mint);
      setHist({ legs: stored.legs, past: [], future: [] });
      if (ADDRESS.test(stored.mint)) void check(stored.mint);
      if (flow) toast.success("Unsaved changes restored", "Save them or undo to return to the live version.");
    } else if (flow) {
      setMint(flow.mint);
      setHist({ legs: fromLegs(flow.legs), past: [], future: [] });
      void check(flow.mint);
    } else {
      setHist({ legs: PRESETS[0].legs(), past: [], future: [] });
      // Arriving from the Overview with a coin already pasted.
      const incoming = extractMint(new URLSearchParams(window.location.search).get("mint") ?? "");
      if (ADDRESS.test(incoming)) {
        setMint(incoming);
        void check(incoming);
      }
    }
    setRestored(true);
  }, [flow, flowLoading, session, check]);


  // Every edit goes through here so undo/redo can track it.
  const setLegs = useCallback((next: DraftLeg[] | ((prev: DraftLeg[]) => DraftLeg[])) => {
    setHist((h) => {
      const value = typeof next === "function" ? next(h.legs) : next;
      if (value === h.legs) return h;
      return { legs: value, past: [...h.past.slice(-49), h.legs], future: [] };
    });
  }, []);
  const undo = useCallback(
    () =>
      setHist((h) =>
        h.past.length ? { legs: h.past[h.past.length - 1], past: h.past.slice(0, -1), future: [h.legs, ...h.future] } : h,
      ),
    [],
  );
  const redo = useCallback(
    () => setHist((h) => (h.future.length ? { legs: h.future[0], past: [...h.past, h.legs], future: h.future.slice(1) } : h)),
    [],
  );

  const update = useCallback(
    (id: string, patch: Partial<DraftLeg>) => setLegs((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l))),
    [setLegs],
  );
  const remove = useCallback((id: string) => setLegs((ls) => ls.filter((l) => l.id !== id)), [setLegs]);
  const add = useCallback(
    (type: LegType): DraftLeg | null => {
      const ls = hist.legs;
      if (ls.length >= 8 || (SINGLE.includes(type) && ls.some((l) => l.type === type))) return null;
      const used = ls.reduce((sum, l) => sum + (Number(l.percent) || 0), 0);
      const room = Math.max(0, Math.min(10, 100 - used));
      const created = newLeg(type, String(room || 1));
      setLegs([...ls, created]);
      return created;
    },
    [hist.legs, setLegs],
  );
  const duplicate = useCallback(
    (id: string) =>
      setLegs((ls) => {
        const src = ls.find((l) => l.id === id);
        if (!src || ls.length >= 8 || SINGLE.includes(src.type)) return ls;
        return [...ls, { ...newLeg(src.type, src.percent, src.label, ""), label: `${src.label} 2`.slice(0, 40) }];
      }),
    [setLegs],
  );

  const parsed = useMemo(() => legs.map(toLeg), [legs]);
  const total = parsed.reduce((s, l) => s + (Number.isFinite(l.bps) ? l.bps : 0), 0);

  const issues = useMemo(() => {
    const out: Issue[] = [];
    if (!coin) out.push({ target: "coin", message: "Choose the Pump.fun coin your wallet created." });
    else if (coin.blocker) out.push({ target: "coin", message: BLOCKERS[coin.blocker] });
    if (!legs.length) out.push({ message: "Add at least one destination from the library." });
    legs.forEach((l, i) => {
      const name = l.label.trim() || LEG_META[l.type].name;
      const bps = parsed[i].bps;
      if (!Number.isFinite(bps) || bps < 1) out.push({ legId: l.id, message: `${name}: set a share of at least 0.01%.` });
      if (l.type === "wallet" || l.type === "usdc") {
        if (!l.label.trim()) out.push({ legId: l.id, message: `${LEG_META[l.type].name}: add a name.` });
        if (!ADDRESS.test(l.address.trim())) out.push({ legId: l.id, message: `${name}: enter a valid Solana wallet address.` });
        else if (l.address.trim() === session?.wallet)
          out.push({ legId: l.id, message: `${name}: your own wallet already keeps the unassigned share.` });
        else if (legs.some((o, j) => j < i && o.type === l.type && o.address.trim() === l.address.trim()))
          out.push({ legId: l.id, message: `${name}: this wallet is already a destination of the same kind.` });
      }
    });
    if (total > 10_000) out.push({ message: `Shares add up to ${(total / 100).toFixed(2)}%. Bring them to 100% or less.` });
    return out;
  }, [coin, legs, parsed, total, session?.wallet]);

  const dirty = useMemo(() => {
    if (!flow) return true;
    const canon = (ls: Leg[]) =>
      JSON.stringify(ls.map((l) => [l.type, l.bps, "label" in l ? l.label : "", "address" in l ? l.address : ""]));
    return flow.mint !== mint.trim() || canon(flow.legs) !== canon(parsed);
  }, [flow, mint, parsed]);

  useEffect(() => {
    if (!restored || !draftKey) return;
    try {
      // A brand-new flow counts as unsaved as soon as a coin is entered.
      if (dirty && (flow || mint.trim())) localStorage.setItem(draftKey, JSON.stringify({ mint, legs: hist.legs, base: flow?.version ?? null }));
      else localStorage.removeItem(draftKey);
    } catch {}
  }, [restored, draftKey, dirty, mint, hist.legs, flow]);

  const canSave = !!coin && !coin.blocker && coin.coin.mint === mint.trim() && !issues.length && !saving;

  const save = useCallback(async () => {
    if (!api || !coin) return false;
    setSaving(true);
    setSaveError("");
    try {
      await api.saveFlow(coin.coin.mint, parsed);
      await refreshFlow();
      toast.success("Flow saved", "Your next run uses this split.");
      return true;
    } catch (e) {
      setSaveError(errorMessage(e));
      toast.error("Could not save", errorMessage(e));
      return false;
    } finally {
      setSaving(false);
    }
  }, [api, coin, parsed, refreshFlow]);

  return {
    mint,
    setMint,
    coin,
    checking,
    coinError,
    check,
    legs,
    setLegs,
    parsed,
    update,
    remove,
    add,
    duplicate,
    total,
    issues,
    dirty,
    canSave,
    save,
    saving,
    saveError,
    undo,
    redo,
    canUndo: hist.past.length > 0,
    canRedo: hist.future.length > 0,
    graduated: coin?.coin.graduated ?? false,
    claimable: coin && !coin.blocker ? coin.claimableLamports : null,
  };
}

export type FlowDraft = ReturnType<typeof useFlowDraft>;

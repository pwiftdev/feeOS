"use client";

import "@xyflow/react/dist/style.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  type FitViewOptions,
  type OnNodesChange,
} from "@xyflow/react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  CircleCheck,
  ExternalLink,
  Lock,
  LayoutGrid,
  Map as MapIcon,
  Maximize,
  Play,
  Redo2,
  Rocket,
  Save,
  Square,
  TriangleExclamationPoint,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import Link from "next/link";
import { useSession } from "@/components/session/Session";
import { RunDialog } from "@/components/feeos/RunDialog";
import { LEG_META, previewSplit } from "@/components/feeos/legs";
import { PRESETS, SINGLE, useFlowDraft, type FlowDraft } from "@/components/feeos/useFlowDraft";
import { pumpCoin, sol, type Automation, type LegType, type Run } from "@/lib/api";
import { cn, short } from "@/lib/format";
import { Badge, Button, Input, Modal, Popover, Tooltip } from "../ui";
import { nodeTypes } from "./nodes";
import { edgeTypes } from "./edges";
import { Library } from "./Library";
import { CoinPanel, KeepPanel, LegPanel, NextStepCtx, SplitPanel, type NextStep } from "./Panel";
import { LEG_COLORS, StudioCtx, type PreviewRow, type SEdge, type SNode, type SimView, type StudioUI } from "./context";

const COL = { source: 0, split: 340, leg: 700 };
const ROW = 132;
const LAYOUT_KEY = "feeos:studio-layout";

type Pos = Record<string, { x: number; y: number }>;

function autoPositions(legIds: string[]): Pos {
  const ids = [...legIds.map((id) => `leg:${id}`), "keep"];
  const height = (ids.length - 1) * ROW;
  const pos: Pos = { source: { x: COL.source, y: height / 2 - 40 }, split: { x: COL.split, y: height / 2 - 60 } };
  ids.forEach((id, i) => (pos[id] = { x: COL.leg, y: i * ROW }));
  return pos;
}

function ZoomControls({ left, onLayout, minimap, setMinimap, fit }: { left: number; onLayout: () => void; minimap: boolean; setMinimap: (v: boolean) => void; fit: () => void }) {
  const { zoomIn, zoomOut } = useReactFlow();
  const { zoom } = useViewport();
  const b = "press size-8 flex items-center justify-center rounded-[9px] text-muted hover:text-fg hover:bg-hover";
  return (
    <div className="absolute bottom-4 z-10 glass rounded-[13px] shadow-md p-1 flex items-center gap-0.5 transition-[left] duration-300" style={{ left }}>
      <Tooltip content="Zoom out"><button className={b} onClick={() => zoomOut({ duration: 200 })} aria-label="Zoom out"><ZoomOut className="size-4" /></button></Tooltip>
      <span className="mono text-[11.5px] text-muted w-11 text-center tnum">{Math.round(zoom * 100)}%</span>
      <Tooltip content="Zoom in"><button className={b} onClick={() => zoomIn({ duration: 200 })} aria-label="Zoom in"><ZoomIn className="size-4" /></button></Tooltip>
      <div className="w-px h-5 bg-line mx-0.5" />
      <Tooltip content="Fit to screen"><button className={b} onClick={fit} aria-label="Fit to screen"><Maximize className="size-4" /></button></Tooltip>
      <Tooltip content="Auto-layout"><button className={b} onClick={onLayout} aria-label="Auto-layout"><LayoutGrid className="size-4" /></button></Tooltip>
      <Tooltip content={minimap ? "Hide minimap" : "Show minimap"}>
        <button className={cn(b, minimap && "text-orange bg-orange-soft")} onClick={() => setMinimap(!minimap)} aria-label="Toggle minimap"><MapIcon className="size-4" /></button>
      </Tooltip>
    </div>
  );
}

export function FlowStudio() {
  return (
    <ReactFlowProvider>
      <Studio />
    </ReactFlowProvider>
  );
}

function Studio() {
  const draft = useFlowDraft();
  const { session, flow, api } = useSession();
  const rf = useReactFlow<SNode, SEdge>();
  const [libOpen, setLibOpen] = useState(true);
  const [minimap, setMinimap] = useState(false);
  const [panel, setPanel] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [positions, setPositions] = useState<Pos>({});
  const [sim, setSim] = useState<SimView | null>(null);
  const [simOpen, setSimOpen] = useState(false);
  const [simAmount, setSimAmount] = useState("");
  const [runOpen, setRunOpen] = useState(false);
  const [resume, setResume] = useState<Run | null>(null);
  const timers = useRef<number[]>([]);
  const fitted = useRef(false);
  // Launch path: simulate, one real run, then permanent deployment.
  const [simulated, setSimulated] = useState(false);
  const [trial, setTrial] = useState<Run | null>(null);
  const [deployment, setDeployment] = useState<Automation | null>(null);
  const [pathTick, setPathTick] = useState(0);
  useEffect(() => {
    if (!api || !flow) return;
    const ctrl = new AbortController();
    api.runs(ctrl.signal).then(({ runs }) => {
      setTrial(runs.find((r) => r.mint === flow.mint && r.flowVersion === flow.version && r.status === "completed") ?? null);
    }, () => {});
    api.automation(flow.mint, ctrl.signal).then(({ deployment }) => setDeployment(deployment), () => setDeployment(null));
    return () => ctrl.abort();
  }, [api, flow?.mint, flow?.version, pathTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Remember where the creator placed nodes, per browser.
  useEffect(() => {
    try {
      setPositions(JSON.parse(localStorage.getItem(LAYOUT_KEY) || "{}"));
    } catch {}
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(positions));
    } catch {}
  }, [positions]);

  const legIds = draft.legs.map((l) => l.id);
  const auto = useMemo(() => autoPositions(legIds), [legIds.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const colorOf = useCallback((id: string) => LEG_COLORS[Math.max(0, legIds.indexOf(id)) % LEG_COLORS.length], [legIds]);

  const claimable = draft.claimable ? BigInt(draft.claimable) : null;
  const claim = sim ? sim.lamports : claimable;
  const split = useMemo(
    () => previewSplit(claim ?? 0n, draft.parsed.map((l) => ({ ...l, bps: Number.isFinite(l.bps) ? l.bps : 0 })), draft.graduated),
    [claim, draft.parsed, draft.graduated],
  );
  // Rounding dust (well under a cent) isn't worth showing as a destination.
  const keepShown = split.keepBps === 0 && split.keep < 100_000n ? 0n : split.keep;
  const preview = useMemo(() => {
    const out: Record<string, PreviewRow> = {};
    split.rows.forEach((r, i) => {
      const leg = draft.legs[i];
      if (!leg) return;
      const graduation = leg.type === "liquidity" && !draft.graduated;
      out[leg.id] = { lamports: r.lamports, skipped: r.skipped, reason: graduation ? "graduation" : r.skipped ? "minimum" : undefined };
    });
    return out;
  }, [split, draft.legs, draft.graduated]);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const nodes: SNode[] = useMemo(() => {
    const ids = ["source", "split", ...legIds.map((id) => `leg:${id}`), "keep"];
    return ids.map((id) => ({
      id,
      type: id.startsWith("leg:") ? "leg" : id,
      position: positions[id] ?? auto[id] ?? { x: 0, y: 0 },
      data: { kind: id.startsWith("leg:") ? "leg" : (id as "source" | "split" | "keep"), legId: id.startsWith("leg:") ? id.slice(4) : undefined },
      selected: selected.has(id),
      connectable: false,
      deletable: false,
    }));
  }, [legIds.join("|"), positions, auto, selected]); // eslint-disable-line react-hooks/exhaustive-deps

  const edges: SEdge[] = useMemo(
    () => [
      { id: "e-source", source: "source", target: "split", type: "studio", data: { label: claimable !== null ? sol(claimable, 3) : "creator fees" } },
      ...draft.legs.map((l) => ({ id: `e-${l.id}`, source: "split", sourceHandle: l.id, target: `leg:${l.id}`, type: "studio", data: { label: `${Number(l.percent) || 0}%` } })),
      { id: "e-keep", source: "split", sourceHandle: "keep", target: "keep", type: "studio", data: { label: `${(split.keepBps / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%` } },
    ],
    [draft.legs, claimable, split.keepBps],
  );

  const onNodesChange: OnNodesChange<SNode> = useCallback((changeset) => {
    const changes = [...changeset];
    const moved = changes.filter((c) => c.type === "position" && c.position);
    if (moved.length)
      setPositions((p) => {
        const next = { ...p };
        for (const c of moved) if (c.type === "position" && c.position) next[c.id] = { x: Math.round(c.position.x), y: Math.round(c.position.y) };
        return next;
      });
    const sel = changes.filter((c) => c.type === "select");
    if (sel.length)
      setSelected((s) => {
        const next = new Set(s);
        for (const c of sel) if (c.type === "select") (c.selected ? next.add(c.id) : next.delete(c.id));
        return next;
      });
  }, []);

  const select = useCallback((id: string | null) => {
    setPanel(id);
    setSelected(id ? new Set([id]) : new Set());
  }, []);
  // First visit: open the coin panel so the very first action is obvious.
  const greeted = useRef(false);
  useEffect(() => {
    if (greeted.current || flow || draft.coin || draft.mint) return;
    greeted.current = true;
    window.setTimeout(() => select("source"), 450);
  }, [flow, draft.coin, draft.mint, select]);
  // The first time the panel opens, show the whole flow beside it when it fits, so the
  // destinations stay visible while the creator edits the coin. Later selections glide instead.
  const framed = useRef(false);
  useEffect(() => {
    if (!panel || framed.current) return;
    framed.current = true;
    const pane = document.querySelector(".react-flow")?.getBoundingClientRect();
    if (!pane || pane.width - (libOpen ? 290 : 72) - 400 < 560) return;
    const t = window.setTimeout(() => {
      void rf.fitView({ padding: { top: "48px", bottom: "84px", left: libOpen ? "290px" : "72px", right: "400px" }, maxZoom: 1, duration: 450 });
    }, 80);
    return () => clearTimeout(t);
  }, [panel, libOpen, rf]);

  const FIT = useMemo<FitViewOptions<SNode>>(
    () => ({ padding: { top: "48px", bottom: "84px", left: libOpen ? "290px" : "72px", right: panel ? "400px" : "48px" }, maxZoom: 1, duration: 400 }),
    [libOpen, panel],
  );
  const fit = useCallback(() => void rf.fitView(FIT), [rf, FIT]);
  // Keep the selected node in view: if an opening panel (or the library) would cover it, glide it clear.
  useEffect(() => {
    if (!panel) return;
    const t = window.setTimeout(() => {
      const node = rf.getNode(panel);
      const pane = document.querySelector(".react-flow")?.getBoundingClientRect();
      if (!node || !pane) return;
      const w = node.measured?.width ?? 250;
      const h = node.measured?.height ?? 100;
      const tl = rf.flowToScreenPosition(node.position);
      const br = rf.flowToScreenPosition({ x: node.position.x + w, y: node.position.y + h });
      const left = pane.left + (libOpen ? 280 : 70);
      const right = pane.right - 392;
      if (tl.x >= left && br.x <= right && tl.y >= pane.top && br.y <= pane.bottom) return;
      const { zoom } = rf.getViewport();
      const cx = (left + right) / 2 - pane.left;
      const cy = pane.height / 2;
      rf.setViewport(
        { x: cx - (node.position.x + w / 2) * zoom, y: cy - (node.position.y + h / 2) * zoom, zoom },
        { duration: 450 },
      );
    }, 60);
    return () => clearTimeout(t);
  }, [panel, libOpen, rf]);
  useEffect(() => {
    if (fitted.current || !draft.legs.length) return;
    fitted.current = true;
    const t = window.setTimeout(() => void rf.fitView({ ...FIT, duration: 0 }), 50);
    return () => clearTimeout(t);
  }, [draft.legs.length, rf, FIT]);

  const autoLayout = () => {
    setPositions({});
    window.setTimeout(fit, 30);
  };

  const addLeg = useCallback(
    (type: LegType, at?: { x: number; y: number }) => {
      const created = draft.add(type);
      if (!created) return;
      if (at) setPositions((p) => ({ ...p, [`leg:${created.id}`]: at }));
      select(`leg:${created.id}`);
    },
    [draft, select],
  );

  const whyDisabled = (t: LegType) => {
    if (draft.legs.length >= 8) return "Up to 8 destinations";
    if (SINGLE.includes(t) && draft.legs.some((l) => l.type === t)) return "Already in your flow";
    return null;
  };

  // ---- simulation (uses the same integer split as a real run)
  const stopSim = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setSim(null);
  }, []);
  const runSim = (lamports: bigint) => {
    stopSim();
    select(null);
    setSimOpen(false);
    setSim({ running: true, stage: 0, lamports });
    const steps: [number, number][] = [[1, 700], [2, 1700], [3, 3300]];
    timers.current = steps.map(([stage, t]) => window.setTimeout(() => {
      setSim((s) => (s ? { ...s, stage, running: stage < 3 } : s));
      if (stage === 3) setSimulated(true);
    }, t));
  };
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  // ---- keyboard
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) draft.redo();
        else draft.undo();
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (draft.canSave && draft.dirty) void draft.save();
      } else if ((e.key === "Delete" || e.key === "Backspace") && panel?.startsWith("leg:") && !sim) {
        draft.remove(panel.slice(4));
        select(null);
      } else if (e.key === "Escape") {
        if (sim) stopSim();
        else select(null);
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [draft, panel, sim, stopSim, select]);

  const hoverIds = useMemo(() => {
    if (!hoverId || sim) return null;
    if (hoverId === "source" || hoverId === "split") return null;
    return new Set(["source", "split", hoverId]);
  }, [hoverId, sim]);

  const issueIds = useMemo(() => new Set(draft.issues.flatMap((i) => (i.legId ? [i.legId] : []))), [draft.issues]);

  const ui: StudioUI = {
    coin: draft.coin,
    wallet: session?.wallet ?? null,
    legs: draft.legs,
    legColor: colorOf,
    preview,
    keep: { bps: split.keepBps, lamports: keepShown },
    claim,
    issueIds,
    coinIssue: draft.issues.some((i) => i.target === "coin"),
    hoverIds,
    sim,
    savedVersion: flow?.version ?? null,
    totalBps: draft.total,
    remove: (id) => {
      draft.remove(id);
      if (panel === `leg:${id}`) select(null);
    },
    duplicate: draft.duplicate,
    canDuplicate: (t) => !SINGLE.includes(t) && draft.legs.length < 8,
    select,
  };

  const errors = draft.issues;
  const saved = !!flow && !draft.dirty;
  const enough = claimable !== null && claimable >= 2_000_000n;
  const locked = !!deployment && deployment.state !== "setup";
  const steps = [
    { label: "Design", done: saved, hint: saved ? `Saved as v${flow!.version}` : "Save your flow" },
    { label: "Simulate", done: simulated || !!trial, hint: "Preview the split without signing" },
    { label: "Live run", done: !!trial, hint: trial ? "A real run of this version completed" : "Run it once with your wallet" },
    { label: "Deploy", done: locked, hint: locked ? "Runs automatically, locked for good" : "Hand every step to the feeOS worker" },
  ];
  const deployReady = saved && !!trial && !locked;
  const runBlock = locked ? "This flow is deployed and runs automatically" : !flow ? "Save your flow first" : draft.dirty ? "Save your changes first" : !enough ? "Runs need at least 0.002 SOL claimable" : null;
  // The single most useful next step, offered inside panels so creators never have to hunt for it.
  const fixable = errors.find((e) => e.target !== "coin" && (e.legId ? `leg:${e.legId}` : "split") !== panel);
  const nextAction: NextStep = !draft.coin || draft.coin.blocker
    ? null
    : fixable
      ? { label: fixable.legId ? `Next: ${fixable.message.split(":")[0]}` : "Next: fix the split", run: () => select(fixable.legId ? `leg:${fixable.legId}` : "split") }
      : errors.length
        ? null
        : draft.dirty || !flow
        ? { label: "Next: save your flow", run: () => void draft.save() }
        : !simulated && !trial
          ? { label: "Next: simulate a run", run: () => { select(null); setSimAmount(claimable && claimable > 0n ? (Number(claimable) / 1e9).toString() : "1"); setSimOpen(true); } }
          : !trial && !runBlock
            ? { label: "Next: run it once for real", run: () => { select(null); setResume(null); setRunOpen(true); } }
            : null;

  const toolbar = (
    <div className="h-[56px] shrink-0 flex items-center gap-2 px-4 border-b border-line bg-bg/85 backdrop-blur-md">
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="glass-orange size-8 rounded-[10px] flex items-center justify-center text-white text-[13px] font-semibold"><span className="relative z-[1]">{(draft.coin?.coin.symbol || "?").slice(0, 1)}</span></span>
        <div className="min-w-0">
          <div className="text-[14px] font-semibold tracking-[-0.01em] truncate max-w-[220px]">{draft.coin ? draft.coin.coin.name || short(draft.coin.coin.mint) : "New flow"}</div>
          <div className="text-[11.5px] text-muted mono truncate">{draft.coin ? short(draft.coin.coin.mint) : "Choose a coin to start"}</div>
        </div>
        {locked ? (
          <Badge tone="pos" dot><Lock className="size-3" /> Deployed · v{deployment!.flowVersion}</Badge>
        ) : (
          <Badge tone={saved ? "pos" : "neutral"} dot>{saved ? `Saved · v${flow!.version}` : flow ? `Unsaved changes · v${flow.version}` : "Not saved"}</Badge>
        )}
      </div>
      <div className="flex-1" />
      <Popover
        align="end"
        width={340}
        trigger={({ toggle }) => (
          <button onClick={toggle} className={cn("press hidden md:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[10px] text-[12.5px] font-medium", errors.length ? "text-neg hover:bg-neg-soft" : "text-pos hover:bg-pos-soft")}>
            {errors.length ? <TriangleExclamationPoint className="size-3.5" /> : <CircleCheck className="size-3.5" />}
            {errors.length ? `${errors.length} to fix` : "Ready"}
          </button>
        )}
      >
        {(close) => (
          <div className="p-1">
            <div className="text-[13px] font-semibold px-1.5 pb-2">Flow check</div>
            {!errors.length && <div className="text-[12.5px] text-muted px-1.5 pb-2">Your coin is verified and every destination is complete.</div>}
            {errors.map((i, n) => (
              <button
                key={n}
                onClick={() => {
                  const id = i.legId ? `leg:${i.legId}` : i.target === "coin" ? "source" : "split";
                  select(id);
                  const node = rf.getNode(id);
                  if (node) rf.setCenter(node.position.x + 125, node.position.y + 50, { zoom: 1.05, duration: 500 });
                  close();
                }}
                className="w-full flex gap-2 text-left px-1.5 py-1.5 rounded-[8px] hover:bg-hover text-[12.5px]"
              >
                <TriangleExclamationPoint className="size-3.5 mt-0.5 shrink-0 text-neg" />
                <span className="text-fg-2">{i.message}</span>
              </button>
            ))}
          </div>
        )}
      </Popover>
      <div className="hidden sm:flex items-center">
        <Tooltip content="Undo ⌘Z" side="bottom">
          <button onClick={draft.undo} disabled={!draft.canUndo} className="press size-8 flex items-center justify-center rounded-[9px] text-muted hover:text-fg hover:bg-hover disabled:opacity-30" aria-label="Undo"><Undo2 className="size-4" /></button>
        </Tooltip>
        <Tooltip content="Redo ⇧⌘Z" side="bottom">
          <button onClick={draft.redo} disabled={!draft.canRedo} className="press size-8 flex items-center justify-center rounded-[9px] text-muted hover:text-fg hover:bg-hover disabled:opacity-30" aria-label="Redo"><Redo2 className="size-4" /></button>
        </Tooltip>
      </div>
      <div className="w-px h-6 bg-line mx-1 hidden sm:block" />
      {sim ? (
        <Button size="sm" onClick={stopSim}><Square className="size-3.5" /> Stop</Button>
      ) : (
        <Button
          size="sm"
          onClick={() => {
            setSimAmount(claimable && claimable > 0n ? (Number(claimable) / 1e9).toString() : "1");
            setSimOpen(true);
          }}
          disabled={!draft.legs.length}
        >
          <Play className="size-3.5" /> Simulate
        </Button>
      )}
      <Tooltip content={draft.canSave ? "Save ⌘S" : errors[0]?.message ?? ""} side="bottom">
        <span>
          <Button size="sm" onClick={() => void draft.save()} disabled={locked || !draft.canSave || !draft.dirty} loading={draft.saving}>
            <Save className="size-3.5" /> <span className="hidden sm:inline">{flow ? "Save" : "Save flow"}</span>
          </Button>
        </span>
      </Tooltip>
      <Tooltip content={runBlock ?? "Claim and route your fees"} side="bottom">
        <span>
          <Button size="sm" variant="primary" disabled={!!runBlock} onClick={() => { setResume(null); setRunOpen(true); }}>
            <Rocket className="size-3.5" /> <span className="hidden sm:inline">Run flow</span>
          </Button>
        </span>
      </Tooltip>
    </div>
  );

  const pathBar = flow ? (
    <div className="h-[38px] shrink-0 flex items-center gap-1 px-4 border-b border-line bg-surface/60 text-[12px] overflow-x-auto">
      {steps.map((st, i) => (
        <div key={st.label} className="flex items-center gap-1 shrink-0">
          {i > 0 && <span className={cn("w-6 h-px mx-1", steps[i - 1].done ? "bg-orange" : "bg-line-strong")} />}
          <Tooltip content={st.hint} side="bottom">
            <span className={cn("inline-flex items-center gap-1.5 h-6 pl-1 pr-2 rounded-full", st.done ? "text-fg" : "text-muted")}>
              <span className={cn("size-4 rounded-full flex items-center justify-center text-[10px] font-semibold", st.done ? "bg-orange text-white" : "border border-line-strong")}>
                {st.done ? <Check className="size-2.5" strokeWidth={3} /> : i + 1}
              </span>
              {st.label}
            </span>
          </Tooltip>
        </div>
      ))}
      <div className="flex-1" />
      {locked ? (
        <Link href="/automation" className="shrink-0 text-[12px] font-medium text-orange hover:underline">View automation →</Link>
      ) : deployReady ? (
        <Link href="/automation" className="shrink-0 inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-orange text-white text-[12px] font-medium">Deploy permanently →</Link>
      ) : nextAction && !panel ? (
        <button onClick={nextAction.run} className="press shrink-0 inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-orange text-white text-[12px] font-medium">
          {nextAction.label.replace(/^Next: (.)/, (_, c: string) => c.toUpperCase())} <span aria-hidden>→</span>
        </button>
      ) : (
        <span className="shrink-0 text-muted">{runBlock && !trial && saved ? runBlock : steps.find((x) => !x.done)?.hint}</span>
      )}
    </div>
  ) : null;

  const panelLeg = panel?.startsWith("leg:") ? panel.slice(4) : null;

  return (
    <StudioCtx.Provider value={ui}>
     <NextStepCtx.Provider value={nextAction}>
      <div className="flex h-full min-h-0 flex-col">
        {toolbar}
        {pathBar}
        <div
          className="relative flex-1 min-h-0"
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
          }}
          onDrop={(e) => {
            e.preventDefault();
            const t = e.dataTransfer.getData("application/feeos-leg") as LegType;
            if (!t || !LEG_META[t] || whyDisabled(t)) return;
            const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
            addLeg(t, { x: Math.round(p.x - 125), y: Math.round(p.y - 40) });
          }}
        >
          <ReactFlow<SNode, SEdge>
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodeClick={(_, n) => !sim && select(n.id)}
            onPaneClick={() => select(null)}
            onNodeMouseEnter={(_, n) => setHoverId(n.id)}
            onNodeMouseLeave={() => setHoverId(null)}
            deleteKeyCode={null}
            nodesConnectable={false}
            nodesDraggable={!sim}
            elementsSelectable={!sim}
            minZoom={0.25}
            maxZoom={1.8}
            snapToGrid
            snapGrid={[10, 10]}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={18} size={1.3} color="var(--grid-dot)" />
            {minimap && (
              <MiniMap
                pannable
                zoomable
                className="!bottom-4"
                style={{ right: panel || sim?.stage === 3 ? 392 : 16, width: 180, height: 120 }}
                nodeColor={(n) => (n.id === "source" ? "#ff571a" : "var(--line-strong)")}
                nodeBorderRadius={6}
                maskColor="rgba(120,120,120,0.08)"
              />
            )}
          </ReactFlow>

          {!sim && (
            <Library
              open={libOpen}
              setOpen={setLibOpen}
              onAdd={(t) => addLeg(t)}
              onPreset={(id) => {
                const p = PRESETS.find((x) => x.id === id);
                if (!p) return;
                draft.setLegs(p.legs());
                setPositions({});
                select(null);
                window.setTimeout(fit, 60);
              }}
              disabled={whyDisabled}
            />
          )}
          <ZoomControls left={libOpen && !sim ? 280 : 16} onLayout={autoLayout} minimap={minimap} setMinimap={setMinimap} fit={fit} />

          {!sim && !panel && draft.legs.length > 0 && (
            <div className="absolute bottom-4 right-4 z-10 glass rounded-[13px] shadow-md px-3 py-2 hidden lg:flex items-center gap-3 text-[12px]">
              <span className="text-muted">Allocation</span>
              <span className="flex h-1.5 w-32 rounded-full overflow-hidden bg-sunken">
                {draft.legs.map((l) => <span key={l.id} style={{ width: `${Math.max(0, Number(l.percent) || 0)}%`, background: colorOf(l.id) }} />)}
              </span>
              <span className={cn("mono font-medium", draft.total > 10_000 && "text-neg")}>{(draft.total / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%</span>
            </div>
          )}

          {!draft.coin && !draft.checking && !panel && !sim && (
            <motion.button
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              onClick={() => select("source")}
              className="press absolute top-4 left-1/2 -translate-x-1/2 z-10 glass-orange rounded-full h-9 px-4 text-[13px] font-medium text-white shadow-md"
            >
              <span className="relative z-[1]">Start by choosing your Pump.fun coin →</span>
            </motion.button>
          )}

          <AnimatePresence>
            {sim && sim.stage < 3 && <SimStatus key="status" stage={sim.stage} lamports={sim.lamports} onStop={stopSim} />}
          </AnimatePresence>

          <AnimatePresence mode="wait">
            {sim && sim.stage === 3 ? (
              <SimResults
                key="results"
                draft={draft}
                lamports={sim.lamports}
                preview={preview}
                keep={keepShown}
                colorOf={colorOf}
                runBlock={runBlock}
                isClaimable={claimable !== null && sim.lamports === claimable}
                claimable={claimable}
                onRun={() => {
                  stopSim();
                  setResume(null);
                  setRunOpen(true);
                }}
                onRerun={() => runSim(sim.lamports)}
                onClose={stopSim}
              />
            ) : panel === "source" ? (
              <CoinPanel key="source" draft={draft} onClose={() => select(null)} />
            ) : panel === "split" ? (
              <SplitPanel key="split" draft={draft} onClose={() => select(null)} colorOf={colorOf} onSelect={(id) => select(`leg:${id}`)} />
            ) : panel === "keep" ? (
              <KeepPanel key="keep" wallet={session?.wallet ?? null} onClose={() => select(null)} />
            ) : panelLeg ? (
              <LegPanel key={panel} draft={draft} legId={panelLeg} row={preview[panelLeg]} claimKnown={claimable !== null} onClose={() => select(null)} />
            ) : null}
          </AnimatePresence>
        </div>
      </div>

      <Modal
        open={simOpen}
        onClose={() => setSimOpen(false)}
        width={440}
        title="Simulate a run"
        subtitle="Animates exactly how a claim of this size would be split, using the same rules as a real run. Nothing is signed or sent."
        footer={
          <>
            <Button variant="ghost" onClick={() => setSimOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!(Number(simAmount) > 0)}
              onClick={() => runSim(BigInt(Math.round(Number(simAmount) * 1e9)))}
            >
              <Play className="size-3.5" /> Simulate
            </Button>
          </>
        }
      >
        <Input value={simAmount} onChange={(e) => setSimAmount(e.target.value.replace(/[^0-9.]/g, ""))} suffix="SOL" mono inputMode="decimal" aria-label="Claim amount in SOL" />
        <div className="mt-3 flex flex-wrap gap-1.5">
          {claimable !== null && (
            <button
              className={cn("press h-7 rounded-full border px-3 text-[12px]", simAmount === (Number(claimable) / 1e9).toString() ? "border-orange bg-orange-soft text-orange" : "border-line hover:bg-hover")}
              onClick={() => setSimAmount((Number(claimable) / 1e9).toString())}
            >
              Claimable now · {sol(claimable)}
            </button>
          )}
          {["0.5", "1", "5", "25"].map((v) => (
            <button
              key={v}
              className={cn("press h-7 rounded-full border px-3 text-[12px] mono", simAmount === v ? "border-orange bg-orange-soft text-orange" : "border-line hover:bg-hover")}
              onClick={() => setSimAmount(v)}
            >
              {v} SOL
            </button>
          ))}
        </div>
        {claimable !== null && Number(simAmount) > 0 && BigInt(Math.round(Number(simAmount) * 1e9)) !== claimable && (
          <p className="mt-2.5 text-[12px] text-muted">A what-if amount: useful to see how the split behaves as fees grow. Destinations below their minimum stay in your wallet.</p>
        )}
      </Modal>

      <RunDialog
        key={resume?.id ?? "studio"}
        open={runOpen}
        resume={resume}
        onRetry={(r) => setResume(r)}
        onClose={() => {
          setRunOpen(false);
          setResume(null);
          setPathTick((n) => n + 1);
          if (draft.coin) void draft.check(draft.coin.coin.mint);
        }}
      />
     </NextStepCtx.Provider>
    </StudioCtx.Provider>
  );
}

const STAGES = ["Reading creator vault", "Splitting the claim", "Executing destinations"];

function SimStatus({ stage, lamports, onStop }: { stage: number; lamports: bigint; onStop: () => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      className="absolute top-4 left-1/2 -translate-x-1/2 z-10 glass rounded-full shadow-md h-11 pl-4 pr-1.5 flex items-center gap-3"
    >
      <span className="size-2 rounded-full bg-orange pulse-dot" />
      <span className="text-[13px] font-medium">{STAGES[stage]}</span>
      <span className="mono text-[12px] text-muted">{stage + 1}/3 · {sol(lamports, 4)}</span>
      <button onClick={onStop} className="press h-8 px-3 rounded-full text-[12.5px] text-muted hover:text-fg hover:bg-hover">Stop</button>
    </motion.div>
  );
}

function SimResults({
  draft,
  lamports,
  preview,
  keep,
  colorOf,
  runBlock,
  isClaimable,
  claimable,
  onRun,
  onRerun,
  onClose,
}: {
  claimable: bigint | null;
  draft: FlowDraft;
  lamports: bigint;
  preview: Record<string, PreviewRow>;
  keep: bigint;
  colorOf: (id: string) => string;
  runBlock: string | null;
  isClaimable: boolean;
  onRun: () => void;
  onRerun: () => void;
  onClose: () => void;
}) {
  return (
    <motion.aside
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 16 }}
      transition={{ type: "spring", stiffness: 420, damping: 36 }}
      className="absolute top-4 right-4 bottom-4 z-10 w-[360px] glass-panel rounded-[20px] shadow-md flex flex-col overflow-hidden"
    >
      <div className="px-5 pt-4 pb-3 border-b border-line">
        <div className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-orange">Simulation</div>
        <div className="text-[15px] font-semibold">Where {sol(lamports, 4)} goes</div>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2">
        {draft.legs.map((l) => {
          const row = preview[l.id];
          const meta = LEG_META[l.type];
          const Icon = meta.icon;
          return (
            <div key={l.id} className="flex items-center gap-3 rounded-[12px] border border-line bg-surface px-3 py-2.5">
              <span className="size-2 rounded-full shrink-0" style={{ background: colorOf(l.id) }} />
              <Icon className="size-4 text-muted shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium truncate">{l.label.trim() || meta.name}</div>
                <div className="text-[11.5px] text-muted">{row?.skipped ? (row.reason === "graduation" ? "Kept until graduation" : `Below ${sol(meta.min)} minimum · kept`) : `${Number(l.percent) || 0}% · ${meta.name}`}</div>
              </div>
              <span className={cn("mono text-[13px] font-semibold", row?.skipped && "text-muted line-through")}>{sol(row?.lamports ?? 0n, 4)}</span>
            </div>
          );
        })}
        <div className="flex items-center gap-3 rounded-[12px] border border-dashed border-line-strong px-3 py-2.5">
          <span className="size-2 rounded-full shrink-0 bg-faint" />
          <div className="flex-1 text-[13px] font-medium">Stays in your wallet</div>
          <span className="mono text-[13px] font-semibold">{sol(keep, 4)}</span>
        </div>
        <p className="text-[11.5px] leading-5 text-muted pt-2">
          Amounts use the same whole-lamport split as a real run. A real run also uses a 3% price tolerance on buys, a 1% minimum on the USDC swap, and your wallet pays network fees.
        </p>
        {draft.coin && (
          <a href={pumpCoin(draft.coin.coin.mint)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[12px] text-orange hover:underline">
            {draft.coin.coin.name} on pump.fun <ExternalLink className="size-3" />
          </a>
        )}
      </div>
      <div className="px-5 py-3 border-t border-line flex items-center gap-2">
        <Button variant="ghost" onClick={onClose}>Close</Button>
        <Button onClick={onRerun}><Play className="size-3.5" /> Replay</Button>
        <div className="flex-1" />
        <Tooltip content={runBlock ?? (isClaimable ? "Run it for real" : "A real run uses what's claimable now")}>
          <span>
            <Button variant="primary" disabled={!!runBlock} onClick={onRun}>
              <Rocket className="size-3.5" /> {isClaimable || claimable === null ? "Run for real" : `Run for real · ${sol(claimable, 4)}`}
            </Button>
          </span>
        </Tooltip>
      </div>
    </motion.aside>
  );
}

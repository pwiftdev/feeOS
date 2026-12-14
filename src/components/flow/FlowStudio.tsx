"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  MiniMap,
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useViewport,
  type Connection,
  type OnSelectionChangeParams,
} from "@xyflow/react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Undo2,
  Redo2,
  Save,
  Play,
  Rocket,
  ZoomIn,
  ZoomOut,
  Maximize,
  Map as MapIcon,
  LayoutGrid,
  ChevronDown,
  Plus,
  Check,
  Trash,
  RotateCcw,
  Pencil,
  TriangleExclamationPoint,
  CircleCheck,
  Lock,
  Workflow as WorkflowIcon,
} from "lucide-react";
import { nodeTypes } from "./nodes";
import { edgeTypes } from "./edges";
import { FlowUICtx, type FEdge, type FNode, type FlowUI, type SimView } from "./context";
import { Library } from "./Library";
import { ConfigPanel } from "./ConfigPanel";
import { SimModal, SimResults, SimStatus } from "./Simulation";
import { MobileFlow } from "./MobileFlow";
import { useApp, useProject, mainVault, commitmentRemaining } from "@/store/useApp";
import { mainWorkflow } from "../derive";
import { MODULE_MAP } from "@/lib/modules";
import { computeLevels, runFlow, validateFlow, type SimOutput } from "@/lib/engine";
import type { FlowNodeData, ModuleType, StoredEdge, StoredNode, Workflow } from "@/lib/types";
import { TEMPLATES } from "@/lib/templates";
import { uid } from "@/lib/random";
import { Badge, Button, Field, Input, MenuItem, MenuLabel, MenuSep, Modal, Popover, Tooltip } from "../ui";
import { cn, fmt, timeAgo } from "@/lib/format";
import { toast } from "@/store/useToast";

const TREASURY_BALANCE = 64.2;
const FIT = { padding: { top: "56px", bottom: "84px", left: "290px", right: "48px" }, maxZoom: 1 } as const;

const toNodes = (n: StoredNode[]): FNode[] => n.map((x) => ({ id: x.id, type: x.type, position: { ...x.position }, data: { ...x.data } }));
const toEdges = (e: StoredEdge[]): FEdge[] => e.map((x) => ({ ...x, type: "flow" }));
const serNodes = (n: FNode[]): StoredNode[] => n.map((x) => ({ id: x.id, type: x.type ?? "module", position: { x: Math.round(x.position.x), y: Math.round(x.position.y) }, data: x.data }));
const serEdges = (e: FEdge[]): StoredEdge[] => e.map((x) => ({ id: x.id, source: x.source, target: x.target, sourceHandle: x.sourceHandle ?? null, targetHandle: x.targetHandle ?? null }));

type Snap = { nodes: StoredNode[]; edges: StoredEdge[] };

function useIsMobile() {
  const [m, setM] = useState(false);
  useEffect(() => {
    const q = window.matchMedia("(max-width: 767px)");
    const f = () => setM(q.matches);
    f();
    q.addEventListener("change", f);
    return () => q.removeEventListener("change", f);
  }, []);
  return m;
}

export function FlowStudio() {
  return (
    <ReactFlowProvider>
      <Studio />
    </ReactFlowProvider>
  );
}

function ZoomControls({ left, onLayout, minimap, setMinimap }: { left: number; onLayout: () => void; minimap: boolean; setMinimap: (v: boolean) => void }) {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const { zoom } = useViewport();
  const b = "press size-8 flex items-center justify-center rounded-[9px] text-muted hover:text-fg hover:bg-hover";
  return (
    <div className="absolute bottom-4 z-10 glass rounded-[13px] shadow-md p-1 flex items-center gap-0.5 transition-[left] duration-300" style={{ left }}>
      <Tooltip content="Zoom out">
        <button className={b} onClick={() => zoomOut({ duration: 200 })} aria-label="Zoom out">
          <ZoomOut className="size-4" />
        </button>
      </Tooltip>
      <span className="mono text-[11.5px] text-muted w-11 text-center tnum">{Math.round(zoom * 100)}%</span>
      <Tooltip content="Zoom in">
        <button className={b} onClick={() => zoomIn({ duration: 200 })} aria-label="Zoom in">
          <ZoomIn className="size-4" />
        </button>
      </Tooltip>
      <div className="w-px h-5 bg-line mx-0.5" />
      <Tooltip content="Fit to screen">
        <button className={b} onClick={() => fitView({ ...FIT, duration: 400 })} aria-label="Fit to screen">
          <Maximize className="size-4" />
        </button>
      </Tooltip>
      <Tooltip content="Auto-layout">
        <button className={b} onClick={onLayout} aria-label="Auto-layout">
          <LayoutGrid className="size-4" />
        </button>
      </Tooltip>
      <Tooltip content={minimap ? "Hide minimap" : "Show minimap"}>
        <button className={cn(b, minimap && "text-orange bg-orange-soft")} onClick={() => setMinimap(!minimap)} aria-label="Toggle minimap">
          <MapIcon className="size-4" />
        </button>
      </Tooltip>
    </div>
  );
}

function Studio() {
  const router = useRouter();
  const params = useSearchParams();
  const isMobile = useIsMobile();
  const { project, data } = useProject();
  const saveWorkflow = useApp((s) => s.saveWorkflow);
  const publishWorkflow = useApp((s) => s.publishWorkflow);
  const createWorkflow = useApp((s) => s.createWorkflow);
  const deleteWorkflow = useApp((s) => s.deleteWorkflow);
  const executeDistribution = useApp((s) => s.executeDistribution);
  const rf = useReactFlow<FNode, FEdge>();

  const wfParam = params.get("wf");
  const wf: Workflow = data.workflows.find((w) => w.id === wfParam) ?? mainWorkflow(data);
  const vault = mainVault(data);

  const [nodes, setNodes, onNodesChange] = useNodesState<FNode>(toNodes(wf.nodes));
  const [edges, setEdges, onEdgesChange] = useEdgesState<FEdge>(toEdges(wf.edges));
  const [name, setName] = useState(wf.name);
  const [editingName, setEditingName] = useState(false);
  const [past, setPast] = useState<Snap[]>([]);
  const [future, setFuture] = useState<Snap[]>([]);
  const [panelId, setPanelId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [libOpen, setLibOpen] = useState(true);
  const [minimap, setMinimap] = useState(false);
  const [simOpen, setSimOpen] = useState(false);
  const [sim, setSim] = useState<{ out: SimOutput; amount: number; step: number; phase: "running" | "done" } | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [confirm, setConfirm] = useState<null | { title: string; body: string; action: () => void; cta: string }>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const simTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  /* ---------- load workflow ---------- */
  const loadedKey = `${project.id}:${wf.id}`;
  const load = useCallback(
    (w: Workflow) => {
      setNodes(toNodes(w.nodes));
      setEdges(toEdges(w.edges));
      setName(w.name);
      setPast([]);
      setFuture([]);
      setPanelId(null);
      setSim(null);
      setTimeout(() => rf.fitView({ ...FIT, duration: 0 }), 50);
      setTimeout(() => rf.fitView({ ...FIT, duration: 300 }), 280);
    },
    [rf, setEdges, setNodes],
  );
  useEffect(() => {
    load(wf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedKey]);

  useEffect(() => {
    if (params.get("simulate") === "1") setSimOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- dirty ---------- */
  const current = useMemo(() => ({ nodes: serNodes(nodes), edges: serEdges(edges) }), [nodes, edges]);
  const savedSig = useMemo(() => JSON.stringify({ n: wf.name, nodes: serNodes(toNodes(wf.nodes)), edges: serEdges(toEdges(wf.edges)) }), [wf]);
  const dirty = useMemo(() => JSON.stringify({ n: name, nodes: current.nodes, edges: current.edges }) !== savedSig, [current, name, savedSig]);

  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  /* ---------- history ---------- */
  const snapshot = useCallback((): Snap => ({ nodes: JSON.parse(JSON.stringify(serNodes(rf.getNodes()))), edges: serEdges(rf.getEdges()) }), [rf]);
  const pushHistory = useCallback(() => {
    const s = snapshot();
    setPast((p) => [...p.slice(-49), s]);
    setFuture([]);
  }, [snapshot]);
  const restore = (s: Snap) => {
    setNodes(toNodes(s.nodes));
    setEdges(toEdges(s.edges));
  };
  const undo = useCallback(() => {
    setPast((p) => {
      if (!p.length) return p;
      const prev = p[p.length - 1];
      setFuture((f) => [snapshot(), ...f]);
      restore(prev);
      return p.slice(0, -1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot]);
  const redo = useCallback(() => {
    setFuture((f) => {
      if (!f.length) return f;
      const next = f[0];
      setPast((p) => [...p, snapshot()]);
      restore(next);
      return f.slice(1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot]);

  /* ---------- derived ---------- */
  const byId = useMemo(() => Object.fromEntries(nodes.map((n) => [n.id, n])), [nodes]);
  const recipientName = useCallback((id?: string) => data.recipients.find((r) => r.id === id)?.name, [data.recipients]);

  const linkedVault = useMemo(() => data.vaults.find((v) => v.workflowId === wf.id), [data.vaults, wf.id]);
  const lockedPct = useMemo(() => {
    const m: Record<string, number> = {};
    if (!linkedVault) return m;
    data.commitments.forEach((c) => {
      if (commitmentRemaining(c).active) m[c.recipientId] = c.pct;
    });
    return m;
  }, [data.commitments, linkedVault]);

  const edgeLabels = useMemo(() => {
    const m: Record<string, string> = {};
    edges.forEach((e) => {
      const s = byId[e.source];
      if (!s) return;
      if (s.data.moduleType === "split") {
        const o = s.data.outputs?.find((x) => x.id === e.sourceHandle);
        if (o) m[e.id] = `${fmt(o.pct, 0)}%`;
      } else if (s.data.moduleType === "conditional") {
        m[e.id] = e.sourceHandle === "then" ? `${s.data.thenPct}% / ${s.data.elsePct}%` : "Remainder";
      }
    });
    return m;
  }, [edges, byId]);

  const activeEdges = useMemo(() => {
    const set = new Set<string>();
    const reach = new Set<string>();
    const q = nodes.filter((n) => MODULE_MAP[n.data.moduleType]?.category === "source" && n.data.enabled).map((n) => n.id);
    q.forEach((id) => reach.add(id));
    while (q.length) {
      const id = q.shift()!;
      edges.forEach((e) => {
        if (e.source !== id) return;
        const t = byId[e.target];
        if (!t || !t.data.enabled) return;
        set.add(e.id);
        if (!reach.has(t.id)) {
          reach.add(t.id);
          q.push(t.id);
        }
      });
    }
    return set;
  }, [nodes, edges, byId]);

  const issues = useMemo(() => validateFlow(current.nodes, current.edges), [current]);
  const errors = issues.filter((i) => i.severity === "error");
  const issueNodes = useMemo(() => new Set(issues.filter((i) => i.nodeId).map((i) => i.nodeId!)), [issues]);

  const commitmentIssues = useMemo(() => {
    const out: string[] = [];
    Object.entries(lockedPct).forEach(([rid, pct]) => {
      const found = current.nodes.some((n) => n.data.moduleType === "split" && n.data.outputs?.some((o) => o.recipientId === rid && Math.abs(o.pct - pct) < 0.001));
      if (!found) out.push(`${recipientName(rid) ?? "Recipient"} must receive ${pct}% (active commitment).`);
    });
    return out;
  }, [lockedPct, current.nodes, recipientName]);

  const hoverSets = useMemo(() => {
    if (!hoverId || sim) return { nodes: null, edges: null };
    const ns = new Set([hoverId]);
    const es = new Set<string>();
    const walk = (dir: "down" | "up") => {
      const q = [hoverId];
      const seen = new Set([hoverId]);
      while (q.length) {
        const id = q.shift()!;
        edges.forEach((e) => {
          const from = dir === "down" ? e.source : e.target;
          const to = dir === "down" ? e.target : e.source;
          if (from !== id) return;
          es.add(e.id);
          ns.add(to);
          if (!seen.has(to)) {
            seen.add(to);
            q.push(to);
          }
        });
      }
    };
    walk("down");
    walk("up");
    return { nodes: ns, edges: es };
  }, [hoverId, edges, sim]);

  const simView: SimView | null = useMemo(() => {
    if (!sim) return null;
    const { out, step, phase } = sim;
    const lv = out.levels;
    const done = new Set<string>(phase === "done" ? lv.flat() : lv.slice(0, step).flat());
    const active = new Set<string>(phase === "done" ? [] : lv[step] ?? []);
    const flowing = new Set<string>();
    const doneE = new Set<string>();
    edges.forEach((e) => {
      if (!out.edgeAmount[e.id]) return;
      if (done.has(e.source) && active.has(e.target)) flowing.add(e.id);
      if (done.has(e.source) && done.has(e.target)) doneE.add(e.id);
    });
    return { running: phase === "running", activeNodes: active, doneNodes: done, flowingEdges: flowing, doneEdges: doneE, nodeAmount: out.nodeAmount, edgeAmount: out.edgeAmount };
  }, [sim, edges]);

  /* ---------- mutations ---------- */
  const toggleEnabled = useCallback(
    (id: string) => {
      pushHistory();
      setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, data: { ...n.data, enabled: !n.data.enabled } } : n)));
    },
    [pushHistory, setNodes],
  );
  const remove = useCallback(
    (id: string) => {
      const n = rf.getNode(id);
      pushHistory();
      setNodes((ns) => ns.filter((x) => x.id !== id));
      setEdges((es) => es.filter((e) => e.source !== id && e.target !== id));
      setPanelId((p) => (p === id ? null : p));
      if (n) toast.info(`${n.data.label} removed`, "Undo with ⌘Z");
    },
    [pushHistory, rf, setEdges, setNodes],
  );
  const removeEdge = useCallback(
    (id: string) => {
      pushHistory();
      setEdges((es) => es.filter((e) => e.id !== id));
    },
    [pushHistory, setEdges],
  );
  const duplicate = useCallback(
    (id: string) => {
      const n = rf.getNode(id);
      if (!n) return;
      pushHistory();
      const nid = uid("n");
      const d: FlowNodeData = JSON.parse(JSON.stringify(n.data));
      if (d.outputs) d.outputs = d.outputs.map((o) => ({ ...o, id: uid("o") }));
      d.label = `${d.label} copy`;
      setNodes((ns) => [...ns.map((x) => ({ ...x, selected: false })), { id: nid, type: n.type, position: { x: n.position.x + 40, y: n.position.y + 60 }, data: d, selected: true }]);
      setPanelId(nid);
    },
    [pushHistory, rf, setNodes],
  );
  const select = useCallback((id: string) => setPanelId(id), []);

  const addModule = useCallback(
    (type: ModuleType, pos?: { x: number; y: number }) => {
      const def = MODULE_MAP[type];
      let position = pos;
      if (!position) {
        const r = wrapRef.current?.getBoundingClientRect();
        const c = r ? rf.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 }) : { x: 0, y: 0 };
        position = { x: c.x - 120 + (Math.random() * 60 - 30), y: c.y - 40 + (Math.random() * 60 - 30) };
      }
      pushHistory();
      const id = uid("n");
      const data = { moduleType: type, label: def.name, enabled: true, ...JSON.parse(JSON.stringify(def.defaults)) } as FlowNodeData;
      if (type === "split") data.outputs = [{ id: uid("o"), label: "Output A", pct: 50 }, { id: uid("o"), label: "Output B", pct: 50 }];
      if (type === "vault") data.label = "feeOS Vault";
      setNodes((ns) => [...ns.map((x) => ({ ...x, selected: false })), { id, type: type === "vault" ? "vault" : "module", position, data, selected: true }]);
      setPanelId(id);
      toast.success(`${def.name} added`, "Connect it using the handles on its edges.");
    },
    [pushHistory, rf, setNodes],
  );

  const onSaveNode = useCallback(
    (id: string, d: FlowNodeData) => {
      pushHistory();
      const node = rf.getNode(id);
      let newNodes: FNode[] = [];
      let newEdges: FEdge[] = [];
      const existing = rf.getEdges();
      let keptEdges = existing;
      if (d.moduleType === "split" && node) {
        const ids = new Set((d.outputs ?? []).map((o) => o.id));
        keptEdges = existing.filter((e) => e.source !== id || (e.sourceHandle && ids.has(e.sourceHandle)));
        const outs = d.outputs ?? [];
        outs.forEach((o, i) => {
          if (keptEdges.some((e) => e.source === id && e.sourceHandle === o.id)) return;
          const nid = uid("n");
          const rec = data.recipients.find((r) => r.id === o.recipientId);
          newNodes.push({
            id: nid,
            type: "module",
            position: { x: node.position.x + 330, y: node.position.y + (i - (outs.length - 1) / 2) * 140 },
            data: { moduleType: "wallet", label: rec?.name ?? o.label, enabled: true, token: "SOL", recipientId: o.recipientId },
          });
          newEdges.push({ id: uid("e"), source: id, target: nid, sourceHandle: o.id, targetHandle: null, type: "flow" });
        });
      }
      setNodes((ns) => [...ns.map((n) => (n.id === id ? { ...n, data: d } : n)), ...newNodes]);
      setEdges([...keptEdges, ...newEdges]);
      toast.success("Module updated", newNodes.length ? `${newNodes.length} new destination${newNodes.length > 1 ? "s" : ""} connected.` : `${d.label} configuration saved to the canvas.`);
    },
    [data.recipients, pushHistory, rf, setEdges, setNodes],
  );

  const isValidConnection = useCallback(
    (c: Connection | FEdge) => {
      if (c.source === c.target) return false;
      const t = rf.getNode(c.target);
      if (!t || MODULE_MAP[t.data.moduleType]?.category === "source") return false;
      const es = rf.getEdges();
      if (es.some((e) => e.source === c.source && e.target === c.target && (e.sourceHandle ?? null) === (c.sourceHandle ?? null))) return false;
      // prevent cycles
      const stack = [c.target];
      const seen = new Set<string>();
      while (stack.length) {
        const id = stack.pop()!;
        if (id === c.source) return false;
        if (seen.has(id)) continue;
        seen.add(id);
        es.filter((e) => e.source === id).forEach((e) => stack.push(e.target));
      }
      return true;
    },
    [rf],
  );

  const onConnect = useCallback(
    (c: Connection) => {
      pushHistory();
      const s = rf.getNode(c.source);
      const multi = s && (s.data.moduleType === "split" || s.data.moduleType === "conditional");
      setEdges((es) => addEdge({ ...c, id: uid("e"), type: "flow" }, multi ? es.filter((e) => !(e.source === c.source && e.sourceHandle === c.sourceHandle)) : es));
    },
    [pushHistory, rf, setEdges],
  );

  const autoLayout = useCallback(() => {
    pushHistory();
    const ns = rf.getNodes();
    const es = rf.getEdges();
    const { level } = computeLevels(
      ns.map((n) => ({ id: n.id, data: n.data })),
      serEdges(es),
    );
    const byLevel: Record<number, FNode[]> = {};
    ns.forEach((n) => (byLevel[level[n.id] ?? 0] ??= []).push(n));
    const pos: Record<string, { x: number; y: number }> = {};
    Object.keys(byLevel)
      .map(Number)
      .sort((a, b) => a - b)
      .forEach((lv) => {
        const list = byLevel[lv];
        // barycenter sort by parents' y and handle order
        const key = (n: FNode) => {
          const parents = es.filter((e) => e.target === n.id);
          if (!parents.length) return n.position.y;
          return (
            parents.reduce((a, e) => {
              const p = pos[e.source];
              const src = ns.find((x) => x.id === e.source);
              const hIdx = src?.data.outputs?.findIndex((o) => o.id === e.sourceHandle) ?? (e.sourceHandle === "else" ? 1 : 0);
              return a + (p?.y ?? 0) + Math.max(0, hIdx) * 30;
            }, 0) / parents.length
          );
        };
        list.sort((a, b) => key(a) - key(b));
        const heights = list.map((n) => n.measured?.height ?? 100);
        const gap = 44;
        const totalH = heights.reduce((a, b) => a + b, 0) + gap * (list.length - 1);
        let y = -totalH / 2;
        list.forEach((n, i) => {
          pos[n.id] = { x: lv * 330, y };
          y += heights[i] + gap;
        });
      });
    setNodes((cur) => cur.map((n) => ({ ...n, position: pos[n.id] ?? n.position })));
    setTimeout(() => rf.fitView({ ...FIT, duration: 500 }), 30);
    toast.info("Auto-layout applied");
  }, [pushHistory, rf, setNodes]);

  /* ---------- save / publish ---------- */
  const buildWf = (): Workflow => ({ ...wf, name: name.trim() || "Untitled Workflow", nodes: serNodes(rf.getNodes()), edges: serEdges(rf.getEdges()), updatedAt: Date.now() });
  const saveDraft = useCallback(() => {
    const w = buildWf();
    saveWorkflow({ ...w, status: dirty && wf.status === "active" ? "draft" : w.status });
    toast.success("Draft saved", dirty && wf.status === "active" ? "Publish to make these changes live." : `${w.name} saved locally.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, wf, name, rf, saveWorkflow]);

  const doPublish = () => {
    const w = buildWf();
    const split = w.nodes.find((n) => n.data.moduleType === "split");
    const summary = split ? (split.data.outputs ?? []).map((o) => `${o.label} ${o.pct}%`).join(" · ") : `${w.nodes.length} modules`;
    publishWorkflow(w, summary);
    setPublishOpen(false);
    toast.success("Flow published", `${w.name} is now active (simulated). Change recorded on your public page.`);
    useApp.getState().notify({ title: "Workflow published", body: `${w.name} v${w.version + 1} is live.`, kind: "success" });
  };

  /* ---------- simulation ---------- */
  const stopSim = useCallback(() => {
    if (simTimer.current) clearInterval(simTimer.current);
    simTimer.current = null;
    setSim(null);
  }, []);
  const runSim = useCallback(
    (amount: number) => {
      setSimOpen(false);
      setPanelId(null);
      setNodes((ns) => ns.map((n) => ({ ...n, selected: false })));
      if (simTimer.current) clearInterval(simTimer.current);
      const out = runFlow(serNodes(rf.getNodes()), serEdges(rf.getEdges()), amount, { treasuryBalance: TREASURY_BALANCE, vaultBalance: vault.balance });
      if (!out.levels.length) {
        toast.error("Nothing to simulate", "Add a revenue source connected to your vault.");
        return;
      }
      rf.fitView({ ...FIT, duration: 500 });
      setSim({ out, amount, step: 0, phase: "running" });
      const reduce = useApp.getState().reduceMotion || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const ms = reduce ? 250 : 900;
      let step = 0;
      simTimer.current = setInterval(() => {
        step++;
        if (step >= out.levels.length) {
          if (simTimer.current) clearInterval(simTimer.current);
          simTimer.current = null;
          setSim((s) => (s ? { ...s, phase: "done", step } : s));
          setTimeout(() => rf.fitView({ padding: { ...FIT.padding, right: "410px" }, maxZoom: 1, duration: 600 }), 80);
        } else setSim((s) => (s ? { ...s, step } : s));
      }, ms);
    },
    [rf, setNodes, vault.balance],
  );
  useEffect(() => () => {
    if (simTimer.current) clearInterval(simTimer.current);
  }, []);

  const canApply = !!sim && sim.phase === "done" && !dirty && wf.status === "active" && vault.workflowId === wf.id && sim.amount <= vault.balance + 1e-9 && sim.out.results.length > 0;
  const applyNote = !sim
    ? undefined
    : dirty
      ? "Save and publish to execute on the demo ledger."
      : wf.status !== "active"
        ? "Publish this workflow to execute it on the demo ledger."
        : vault.workflowId !== wf.id
          ? "This workflow is not linked to the main revenue vault."
          : sim.amount > vault.balance
            ? `Demo vault holds ${fmt(vault.balance)} SOL — reduce the amount to execute.`
            : `Moves ${fmt(sim.amount)} SOL from the demo vault and updates balances across feeOS.`;

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveDraft();
      } else if (e.key === "Escape") {
        setPanelId(null);
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [undo, redo, saveDraft]);

  const guard = (action: () => void) => {
    if (dirty) setConfirm({ title: "Discard unsaved changes?", body: `You have unsaved changes in ${name}. They will be lost.`, cta: "Discard changes", action });
    else action();
  };

  const ui: FlowUI = useMemo(
    () => ({
      recipientName,
      vaultBalance: vault.balance,
      hoverNodes: hoverSets.nodes,
      hoverEdges: hoverSets.edges,
      edgeLabels,
      activeEdges,
      lockedRecipients: new Set(Object.keys(lockedPct)),
      issueNodes,
      sim: simView,
      toggleEnabled,
      duplicate,
      remove,
      removeEdge,
      select,
    }),
    [recipientName, vault.balance, hoverSets, edgeLabels, activeEdges, lockedPct, issueNodes, simView, toggleEnabled, duplicate, remove, removeEdge, select],
  );

  const panelNode = panelId ? nodes.find((n) => n.id === panelId) : null;
  const curStepLabel = sim && sim.phase === "running" ? (sim.out.levels[sim.step] ?? []).map((id) => byId[id]?.data.label).filter(Boolean).join(", ") : "";

  /* ---------- toolbar ---------- */
  const toolbar = (
    <div className="h-[56px] shrink-0 flex items-center gap-2 px-3 md:px-4 border-b border-line bg-surface/70 backdrop-blur-xl relative z-20">
      <Popover
        width={290}
        trigger={({ toggle }) => (
          <button onClick={toggle} className="press flex items-center gap-1.5 h-8 pl-2 pr-1.5 rounded-[10px] text-muted hover:bg-hover hover:text-fg" aria-label="Switch workflow">
            <WorkflowIcon className="size-4" />
            <ChevronDown className="size-3.5" />
          </button>
        )}
      >
        {(close) => (
          <>
            <MenuLabel>Workflows · {project.name}</MenuLabel>
            {data.workflows.map((w) => (
              <MenuItem
                key={w.id}
                active={w.id === wf.id}
                onClick={() => {
                  close();
                  if (w.id !== wf.id) guard(() => router.push(`/flow-studio?wf=${w.id}`));
                }}
                right={w.id === wf.id ? <Check className="size-3.5 text-orange" /> : <Badge tone={w.status === "active" ? "pos" : "neutral"}>{w.status === "active" ? "Active" : "Draft"}</Badge>}
              >
                {w.name}
              </MenuItem>
            ))}
            <MenuSep />
            <MenuItem
              icon={<Plus />}
              onClick={() => {
                close();
                guard(() => setNewOpen(true));
              }}
            >
              New workflow
            </MenuItem>
            <MenuItem
              icon={<RotateCcw />}
              onClick={() => {
                close();
                if (!dirty) return toast.info("No unsaved changes", "The canvas matches the last saved version.");
                setConfirm({ title: "Revert to last saved?", body: `Reload ${wf.name} as it was saved ${timeAgo(wf.savedAt ?? wf.updatedAt)}.`, cta: "Revert", action: () => { load(wf); toast.success("Reloaded saved workflow"); } });
              }}
            >
              Revert to last saved
            </MenuItem>
            {wf.id !== "wf_main" && (
              <MenuItem
                icon={<Trash />}
                danger
                onClick={() => {
                  close();
                  setConfirm({
                    title: `Delete ${wf.name}?`,
                    body: "This workflow and its automations will be removed. This cannot be undone.",
                    cta: "Delete workflow",
                    action: () => {
                      deleteWorkflow(wf.id);
                      router.push("/flow-studio");
                      toast.success("Workflow deleted");
                    },
                  });
                }}
              >
                Delete workflow
              </MenuItem>
            )}
          </>
        )}
      </Popover>
      <div className="flex items-center gap-2 min-w-0">
        {editingName ? (
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => setEditingName(false)}
            onKeyDown={(e) => {
              if (e.key === "Enter") setEditingName(false);
              if (e.key === "Escape") {
                setName(wf.name);
                setEditingName(false);
              }
            }}
            maxLength={40}
            className="h-8 px-2 -ml-1 rounded-[8px] border border-orange/50 ring-[3px] ring-orange/10 bg-surface outline-none text-[14.5px] font-semibold tracking-[-0.01em] w-[220px]"
            aria-label="Workflow name"
          />
        ) : (
          <button onClick={() => setEditingName(true)} className="group flex items-center gap-1.5 h-8 px-1.5 -ml-1 rounded-[8px] hover:bg-hover min-w-0">
            <span className="text-[14.5px] font-semibold tracking-[-0.01em] truncate max-w-[180px] md:max-w-[260px]">{name}</span>
            <Pencil className="size-3 text-faint opacity-0 group-hover:opacity-100" />
          </button>
        )}
        <Badge tone={wf.status === "active" && !dirty ? "pos" : "neutral"} dot>
          {wf.status === "active" && !dirty ? "Active" : "Draft"}
        </Badge>
        {dirty && (
          <span className="hidden md:inline-flex items-center gap-1.5 text-[12px] text-muted">
            <span className="size-1.5 rounded-full bg-orange" /> Unsaved
          </span>
        )}
      </div>
      <div className="flex-1" />
      <Popover
        align="end"
        width={320}
        trigger={({ toggle }) => (
          <button onClick={toggle} className={cn("press hidden md:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[10px] text-[12.5px] font-medium", errors.length ? "text-neg hover:bg-neg-soft" : issues.length ? "text-warn hover:bg-warn-soft" : "text-pos hover:bg-pos-soft")}>
            {errors.length || issues.length ? <TriangleExclamationPoint className="size-3.5" /> : <CircleCheck className="size-3.5" />}
            {errors.length ? `${errors.length} error${errors.length > 1 ? "s" : ""}` : issues.length ? `${issues.length} warning${issues.length > 1 ? "s" : ""}` : "Valid"}
          </button>
        )}
      >
        {(close) => (
          <div className="p-1">
            <div className="text-[13px] font-semibold px-1.5 pb-2">Flow validation</div>
            {issues.length === 0 && commitmentIssues.length === 0 && <div className="text-[12.5px] text-muted px-1.5 pb-2">Every path ends in a destination and all splits total 100%.</div>}
            {[...commitmentIssues.map((m) => ({ message: m, severity: "error" as const, nodeId: undefined })), ...issues].map((i, k) => (
              <button
                key={k}
                onClick={() => {
                  if (i.nodeId) {
                    const n = rf.getNode(i.nodeId);
                    if (n) rf.setCenter(n.position.x + 120, n.position.y + 50, { zoom: 1.1, duration: 500 });
                    setPanelId(i.nodeId);
                  }
                  close();
                }}
                className="w-full flex gap-2 text-left px-1.5 py-1.5 rounded-[8px] hover:bg-hover text-[12.5px]"
              >
                <TriangleExclamationPoint className={cn("size-3.5 mt-0.5 shrink-0", i.severity === "error" ? "text-neg" : "text-warn")} />
                <span className="text-fg-2">{i.message}</span>
              </button>
            ))}
          </div>
        )}
      </Popover>
      <div className="hidden sm:flex items-center">
        <Tooltip content="Undo ⌘Z" side="bottom">
          <button onClick={undo} disabled={!past.length} className="press size-8 flex items-center justify-center rounded-[9px] text-muted hover:text-fg hover:bg-hover disabled:opacity-30" aria-label="Undo">
            <Undo2 className="size-4" />
          </button>
        </Tooltip>
        <Tooltip content="Redo ⇧⌘Z" side="bottom">
          <button onClick={redo} disabled={!future.length} className="press size-8 flex items-center justify-center rounded-[9px] text-muted hover:text-fg hover:bg-hover disabled:opacity-30" aria-label="Redo">
            <Redo2 className="size-4" />
          </button>
        </Tooltip>
      </div>
      <div className="w-px h-6 bg-line mx-1 hidden sm:block" />
      <span className="hidden sm:contents">
        <Button size="sm" onClick={saveDraft} disabled={!dirty}>
          <Save className="size-3.5" /> Save draft
        </Button>
      </span>
      <Button size="sm" onClick={() => setSimOpen(true)} disabled={!!sim && sim.phase === "running"}>
        <Play className="size-3.5" /> Simulate
      </Button>
      <Button size="sm" variant="primary" onClick={() => setPublishOpen(true)}>
        <Rocket className="size-3.5" /> <span className="hidden sm:inline">Publish flow</span>
      </Button>
    </div>
  );

  const split = current.nodes.find((n) => n.data.moduleType === "split");

  return (
    <FlowUICtx.Provider value={ui}>
      <div className="flex h-full min-h-0 flex-col">
        {toolbar}
        {isMobile ? (
          <MobileFlow
            nodes={nodes}
            edges={edges}
            onOpen={(id) => setPanelId(id)}
            panel={
              panelNode ? (
                <ConfigPanel
                  nodeId={panelNode.id}
                  data={panelNode.data}
                  recipients={data.recipients}
                  lockedPct={lockedPct}
                  vaultBalance={vault.balance}
                  treasuryBalance={TREASURY_BALANCE}
                  vaultAddress={vault.address}
                  onSave={(d) => onSaveNode(panelNode.id, d)}
                  onDelete={() => remove(panelNode.id)}
                  onClose={() => setPanelId(null)}
                />
              ) : null
            }
            onAdd={addModule}
            sim={simView}
          />
        ) : (
          <div
            ref={wrapRef}
            className="relative flex-1 min-h-0"
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
            }}
            onDrop={(e) => {
              e.preventDefault();
              const t = e.dataTransfer.getData("application/feeos-module") as ModuleType;
              if (!t || !MODULE_MAP[t]) return;
              const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
              addModule(t, { x: p.x - 120, y: p.y - 40 });
            }}
          >
            <ReactFlow<FNode, FEdge>
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              isValidConnection={isValidConnection}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              defaultEdgeOptions={{ type: "flow" }}
              onNodeDragStart={() => pushHistory()}
              onBeforeDelete={async () => {
                pushHistory();
                return true;
              }}
              onDelete={({ nodes: dn }) => {
                if (dn.some((n) => n.id === panelId)) setPanelId(null);
              }}
              onSelectionChange={({ nodes: sn }: OnSelectionChangeParams<FNode, FEdge>) => {
                if (sn.length === 1) setPanelId(sn[0].id);
                else if (sn.length > 1) setPanelId(null);
              }}
              onPaneClick={() => setPanelId(null)}
              onNodeMouseEnter={(_, n) => setHoverId(n.id)}
              onNodeMouseLeave={() => setHoverId(null)}
              deleteKeyCode={["Backspace", "Delete"]}
              multiSelectionKeyCode={["Meta", "Control", "Shift"]}
              selectionKeyCode="Shift"
              fitView
              fitViewOptions={FIT}
              minZoom={0.25}
              maxZoom={1.8}
              snapToGrid
              snapGrid={[10, 10]}
              connectionLineStyle={{ stroke: "#ff571a", strokeWidth: 2 }}
              proOptions={{ hideAttribution: true }}
              nodesDraggable={!sim}
              nodesConnectable={!sim}
              elementsSelectable={!sim}
            >
              <Background variant={BackgroundVariant.Dots} gap={18} size={1.3} color="var(--grid-dot)" />
              {minimap && (
                <MiniMap
                  pannable
                  zoomable
                  className="!bottom-4 transition-[right] duration-300"
                  style={{ right: panelNode || sim?.phase === "done" ? 392 : 16, width: 180, height: 120 }}
                  nodeColor={(n) => ((n as FNode).data.moduleType === "vault" ? "#ff571a" : "var(--line-strong)")}
                  nodeBorderRadius={6}
                  maskColor="rgba(120,120,120,0.08)"
                />
              )}
            </ReactFlow>
            <Library onAdd={(t) => addModule(t)} open={libOpen} setOpen={setLibOpen} />
            <ZoomControls left={libOpen ? 280 : 72} onLayout={autoLayout} minimap={minimap} setMinimap={setMinimap} />

            {split && !sim && !panelNode && (
              <div className="absolute bottom-4 right-4 z-10 glass rounded-[13px] shadow-md px-3 py-2 hidden lg:flex items-center gap-3 text-[12px]">
                <span className="text-muted">Allocation</span>
                <span className="flex h-1.5 w-32 rounded-full overflow-hidden bg-sunken">
                  {(split.data.outputs ?? []).map((o, i) => (
                    <span key={o.id} style={{ width: `${o.pct}%`, background: ["#ff571a", "#ffab42", "#d93a0a", "#670f26", "#ff7a1a"][i % 5] }} />
                  ))}
                </span>
                <span className="mono font-medium">{fmt((split.data.outputs ?? []).reduce((a, o) => a + o.pct, 0), 0)}%</span>
                {Object.keys(lockedPct).length > 0 && (
                  <Tooltip content="Some outputs are locked by revenue commitments">
                    <Lock className="size-3.5 text-orange" />
                  </Tooltip>
                )}
              </div>
            )}

            <AnimatePresence>
              {sim && sim.phase === "running" && <SimStatus key="status" step={sim.step} total={sim.out.levels.length} label={curStepLabel} amount={sim.amount} onStop={stopSim} />}
            </AnimatePresence>
            <AnimatePresence mode="wait">
              {sim && sim.phase === "done" ? (
                <SimResults
                  key="results"
                  out={sim.out}
                  amount={sim.amount}
                  labelFor={(id) => byId[id]?.data.label ?? ""}
                  recipients={data.recipients}
                  vaultBalance={vault.balance}
                  canApply={canApply}
                  applyNote={applyNote}
                  onApply={() => {
                    const r = executeDistribution(wf.id, sim.amount, "simulation");
                    if (r.ok) {
                      toast.success("Executed on demo ledger", r.message);
                      stopSim();
                    } else toast.error("Could not execute", r.message);
                  }}
                  onRerun={() => runSim(sim.amount)}
                  onClose={stopSim}
                />
              ) : panelNode && !sim ? (
                <ConfigPanel
                  key={panelNode.id}
                  nodeId={panelNode.id}
                  data={panelNode.data}
                  recipients={data.recipients}
                  lockedPct={lockedPct}
                  vaultBalance={vault.balance}
                  treasuryBalance={TREASURY_BALANCE}
                  vaultAddress={vault.address}
                  onSave={(d) => onSaveNode(panelNode.id, d)}
                  onDelete={() => remove(panelNode.id)}
                  onClose={() => {
                    setPanelId(null);
                    setNodes((ns) => ns.map((n) => ({ ...n, selected: false })));
                  }}
                />
              ) : null}
            </AnimatePresence>
          </div>
        )}
      </div>

      <SimModal open={simOpen} onClose={() => setSimOpen(false)} onRun={runSim} vaultBalance={vault.balance} treasuryBalance={TREASURY_BALANCE} workflowName={name} />

      <Modal
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        width={500}
        title="Publish flow"
        subtitle={linkedVault ? `${name} will become the active configuration for ${linkedVault.name}.` : `${name} will be marked active. No vault routes through it yet, so it won't move revenue on its own.`}
        icon={
          <span className="glass-orange size-10 rounded-[12px] flex items-center justify-center text-white">
            <Rocket className="size-4 relative z-[1]" />
          </span>
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setPublishOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={errors.length > 0 || commitmentIssues.length > 0} onClick={doPublish}>
              <Rocket className="size-3.5" /> Publish v{wf.version + 1}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {split && (
            <div className="rounded-[14px] border border-line p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-faint mb-2.5">Allocation</div>
              <div className="flex h-2 rounded-full overflow-hidden bg-sunken mb-3">
                {(split.data.outputs ?? []).map((o, i) => (
                  <span key={o.id} style={{ width: `${o.pct}%`, background: ["#ff571a", "#ffab42", "#d93a0a", "#670f26", "#ff7a1a"][i % 5] }} />
                ))}
              </div>
              <div className="grid grid-cols-2 gap-x-6 gap-y-1.5">
                {(split.data.outputs ?? []).map((o) => (
                  <div key={o.id} className="flex items-center justify-between text-[12.5px]">
                    <span className="text-fg-2 flex items-center gap-1.5">
                      {o.label} {o.recipientId && lockedPct[o.recipientId] !== undefined && <Lock className="size-3 text-orange" />}
                    </span>
                    <span className="mono font-medium">{o.pct}%</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="rounded-[14px] border border-line divide-y divide-line">
            {[
              { ok: errors.length === 0, text: errors.length ? `${errors.length} validation error${errors.length > 1 ? "s" : ""} — ${errors[0].message}` : "All splits total 100% and every output is connected" },
              { ok: commitmentIssues.length === 0, text: commitmentIssues.length ? commitmentIssues[0] : Object.keys(lockedPct).length ? `${Object.keys(lockedPct).length} active commitment${Object.keys(lockedPct).length > 1 ? "s" : ""} respected` : linkedVault ? "No active commitments affect this flow" : "Not linked to a vault, so revenue commitments don't apply" },
              { ok: true, text: `${current.nodes.length} modules · ${current.edges.length} connections` },
            ].map((r, i) => (
              <div key={i} className="flex gap-2.5 px-3.5 py-2.5 text-[12.5px]">
                {r.ok ? <CircleCheck className="size-4 text-pos shrink-0" /> : <TriangleExclamationPoint className="size-4 text-neg shrink-0" />}
                <span className={r.ok ? "text-fg-2" : "text-neg"}>{r.text}</span>
              </div>
            ))}
          </div>
          <p className="text-[12px] text-muted leading-relaxed">
            Publishing is simulated in this demo — no transaction is signed. The change is recorded in your configuration history and shown on your public transparency page.
          </p>
        </div>
      </Modal>

      <NewWorkflowModal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        onCreate={(tpl, n) => {
          const w = createWorkflow(tpl, n);
          setNewOpen(false);
          router.push(`/flow-studio?wf=${w.id}`);
          toast.success("Workflow created", `${w.name} is ready to edit.`);
        }}
      />

      <Modal
        open={!!confirm}
        onClose={() => setConfirm(null)}
        width={420}
        title={confirm?.title}
        subtitle={confirm?.body}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button
              variant="dark"
              onClick={() => {
                const a = confirm?.action;
                setConfirm(null);
                a?.();
              }}
            >
              {confirm?.cta}
            </Button>
          </>
        }
      >
        <span />
      </Modal>
    </FlowUICtx.Provider>
  );
}

export function NewWorkflowModal({ open, onClose, onCreate }: { open: boolean; onClose: () => void; onCreate: (templateId: string, name: string) => void }) {
  const [tpl, setTpl] = useState("basic");
  const [n, setN] = useState("");
  useEffect(() => {
    if (open) {
      setTpl("basic");
      setN("");
    }
  }, [open]);
  const t = TEMPLATES.find((x) => x.id === tpl)!;
  return (
    <Modal
      open={open}
      onClose={onClose}
      width={560}
      title="New workflow"
      subtitle="Start from a template or a blank canvas."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => onCreate(tpl, n.trim() || t.name)}>
            Create workflow
          </Button>
        </>
      }
    >
      <Field label="Name">
        <Input value={n} onChange={(e) => setN(e.target.value)} placeholder={t.name} maxLength={40} />
      </Field>
      <div className="grid grid-cols-2 gap-2 mt-4">
        {TEMPLATES.map((x) => (
          <button key={x.id} onClick={() => setTpl(x.id)} className={cn("press text-left p-3 rounded-[14px] border transition-colors", tpl === x.id ? "border-orange bg-orange-soft/50" : "border-line hover:border-line-strong")}>
            <div className="text-[13px] font-medium">{x.name}</div>
            <div className="text-[11.5px] text-muted mt-0.5 line-clamp-2">{x.description}</div>
            <div className="flex h-1 rounded-full overflow-hidden bg-sunken mt-2.5">
              {x.allocation.map((a, i) => (
                <span key={a.label} style={{ width: `${a.pct}%`, background: ["#ff571a", "#ffab42", "#d93a0a", "#670f26"][i] }} />
              ))}
            </div>
          </button>
        ))}
      </div>
    </Modal>
  );
}

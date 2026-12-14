"use client";

import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type {
  Automation,
  Commitment,
  ConfigChange,
  Notification,
  Project,
  ProjectData,
  Recipient,
  Transaction,
  Vault,
  Workflow,
} from "@/lib/types";
import { DEMO_WALLET, SEED_PROJECTS, generateProjectData } from "@/lib/mock";
import { address, signature, uid, hashString } from "@/lib/random";
import { runFlow } from "@/lib/engine";
import { TEMPLATES } from "@/lib/templates";
import { DAY, SOL_PRICE } from "@/lib/format";

export type WalletProvider = "Phantom" | "Solflare" | "Backpack" | "Demo";

interface AppState {
  theme: "light" | "dark";
  sidebarCollapsed: boolean;
  reduceMotion: boolean;
  denomination: "SOL" | "USD";
  wallet: { connected: boolean; provider?: WalletProvider; address?: string };
  onboarded: boolean;
  projects: Project[];
  activeProjectId: string;
  data: Record<string, ProjectData>;
  notifications: Notification[];

  setTheme: (t: "light" | "dark") => void;
  toggleSidebar: () => void;
  setReduceMotion: (v: boolean) => void;
  setDenomination: (d: "SOL" | "USD") => void;
  connectWallet: (p: WalletProvider) => void;
  disconnectWallet: () => void;
  completeOnboarding: () => void;
  replayOnboarding: () => void;

  switchProject: (id: string) => void;
  createProject: (p: { name: string; ticker: string; templateId: string; sources: string[] }) => string;
  updateProject: (patch: Partial<Project>) => void;

  addRecipient: (r: Omit<Recipient, "id" | "createdAt" | "totalReceived" | "verified">) => Recipient;
  updateRecipient: (id: string, patch: Partial<Recipient>) => void;
  removeRecipient: (id: string) => void;

  addVault: (v: Pick<Vault, "name" | "token" | "owner" | "ownerKind" | "workflowId">) => Vault;
  deposit: (vaultId: string, amount: number, source: string) => Transaction;
  withdraw: (vaultId: string, amount: number, dest: string) => Transaction;

  saveWorkflow: (wf: Workflow) => void;
  publishWorkflow: (wf: Workflow, summary: string) => void;
  createWorkflow: (templateId: string, name?: string) => Workflow;
  deleteWorkflow: (id: string) => void;

  toggleAutomation: (id: string) => void;
  addAutomation: (a: Omit<Automation, "id" | "runs" | "successRate" | "lastRun">) => void;
  removeAutomation: (id: string) => void;
  executeDistribution: (workflowId: string, amount: number, reason: string) => { ok: boolean; message: string };

  addCommitment: (c: Omit<Commitment, "id" | "createdAt">) => void;
  cancelCommitment: (id: string) => void;

  setIntegration: (key: string, status: "connected" | "available" | "planned") => void;

  notify: (n: Omit<Notification, "id" | "time" | "read">) => void;
  markAllRead: () => void;
  resetDemo: () => void;
}

function seedData() {
  const data: Record<string, ProjectData> = {};
  SEED_PROJECTS.forEach((p) => (data[p.id] = generateProjectData(p)));
  return data;
}

const seedNotifications = (): Notification[] => [
  { id: "nt_1", time: Date.now() - 2 * 60_000, title: "Creator fees received", body: "12.48 SOL deposited into Main Revenue Vault.", read: false, kind: "info" },
  { id: "nt_2", time: Date.now() - 14 * 60_000, title: "Distribution executed", body: "10.00 SOL distributed across 4 recipients.", read: false, kind: "success" },
  { id: "nt_3", time: Date.now() - 2 * DAY, title: "Commitment milestone", body: "Development allocation commitment has 147 days remaining.", read: true, kind: "info" },
];

export const useApp = create<AppState>()(
  persist(
    (set, get) => {
      const patchData = (fn: (d: ProjectData) => Partial<ProjectData>) =>
        set((s) => {
          const d = s.data[s.activeProjectId];
          return { data: { ...s.data, [s.activeProjectId]: { ...d, ...fn(d) } } };
        });
      const logChange = (c: Omit<ConfigChange, "id" | "time" | "signature">) =>
        patchData((d) => ({ history: [{ ...c, id: uid("h"), time: Date.now(), signature: signature() }, ...d.history] }));

      return {
        theme: "light",
        sidebarCollapsed: false,
        reduceMotion: false,
        denomination: "SOL",
        wallet: { connected: false },
        onboarded: false,
        projects: SEED_PROJECTS,
        activeProjectId: "p_feeos",
        data: seedData(),
        notifications: seedNotifications(),

        setTheme: (theme) => set({ theme }),
        toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
        setReduceMotion: (reduceMotion) => set({ reduceMotion }),
        setDenomination: (denomination) => set({ denomination }),
        connectWallet: (provider) => set({ wallet: { connected: true, provider, address: DEMO_WALLET } }),
        disconnectWallet: () => set({ wallet: { connected: false } }),
        completeOnboarding: () => set({ onboarded: true }),
        replayOnboarding: () => set({ onboarded: false, wallet: { connected: false } }),

        switchProject: (id) => set({ activeProjectId: id }),
        createProject: ({ name, ticker, templateId, sources }) => {
          const id = uid("p");
          const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || id;
          const project: Project = {
            id,
            name,
            ticker: ticker.toUpperCase().replace(/^\$/, ""),
            slug: get().projects.some((p) => p.slug === slug) ? `${slug}-${id.slice(-4)}` : slug,
            mint: address(),
            website: "",
            x: "",
            hue: hashString(name) % 360,
            createdAt: Date.now(),
            isPublic: true,
          };
          const data = generateProjectData(project, true);
          const tpl = TEMPLATES.find((t) => t.id === templateId) ?? TEMPLATES[0];
          const wf = tpl.build({ dev: "r_dev", treasury: "r_treasury", liq: "r_liq", comm: "r_comm" }, templateId === "custom" ? "Main Revenue Flow" : undefined);
          wf.id = "wf_main";
          wf.name = "Main Revenue Flow";
          const src = wf.nodes.find((n) => n.data.moduleType === "creator_fees");
          if (src && sources[0]) src.data.sourcePlatform = sources[0];
          data.workflows = [wf];
          Object.keys(data.integrations).forEach((k) => {
            if (sources.some((s) => s.toLowerCase().replace(/[^a-z]/g, "") === k)) data.integrations[k] = "connected";
          });
          data.history = [{ id: uid("h"), time: Date.now(), title: "Project created", detail: `${name} ($${project.ticker}) registered on feeOS`, kind: "vault", signature: signature() }];
          set((s) => ({ projects: [...s.projects, project], data: { ...s.data, [id]: data }, activeProjectId: id }));
          return id;
        },
        updateProject: (patch) => set((s) => ({ projects: s.projects.map((p) => (p.id === s.activeProjectId ? { ...p, ...patch } : p)) })),

        addRecipient: (r) => {
          const rec: Recipient = { ...r, id: uid("r"), createdAt: Date.now(), totalReceived: 0, verified: false };
          patchData((d) => ({ recipients: [...d.recipients, rec] }));
          logChange({ title: "Recipient added", detail: `${rec.name} (${rec.address.slice(0, 4)}…${rec.address.slice(-4)})`, kind: "recipient" });
          return rec;
        },
        updateRecipient: (id, patch) => patchData((d) => ({ recipients: d.recipients.map((r) => (r.id === id ? { ...r, ...patch } : r)) })),
        removeRecipient: (id) => patchData((d) => ({ recipients: d.recipients.filter((r) => r.id !== id) })),

        addVault: (v) => {
          const vault: Vault = { ...v, id: uid("v"), balance: 0, reserved: 0, pending: 0, address: address(), automation: v.workflowId ? "active" : "none", role: "custom", createdAt: Date.now() };
          patchData((d) => ({ vaults: [...d.vaults, vault] }));
          logChange({ title: "Vault created", detail: `${vault.name} (${vault.token})`, kind: "vault" });
          return vault;
        },
        deposit: (vaultId, amount, source) => {
          const d = get().data[get().activeProjectId];
          const v = d.vaults.find((x) => x.id === vaultId)!;
          const tx: Transaction = {
            id: uid("tx"),
            signature: signature(),
            type: "manual_deposit",
            label: v.role === "revenue" ? "Manual revenue deposit" : "Vault deposit",
            counterparty: source,
            amount,
            token: v.token,
            time: Date.now(),
            status: "confirmed",
            vaultId,
            fee: 0.000025,
          };
          patchData((d) => ({
            vaults: d.vaults.map((x) => (x.id === vaultId ? { ...x, balance: +(x.balance + amount).toFixed(6) } : x)),
            transactions: [tx, ...d.transactions],
            totalRevenue: v.role === "revenue" ? +(d.totalRevenue + amount).toFixed(6) : d.totalRevenue,
          }));
          return tx;
        },
        withdraw: (vaultId, amount, dest) => {
          const d = get().data[get().activeProjectId];
          const v = d.vaults.find((x) => x.id === vaultId)!;
          const tx: Transaction = {
            id: uid("tx"),
            signature: signature(),
            type: "withdrawal",
            label: "Vault withdrawal",
            counterparty: dest.length > 20 ? `${dest.slice(0, 4)}…${dest.slice(-4)}` : dest,
            counterpartyAddress: dest,
            amount: -amount,
            token: v.token,
            time: Date.now(),
            status: "confirmed",
            vaultId,
            fee: 0.000025,
          };
          patchData((d) => ({
            vaults: d.vaults.map((x) => (x.id === vaultId ? { ...x, balance: +(x.balance - amount).toFixed(6) } : x)),
            transactions: [tx, ...d.transactions],
          }));
          return tx;
        },

        saveWorkflow: (wf) =>
          patchData((d) => ({
            workflows: d.workflows.some((w) => w.id === wf.id) ? d.workflows.map((w) => (w.id === wf.id ? { ...wf, savedAt: Date.now() } : w)) : [...d.workflows, { ...wf, savedAt: Date.now() }],
          })),
        publishWorkflow: (wf, summary) => {
          const next = { ...wf, status: "active" as const, publishedAt: Date.now(), savedAt: Date.now(), version: wf.version + 1 };
          patchData((d) => ({ workflows: d.workflows.some((w) => w.id === wf.id) ? d.workflows.map((w) => (w.id === wf.id ? next : w)) : [...d.workflows, next] }));
          logChange({ title: `${wf.name} published`, detail: `v${next.version} · ${summary}`, kind: "publish" });
        },
        createWorkflow: (templateId, name) => {
          const tpl = TEMPLATES.find((t) => t.id === templateId) ?? TEMPLATES[TEMPLATES.length - 1];
          const wf = tpl.build({ dev: "r_dev", treasury: "r_treasury", liq: "r_liq", comm: "r_comm" }, name);
          patchData((d) => ({ workflows: [...d.workflows, wf] }));
          return wf;
        },
        deleteWorkflow: (id) => patchData((d) => ({ workflows: d.workflows.filter((w) => w.id !== id), automations: d.automations.filter((a) => a.workflowId !== id) })),

        toggleAutomation: (id) => {
          patchData((d) => ({ automations: d.automations.map((a) => (a.id === id ? { ...a, enabled: !a.enabled } : a)) }));
        },
        addAutomation: (a) => {
          patchData((d) => ({ automations: [...d.automations, { ...a, id: uid("a"), runs: 0, successRate: 100 }] }));
          logChange({ title: "Automation created", detail: a.name, kind: "automation" });
        },
        removeAutomation: (id) => patchData((d) => ({ automations: d.automations.filter((a) => a.id !== id) })),
        executeDistribution: (workflowId, amount, reason) => {
          const s = get();
          const d = s.data[s.activeProjectId];
          const wf = d.workflows.find((w) => w.id === workflowId);
          const main = d.vaults.find((v) => v.role === "revenue");
          if (!wf || !main) return { ok: false, message: "Workflow or vault not found" };
          if (amount <= 0) return { ok: false, message: "Nothing to distribute" };
          if (amount > main.balance + 1e-9) return { ok: false, message: `Main vault only holds ${main.balance.toFixed(2)} SOL` };
          const treasury = d.recipients.find((r) => r.category === "treasury");
          const sim = runFlow(wf.nodes, wf.edges, amount, { treasuryBalance: treasury ? 64.2 : 0, vaultBalance: main.balance });
          const delivered = sim.results.reduce((a, r) => a + (r.token === "SOL" ? r.amount : r.solEquivalent), 0);
          if (delivered <= 0) return { ok: false, message: "Workflow delivered nothing — check connections" };
          const now = Date.now();
          const txs: Transaction[] = [];
          const recUpdates: Record<string, number> = {};
          const vaultUpdates: Record<string, number> = {};
          const roleByCat: Record<string, string> = { development: "development", community: "community", liquidity: "liquidity" };
          sim.results.forEach((r, i) => {
            const rec = d.recipients.find((x) => x.id === r.recipientId);
            if (rec) {
              recUpdates[rec.id] = (recUpdates[rec.id] ?? 0) + r.solEquivalent;
              const vRole = roleByCat[rec.category];
              const v = vRole && d.vaults.find((x) => x.role === vRole);
              if (v) vaultUpdates[v.id] = (vaultUpdates[v.id] ?? 0) + r.solEquivalent;
            }
            txs.push({
              id: uid("tx"),
              signature: signature(),
              type: r.moduleType === "add_liquidity" ? "liquidity" : "distribution",
              label: `${r.label} distribution`,
              counterparty: rec?.name ?? r.label,
              counterpartyAddress: rec?.address,
              amount: -r.amount,
              token: r.token,
              time: now - i * 400,
              status: "confirmed",
              vaultId: main.id,
              workflowId,
              fee: sim.networkFees / Math.max(1, sim.txCount),
            });
          });
          const consumed = sim.results.reduce((a, r) => a + r.solEquivalent, 0);
          patchData((d) => ({
            transactions: [...txs, ...d.transactions],
            totalDistributed: +(d.totalDistributed + consumed).toFixed(6),
            executions: d.executions + 1,
            recipients: d.recipients.map((r) => (recUpdates[r.id] ? { ...r, totalReceived: +(r.totalReceived + recUpdates[r.id]).toFixed(6) } : r)),
            vaults: d.vaults.map((v) => {
              if (v.id === main.id) return { ...v, balance: +(v.balance - consumed).toFixed(6), pending: Math.max(0, +(v.pending - consumed).toFixed(6)) };
              if (vaultUpdates[v.id]) return { ...v, balance: +(v.balance + vaultUpdates[v.id]).toFixed(6) };
              return v;
            }),
            automations: d.automations.map((a) => (a.workflowId === workflowId && a.enabled && a.trigger === "on_deposit" ? { ...a, runs: a.runs + 1, lastRun: now } : a)),
          }));
          get().notify({ title: "Distribution executed", body: `${consumed.toFixed(2)} SOL distributed via ${wf.name} (${reason}).`, kind: "success" });
          return { ok: true, message: `${consumed.toFixed(2)} SOL distributed to ${sim.results.length} destinations` };
        },

        addCommitment: (c) => {
          patchData((d) => ({ commitments: [...d.commitments, { ...c, id: uid("c"), createdAt: Date.now() }] }));
          logChange({ title: c.status === "locked" ? "Commitment locked" : "Commitment scheduled", detail: `${c.label} ${c.pct}% for ${c.durationDays} days`, kind: "commitment" });
        },
        cancelCommitment: (id) => patchData((d) => ({ commitments: d.commitments.filter((c) => c.id !== id) })),

        setIntegration: (key, status) => patchData((d) => ({ integrations: { ...d.integrations, [key]: status } })),

        notify: (n) => set((s) => ({ notifications: [{ ...n, id: uid("nt"), time: Date.now(), read: false }, ...s.notifications].slice(0, 30) })),
        markAllRead: () => set((s) => ({ notifications: s.notifications.map((n) => ({ ...n, read: true })) })),
        resetDemo: () =>
          set({
            projects: SEED_PROJECTS,
            activeProjectId: "p_feeos",
            data: seedData(),
            notifications: seedNotifications(),
          }),
      };
    },
    {
      name: "feeos-store",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        theme: s.theme,
        sidebarCollapsed: s.sidebarCollapsed,
        reduceMotion: s.reduceMotion,
        denomination: s.denomination,
        wallet: s.wallet,
        onboarded: s.onboarded,
        projects: s.projects,
        activeProjectId: s.activeProjectId,
        data: s.data,
        notifications: s.notifications,
      }),
    },
  ),
);

export function useProject() {
  const project = useApp((s) => s.projects.find((p) => p.id === s.activeProjectId) ?? s.projects[0]);
  const data = useApp((s) => s.data[s.activeProjectId] ?? s.data[s.projects[0].id]);
  return { project, data };
}

export const mainVault = (d: ProjectData) => d.vaults.find((v) => v.role === "revenue") ?? d.vaults[0];

export function commitmentRemaining(c: Commitment, now = Date.now()) {
  const end = c.startDate + c.durationDays * DAY;
  return { end, remainingDays: Math.max(0, Math.ceil((end - now) / DAY)), active: now >= c.startDate && now < end, upcoming: now < c.startDate };
}

export const solToUsd = (n: number) => n * SOL_PRICE;

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  Bell,
  Search,
  ChevronDown,
  Copy,
  Globe,
  LogOut,
  Menu,
  Moon,
  Sun,
  Wallet,
  ArrowRight,
  Workflow,
  UserRound,
  Vault,
  Receipt,
  CircleCheck,
  Info,
  TriangleExclamationPoint,
  CornerDownLeft,
  ChevronRight,
} from "lucide-react";
import { useApp, useProject } from "@/store/useApp";
import { ALL_NAV, labelFor } from "./nav";
import { Badge, Button, Kbd, MenuItem, MenuLabel, MenuSep, Popover, StatusDot, Tooltip, useCopy, SolanaGlyph } from "../ui";
import { cn, fmt, short, timeAgo } from "@/lib/format";
import { toast } from "@/store/useToast";

function Breadcrumb() {
  const pathname = usePathname();
  const { project } = useProject();
  const label = labelFor(pathname);
  return (
    <div className="flex items-center gap-1.5 text-[13.5px] min-w-0">
      <span className="text-muted truncate hidden sm:inline">{project.name}</span>
      <ChevronRight className="size-3.5 text-faint shrink-0 hidden sm:block" />
      <span className="font-medium text-fg truncate">{label}</span>
    </div>
  );
}

function Notifications() {
  const notifications = useApp((s) => s.notifications);
  const markAllRead = useApp((s) => s.markAllRead);
  const unread = notifications.filter((n) => !n.read).length;
  return (
    <Popover
      align="end"
      width={340}
      trigger={({ toggle }) => (
        <Tooltip content="Notifications" side="bottom">
          <button onClick={toggle} className="press relative size-9 flex items-center justify-center rounded-[11px] text-muted hover:text-fg hover:bg-hover" aria-label="Notifications">
            <Bell className="size-[18px]" />
            {unread > 0 && <span className="absolute top-[7px] right-[8px] size-2 rounded-full bg-orange ring-2 ring-bg" />}
          </button>
        </Tooltip>
      )}
    >
      <div className="flex items-center justify-between px-2.5 pt-1.5 pb-2">
        <span className="text-[13.5px] font-semibold">Notifications</span>
        <button onClick={markAllRead} disabled={!unread} className="text-[12px] text-orange disabled:text-faint font-medium">
          Mark all read
        </button>
      </div>
      <div className="max-h-[360px] overflow-y-auto -mx-1.5 px-1.5">
        {notifications.length === 0 && <div className="text-[13px] text-muted text-center py-8">You’re all caught up.</div>}
        {notifications.map((n) => (
          <div key={n.id} className={cn("flex gap-2.5 px-2.5 py-2.5 rounded-[10px]", !n.read && "bg-orange-soft/50")}>
            <span className={cn("mt-0.5", n.kind === "success" ? "text-pos" : n.kind === "warning" ? "text-warn" : "text-orange")}>
              {n.kind === "success" ? <CircleCheck className="size-4" /> : n.kind === "warning" ? <TriangleExclamationPoint className="size-4" /> : <Info className="size-4" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium truncate">{n.title}</span>
                <span className="text-[11px] text-faint shrink-0">{timeAgo(n.time)}</span>
              </div>
              <p className="text-[12.5px] text-muted leading-snug mt-0.5">{n.body}</p>
            </div>
          </div>
        ))}
      </div>
    </Popover>
  );
}

function WalletMenu() {
  const wallet = useApp((s) => s.wallet);
  const disconnect = useApp((s) => s.disconnectWallet);
  const { project } = useProject();
  const { copy } = useCopy();
  const router = useRouter();
  if (!wallet.connected)
    return (
      <Button variant="primary" size="md" onClick={() => window.dispatchEvent(new CustomEvent("feeos:connect"))}>
        <Wallet className="size-4" />
        <span className="hidden sm:inline">Connect wallet</span>
      </Button>
    );
  return (
    <Popover
      align="end"
      width={260}
      trigger={({ toggle, open }) => (
        <button onClick={toggle} className={cn("press flex items-center gap-2 h-9 pl-1.5 pr-2.5 rounded-[11px] border bg-surface shadow-xs transition-colors", open ? "border-line-strong" : "border-line hover:border-line-strong")}>
          <span className="size-6 rounded-full bg-[conic-gradient(from_200deg,#ffab42,#ff571a,#670f26,#ff7a1a,#ffab42)] shadow-[inset_0_0_0_1.5px_rgba(255,255,255,0.6)]" />
          <span className="mono text-[12.5px] font-medium hidden sm:inline whitespace-nowrap">{short(wallet.address ?? "")}</span>
          <ChevronDown className="size-3.5 text-faint" />
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="px-2.5 pt-2 pb-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] text-muted">{wallet.provider === "Demo" ? "Demo wallet" : wallet.provider}</span>
              <Badge tone="orange">Simulated</Badge>
            </div>
            <div className="mono text-[13px] mt-1">{short(wallet.address ?? "", 6, 6)}</div>
            <div className="text-[12px] text-muted mt-2">
              Balance <span className="mono text-fg">42.18 SOL</span>
            </div>
          </div>
          <MenuSep />
          <MenuItem
            icon={<Copy />}
            onClick={() => {
              copy(wallet.address ?? "", "Wallet address copied");
              close();
            }}
          >
            Copy address
          </MenuItem>
          <MenuItem
            icon={<Globe />}
            onClick={() => {
              close();
              router.push(`/project/${project.slug}`);
            }}
          >
            View public page
          </MenuItem>
          <MenuSep />
          <MenuItem
            icon={<LogOut />}
            danger
            onClick={() => {
              disconnect();
              close();
              toast.info("Wallet disconnected", "Connect again to manage projects.");
            }}
          >
            Disconnect
          </MenuItem>
        </>
      )}
    </Popover>
  );
}

type Cmd = { id: string; label: string; hint?: string; group: string; icon: React.ReactNode; run: () => void };

function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const { data, project } = useProject();
  const setTheme = useApp((s) => s.setTheme);
  const theme = useApp((s) => s.theme);
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) {
      setQ("");
      setIdx(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const cmds = useMemo<Cmd[]>(() => {
    const go = (href: string) => () => {
      router.push(href);
      onClose();
    };
    return [
      ...ALL_NAV.map((n) => ({ id: "nav" + n.href, label: n.label, group: "Pages", icon: <n.icon className="size-4" />, run: go(n.href) })),
      { id: "pub", label: `${project.name} public page`, group: "Pages", icon: <Globe className="size-4" />, run: go(`/project/${project.slug}`) },
      ...data.workflows.map((w) => ({ id: w.id, label: w.name, hint: w.status === "active" ? "Active" : "Draft", group: "Workflows", icon: <Workflow className="size-4" />, run: go(`/flow-studio?wf=${w.id}`) })),
      ...data.vaults.map((v) => ({ id: v.id, label: v.name, hint: `${fmt(v.balance)} ${v.token}`, group: "Vaults", icon: <Vault className="size-4" />, run: go(`/vaults#${v.id}`) })),
      ...data.recipients.map((r) => ({ id: r.id, label: r.name, hint: short(r.address), group: "Recipients", icon: <UserRound className="size-4" />, run: go(`/recipients`) })),
      ...data.transactions.slice(0, 40).map((t) => ({ id: t.id, label: t.label, hint: `${fmt(t.amount, 2, { sign: true })} ${t.token} · ${short(t.signature, 4, 4)}`, group: "Transactions", icon: <Receipt className="size-4" />, run: go(`/transactions?tx=${t.id}`) })),
      {
        id: "theme",
        label: theme === "dark" ? "Switch to light mode" : "Switch to dark mode",
        group: "Actions",
        icon: theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />,
        run: () => {
          setTheme(theme === "dark" ? "light" : "dark");
          onClose();
        },
      },
      { id: "sim", label: "Simulate distribution", group: "Actions", icon: <ArrowRight className="size-4" />, run: go("/flow-studio?simulate=1") },
    ];
  }, [data, project, router, onClose, setTheme, theme]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s ? cmds.filter((c) => (c.label + " " + (c.hint ?? "") + " " + c.group).toLowerCase().includes(s)) : cmds.filter((c) => c.group !== "Transactions");
    return list.slice(0, 40);
  }, [q, cmds]);

  useEffect(() => setIdx(0), [q]);

  const groups = useMemo(() => {
    const g: Record<string, Cmd[]> = {};
    filtered.forEach((c) => (g[c.group] ??= []).push(c));
    return g;
  }, [filtered]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[120] flex items-start justify-center pt-[12vh] px-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
          <div className="absolute inset-0 bg-black/20 backdrop-blur-[2px]" onClick={onClose} />
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 500, damping: 36 }}
            className="relative w-full max-w-[600px] bg-surface border border-line rounded-[20px] shadow-lg overflow-hidden"
          >
            <div className="flex items-center gap-3 px-4 h-14 border-b border-line">
              <Search className="size-[18px] text-muted" />
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setIdx((i) => Math.min(filtered.length - 1, i + 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setIdx((i) => Math.max(0, i - 1));
                  } else if (e.key === "Enter") {
                    filtered[idx]?.run();
                  } else if (e.key === "Escape") onClose();
                }}
                placeholder="Search pages, workflows, vaults, transactions…"
                className="flex-1 bg-transparent outline-none text-[15px] placeholder:text-faint"
              />
              <Kbd>esc</Kbd>
            </div>
            <div className="max-h-[400px] overflow-y-auto p-2">
              {filtered.length === 0 && <div className="py-10 text-center text-[13px] text-muted">No results for “{q}”</div>}
              {Object.entries(groups).map(([g, items]) => (
                <div key={g} className="mb-1">
                  <div className="px-2.5 pt-2 pb-1 text-[11px] font-medium uppercase tracking-[0.06em] text-faint">{g}</div>
                  {items.map((c) => {
                    const i = filtered.indexOf(c);
                    return (
                      <button
                        key={c.id}
                        onMouseMove={() => setIdx(i)}
                        onClick={c.run}
                        className={cn("w-full flex items-center gap-3 h-10 px-2.5 rounded-[10px] text-left text-[13.5px]", i === idx ? "bg-hover text-fg" : "text-fg-2")}
                      >
                        <span className={cn(i === idx ? "text-orange" : "text-muted")}>{c.icon}</span>
                        <span className="flex-1 truncate">{c.label}</span>
                        {c.hint && <span className="mono text-[11.5px] text-faint">{c.hint}</span>}
                        {i === idx && <CornerDownLeft className="size-3.5 text-faint" />}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Topbar({ onMenu }: { onMenu: () => void }) {
  const [cmdOpen, setCmdOpen] = useState(false);
  const theme = useApp((s) => s.theme);
  const setTheme = useApp((s) => s.setTheme);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
      if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement).tagName)) {
        e.preventDefault();
        setCmdOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <header className="h-[60px] flex items-center gap-3 px-4 md:px-6 bg-bg/80 backdrop-blur-xl border-b border-line">
        <button onClick={onMenu} className="md:hidden press p-2 -ml-2 rounded-lg text-muted hover:bg-hover" aria-label="Open menu">
          <Menu className="size-5" />
        </button>
        <Breadcrumb />
        <div className="flex-1" />
        <button
          onClick={() => setCmdOpen(true)}
          className="press hidden lg:flex items-center gap-2 h-9 w-[260px] px-3 rounded-[11px] border border-line bg-surface text-[13px] text-faint hover:border-line-strong shadow-xs"
        >
          <Search className="size-4" />
          <span className="flex-1 text-left">Search</span>
          <Kbd>⌘</Kbd>
          <Kbd>K</Kbd>
        </button>
        <button onClick={() => setCmdOpen(true)} className="lg:hidden press size-9 flex items-center justify-center rounded-[11px] text-muted hover:bg-hover" aria-label="Search">
          <Search className="size-[18px]" />
        </button>
        <Tooltip content="Simulated Solana network · slot 312,884,019" side="bottom">
          <span className="hidden xl:inline-flex items-center gap-2 h-9 px-3 rounded-[11px] text-[12.5px] text-fg-2 border border-line bg-surface shadow-xs">
            <SolanaGlyph className="size-3.5" />
            Solana
            <StatusDot tone="pos" pulse />
          </span>
        </Tooltip>
        <Tooltip content={theme === "dark" ? "Light mode" : "Dark mode"} side="bottom">
          <button onClick={() => setTheme(theme === "dark" ? "light" : "dark")} className="press size-9 flex items-center justify-center rounded-[11px] text-muted hover:text-fg hover:bg-hover" aria-label="Toggle theme">
            {theme === "dark" ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
          </button>
        </Tooltip>
        <Notifications />
        <WalletMenu />
      </header>
      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
    </>
  );
}

export { Link };

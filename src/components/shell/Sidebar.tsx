"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { Check, ChevronsUpDown, PanelLeft, Plus, LogOut, Wallet } from "lucide-react";
import { useState } from "react";
import { NAV, NAV_BOTTOM, type NavItem } from "./nav";
import { useApp, useProject } from "@/store/useApp";
import { LogoMark, MenuItem, MenuLabel, MenuSep, Popover, StatusDot, TokenAvatar, Tooltip, Modal, Button, Field, Input } from "../ui";
import { cn, short } from "@/lib/format";
import { toast } from "@/store/useToast";

function NavLink({ item, collapsed, onNavigate }: { item: NavItem; collapsed: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const active = item.href === "/app" ? pathname === "/app" : pathname.startsWith(item.href);
  const Icon = item.icon;
  const link = (
    <Link
      href={item.href}
      onClick={onNavigate}
      className={cn(
        "group relative flex items-center gap-2.5 h-[34px] rounded-[10px] text-[13.5px] font-medium transition-colors",
        collapsed ? "justify-center w-[38px] mx-auto" : "px-2.5",
        active ? "text-orange-deep dark:text-orange-bright" : "text-fg-2 hover:text-fg hover:bg-hover",
      )}
    >
      {active && (
        <motion.span
          layoutId="nav-active"
          className="absolute inset-0 rounded-[10px] bg-orange-soft border border-orange/10"
          transition={{ type: "spring", stiffness: 500, damping: 40 }}
        />
      )}
      <Icon className={cn("relative size-[17px] shrink-0 transition-colors", active ? "text-orange" : "text-muted group-hover:text-fg-2")} strokeWidth={1.9} />
      {!collapsed && <span className="relative truncate">{item.label}</span>}
    </Link>
  );
  return collapsed ? (
    <Tooltip content={item.label} side="right" className="w-full">
      {link}
    </Tooltip>
  ) : (
    link
  );
}

export function ProjectSwitcher({ collapsed }: { collapsed: boolean }) {
  const { project } = useProject();
  const projects = useApp((s) => s.projects);
  const switchProject = useApp((s) => s.switchProject);
  const createProject = useApp((s) => s.createProject);
  const [newOpen, setNewOpen] = useState(false);
  const [name, setName] = useState("");
  const [ticker, setTicker] = useState("");
  const router = useRouter();

  return (
    <>
      <Popover
        width={250}
        trigger={({ toggle, open }) => (
          <button
            onClick={toggle}
            className={cn(
              "press w-full flex items-center gap-2.5 rounded-[12px] border transition-colors",
              collapsed ? "justify-center p-1.5 border-transparent hover:bg-hover" : "p-2 pr-2.5 bg-surface border-line hover:border-line-strong shadow-xs",
              open && "border-line-strong",
            )}
            aria-label="Switch project"
          >
            <TokenAvatar name={project.name} hue={project.hue} size={collapsed ? 28 : 30} isFeeOS={project.id === "p_feeos"} />
            {!collapsed && (
              <>
                <span className="flex-1 min-w-0 text-left">
                  <span className="block text-[13.5px] font-semibold truncate leading-tight">{project.name}</span>
                  <span className="block mono text-[11.5px] text-muted leading-tight mt-0.5">${project.ticker}</span>
                </span>
                <ChevronsUpDown className="size-3.5 text-faint" />
              </>
            )}
          </button>
        )}
      >
        {(close) => (
          <>
            <MenuLabel>Managed projects</MenuLabel>
            {projects.map((p) => (
              <MenuItem
                key={p.id}
                onClick={() => {
                  switchProject(p.id);
                  close();
                  toast.info(`Switched to ${p.name}`, `$${p.ticker} workspace loaded`);
                }}
                icon={<TokenAvatar name={p.name} hue={p.hue} size={20} isFeeOS={p.id === "p_feeos"} />}
                right={p.id === project.id ? <Check className="size-3.5 text-orange" /> : <span className="mono text-[11px] text-faint">${p.ticker}</span>}
              >
                {p.name}
              </MenuItem>
            ))}
            <MenuSep />
            <MenuItem
              icon={<Plus />}
              onClick={() => {
                close();
                setNewOpen(true);
              }}
            >
              Add project
            </MenuItem>
          </>
        )}
      </Popover>
      <Modal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title="Add a project"
        subtitle="Register a token you created. It starts with an empty vault and a draft workflow."
        width={460}
        footer={
          <>
            <Button variant="ghost" onClick={() => setNewOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!name.trim() || !ticker.trim()}
              onClick={() => {
                createProject({ name: name.trim(), ticker: ticker.trim(), templateId: "basic", sources: ["Pump.fun"] });
                setNewOpen(false);
                setName("");
                setTicker("");
                toast.success("Project created", "Your first workflow is ready in Flow Studio.");
                router.push("/flow-studio");
              }}
            >
              Create project
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-[1fr_140px] gap-3">
          <Field label="Project name">
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Nova" maxLength={28} />
          </Field>
          <Field label="Ticker">
            <Input value={ticker} onChange={(e) => setTicker(e.target.value.toUpperCase())} prefix="$" placeholder="NOVA" mono maxLength={8} />
          </Field>
        </div>
      </Modal>
    </>
  );
}

export function WalletProfile({ collapsed }: { collapsed: boolean }) {
  const wallet = useApp((s) => s.wallet);
  const disconnect = useApp((s) => s.disconnectWallet);
  if (!wallet.connected)
    return (
      <button
        onClick={() => window.dispatchEvent(new CustomEvent("feeos:connect"))}
        className={cn("press w-full flex items-center gap-2.5 rounded-[12px] text-[13px] font-medium text-fg-2 hover:bg-hover", collapsed ? "justify-center p-2" : "px-2.5 h-10")}
      >
        <Wallet className="size-4 text-muted" />
        {!collapsed && "Connect wallet"}
      </button>
    );
  return (
    <Popover
      side="top"
      width={230}
      trigger={({ toggle }) => (
        <button onClick={toggle} className={cn("press w-full flex items-center gap-2.5 rounded-[12px] hover:bg-hover transition-colors", collapsed ? "justify-center p-1.5" : "p-1.5 pr-2")}>
          <span className="relative size-8 rounded-full shrink-0 bg-[conic-gradient(from_200deg,#ffab42,#ff571a,#670f26,#ff7a1a,#ffab42)] shadow-[inset_0_0_0_2px_rgba(255,255,255,0.6)]">
            <span className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full bg-pos ring-2 ring-bg" />
          </span>
          {!collapsed && (
            <span className="flex-1 min-w-0 text-left">
              <span className="block text-[13px] font-medium leading-tight">{wallet.provider === "Demo" ? "Demo wallet" : wallet.provider}</span>
              <span className="block mono text-[11.5px] text-muted leading-tight mt-0.5">{short(wallet.address ?? "")}</span>
            </span>
          )}
        </button>
      )}
    >
      {(close) => (
        <>
          <MenuLabel>Connected · simulated</MenuLabel>
          <MenuItem
            icon={<LogOut />}
            danger
            onClick={() => {
              disconnect();
              close();
              toast.info("Wallet disconnected");
            }}
          >
            Disconnect
          </MenuItem>
        </>
      )}
    </Popover>
  );
}

export function Sidebar({ mobileOpen, onClose, collapsed, onToggle: toggle }: { mobileOpen: boolean; onClose: () => void; collapsed: boolean; onToggle: () => void }) {

  const content = (isMobile: boolean) => {
    const c = isMobile ? false : collapsed;
    return (
      <div className="flex flex-col h-full">
        <div className={cn("flex items-center h-[60px] shrink-0", c ? "justify-center px-2" : "px-4 justify-between")}>
          <Link href="/app" className="flex items-center gap-2" onClick={isMobile ? onClose : undefined}>
            <LogoMark size={28} />
            {!c && <span className="text-[19px] font-bold tracking-[-0.045em]">feeOS</span>}
          </Link>
          {!c && !isMobile && (
            <Tooltip content="Collapse sidebar" side="bottom">
              <button onClick={toggle} className="press p-1.5 rounded-lg text-faint hover:text-fg hover:bg-hover" aria-label="Collapse sidebar">
                <PanelLeft className="size-4" />
              </button>
            </Tooltip>
          )}
        </div>
        <div className={cn("px-3 pb-2", c && "px-2")}>
          <ProjectSwitcher collapsed={c} />
        </div>
        <nav className="flex-1 overflow-y-auto px-3 pb-3">
          {NAV.map((g) => (
            <div key={g.group} className="mt-4 first:mt-3">
              {!c ? <div className="px-2.5 mb-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-faint">{g.group}</div> : <div className="mx-auto mb-2 w-5 h-px bg-line" />}
              <div className="space-y-0.5">
                {g.items.map((it) => (
                  <NavLink key={it.href} item={it} collapsed={c} onNavigate={isMobile ? onClose : undefined} />
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div className="px-3 pb-3 pt-2 border-t border-line space-y-0.5">
          {NAV_BOTTOM.map((it) => (
            <NavLink key={it.href} item={it} collapsed={c} onNavigate={isMobile ? onClose : undefined} />
          ))}
          <div className={cn("flex items-center gap-2 h-[34px] text-[12.5px] text-muted", c ? "justify-center" : "px-2.5")}>
            <StatusDot tone="pos" pulse />
            {!c && (
              <span className="flex-1 flex items-center justify-between">
                <span>Solana · Demo</span>
                <span className="mono text-[11px] text-faint">99.9%</span>
              </span>
            )}
          </div>
          {c && (
            <Tooltip content="Expand sidebar" side="right" className="w-full">
              <button onClick={toggle} className="press mx-auto flex items-center justify-center w-[38px] h-[34px] rounded-[10px] text-muted hover:text-fg hover:bg-hover" aria-label="Expand sidebar">
                <PanelLeft className="size-4 rotate-180" />
              </button>
            </Tooltip>
          )}
          <div className="pt-1">
            <WalletProfile collapsed={c} />
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      <motion.aside
        className="hidden md:block fixed left-0 top-0 bottom-0 z-30 border-r border-line bg-bg"
        animate={{ width: collapsed ? 68 : 232 }}
        initial={false}
        transition={{ type: "spring", stiffness: 420, damping: 40 }}
      >
        {content(false)}
      </motion.aside>
      {/* mobile drawer */}
      <motion.div className={cn("md:hidden fixed inset-0 z-40", mobileOpen ? "pointer-events-auto" : "pointer-events-none")} initial={false} animate={{ opacity: mobileOpen ? 1 : 0 }}>
        <div className="absolute inset-0 bg-black/25" onClick={onClose} />
        <motion.aside className="absolute left-0 top-0 bottom-0 w-[260px] bg-bg border-r border-line" initial={false} animate={{ x: mobileOpen ? 0 : -270 }} transition={{ type: "spring", stiffness: 420, damping: 40 }}>
          {content(true)}
        </motion.aside>
      </motion.div>
    </>
  );
}

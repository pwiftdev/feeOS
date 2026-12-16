"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { ArrowRight, PanelLeft, LogOut, Wallet } from "lucide-react";
import { useSetup } from "@/components/feeos/useSetup";
import { NAV, NAV_BOTTOM, type NavItem } from "./nav";
import { useSession } from "@/components/session/Session";
import { LogoMark, MenuItem, MenuLabel, Popover, StatusDot, TokenAvatar, Tooltip } from "../ui";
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

export function CoinBadge({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const { flow, session } = useSession();
  const setup = useSetup();
  if (!session) return null;
  const name = flow ? flow.name || "Your coin" : "No coin yet";
  const complete = setup.ready && !setup.current;
  const pct = (setup.done / setup.total) * 100;
  const href = setup.current?.href ?? "/app";
  const ring = (
    <span className="relative shrink-0">
      <TokenAvatar name={flow?.symbol || name} hue={hueFor(flow?.mint ?? "")} size={collapsed ? 28 : 30} />
      {setup.ready && (
        <svg className="absolute -inset-[3px] -rotate-90" viewBox="0 0 36 36" aria-hidden>
          <circle cx="18" cy="18" r="16.5" fill="none" stroke="currentColor" strokeWidth="2" className="text-line" />
          <motion.circle
            cx="18" cy="18" r="16.5" fill="none" strokeWidth="2" strokeLinecap="round"
            className={complete ? "stroke-pos" : "stroke-orange"}
            strokeDasharray={2 * Math.PI * 16.5}
            initial={false}
            animate={{ strokeDashoffset: 2 * Math.PI * 16.5 * (1 - pct / 100) }}
            transition={{ duration: 0.6, ease: [0.2, 0.8, 0.2, 1] }}
          />
        </svg>
      )}
    </span>
  );
  if (collapsed)
    return (
      <Tooltip content={complete ? `${name} · automated` : setup.current ? `Next: ${setup.current.next}` : name} side="right" className="w-full">
        <Link href={href} onClick={onNavigate} className="press w-full flex justify-center p-1.5 rounded-[12px] hover:bg-hover">{ring}</Link>
      </Tooltip>
    );
  return (
    <Link
      href={href}
      onClick={onNavigate}
      className="press group block rounded-[14px] border border-line bg-surface p-2.5 shadow-xs transition-colors hover:border-line-strong"
    >
      <span className="flex items-center gap-2.5">
        {ring}
        <span className="flex-1 min-w-0 text-left">
          <span className="block text-[13.5px] font-semibold truncate leading-tight">{name}</span>
          <span className="block mono text-[11.5px] text-muted leading-tight mt-0.5">
            {flow ? (flow.symbol ? `$${flow.symbol}` : short(flow.mint)) : "Let's set it up"}
          </span>
        </span>
      </span>
      {setup.ready && (
        <span className="mt-2.5 block border-t border-line pt-2">
          {complete ? (
            <span className="flex items-center gap-1.5 text-[12px] font-medium text-pos">
              <StatusDot tone="pos" pulse /> Automated · runs on its own
            </span>
          ) : (
            <>
              <span className="flex items-center justify-between text-[11px] font-medium uppercase tracking-[0.06em] text-faint">
                <span>Setup</span>
                <span>{setup.done}/{setup.total}</span>
              </span>
              <span className="mt-1 flex items-center gap-1 text-[12.5px] font-medium text-fg-2 group-hover:text-orange">
                <span className="truncate">{setup.current?.next}</span>
                <ArrowRight className="size-3.5 shrink-0 transition-transform group-hover:translate-x-0.5" />
              </span>
            </>
          )}
        </span>
      )}
    </Link>
  );
}

function hueFor(text: string) {
  let h = 0;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

export function WalletProfile({ collapsed }: { collapsed: boolean }) {
  const { session, wallet, account, openConnect, signOut } = useSession();
  if (!session)
    return (
      <button
        onClick={openConnect}
        className={cn("press w-full flex items-center gap-2.5 rounded-[12px] text-[13px] font-medium text-fg-2 hover:bg-hover", collapsed ? "justify-center p-2" : "px-2.5 h-10")}
      >
        <Wallet className="size-4 text-muted" />
        {!collapsed && "Connect wallet"}
      </button>
    );
  const live = !!wallet && account?.address === session.wallet;
  return (
    <Popover
      side="top"
      width={240}
      trigger={({ toggle }) => (
        <button onClick={toggle} className={cn("press w-full flex items-center gap-2.5 rounded-[12px] hover:bg-hover transition-colors", collapsed ? "justify-center p-1.5" : "p-1.5 pr-2")}>
          {wallet ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={wallet.icon} alt="" className="size-8 rounded-full shrink-0" />
          ) : (
            <span className="size-8 rounded-full shrink-0 bg-[conic-gradient(from_200deg,#ffab42,#ff571a,#670f26,#ff7a1a,#ffab42)]" />
          )}
          {!collapsed && (
            <span className="flex-1 min-w-0 text-left">
              <span className="block text-[13px] font-medium leading-tight">{wallet?.name ?? "Signed in"}</span>
              <span className="block mono text-[11.5px] text-muted leading-tight mt-0.5">{short(session.wallet)}</span>
            </span>
          )}
        </button>
      )}
    >
      {(close) => (
        <>
          <MenuLabel>{live ? "Connected · mainnet" : "Signed in · wallet locked"}</MenuLabel>
          {!live && (
            <MenuItem icon={<Wallet />} onClick={() => { close(); openConnect(); }}>
              Reconnect wallet
            </MenuItem>
          )}
          <MenuItem
            icon={<LogOut />}
            danger
            onClick={() => {
              close();
              void signOut().then(() => toast.info("Signed out"));
            }}
          >
            Sign out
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
          <CoinBadge collapsed={c} onNavigate={isMobile ? onClose : undefined} />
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
                <span>Solana mainnet</span>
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

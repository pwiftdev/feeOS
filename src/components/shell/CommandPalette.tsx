"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { create } from "zustand";
import { ArrowRight, BookOpen, Copy, CornerDownLeft, LogOut, Map, Moon, Search, Sun, Wallet, type LucideIcon } from "lucide-react";
import { ALL_NAV } from "./nav";
import { useSession } from "@/components/session/Session";
import { useApp } from "@/store/useApp";
import { toast } from "@/store/useToast";
import { cn } from "@/lib/format";
import { Kbd } from "../ui";

export const usePalette = create<{ open: boolean; set: (open: boolean) => void }>((set) => ({
  open: false,
  set: (open) => set({ open }),
}));

interface Command {
  id: string;
  label: string;
  hint?: string;
  group: "Go to" | "Actions" | "Learn";
  icon: LucideIcon;
  keywords?: string;
  run: () => void;
}

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export function PaletteHint() {
  const [mac, setMac] = useState(true);
  useEffect(() => setMac(isMac()), []);
  return <Kbd>{mac ? "⌘K" : "Ctrl K"}</Kbd>;
}

export function CommandPalette() {
  const open = usePalette((s) => s.open);
  const setOpen = usePalette((s) => s.set);
  const router = useRouter();
  const theme = useApp((s) => s.theme);
  const setTheme = useApp((s) => s.setTheme);
  const { session, openConnect, signOut } = useSession();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [mounted, setMounted] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!usePalette.getState().open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    const t = window.setTimeout(() => input.current?.focus(), 20);
    return () => window.clearTimeout(t);
  }, [open]);

  const commands = useMemo<Command[]>(() => {
    const go = (href: string) => () => router.push(href);
    const nav: Command[] = ALL_NAV.map((item) => ({ id: item.href, label: item.label, group: "Go to", icon: item.icon, run: go(item.href) }));
    const actions: Command[] = [
      session
        ? {
            id: "copy",
            label: "Copy my wallet address",
            group: "Actions",
            icon: Copy,
            keywords: "clipboard address",
            run: () => void navigator.clipboard?.writeText(session.wallet).then(() => toast.success("Wallet address copied")),
          }
        : { id: "connect", label: "Connect wallet", group: "Actions", icon: Wallet, keywords: "sign in login phantom solflare", run: openConnect },
      {
        id: "theme",
        label: theme === "dark" ? "Switch to light mode" : "Switch to dark mode",
        group: "Actions",
        icon: theme === "dark" ? Sun : Moon,
        keywords: "theme appearance",
        run: () => setTheme(theme === "dark" ? "light" : "dark"),
      },
      ...(session
        ? [{ id: "signout", label: "Sign out", group: "Actions" as const, icon: LogOut, keywords: "log out disconnect", run: () => void signOut().then(() => toast.info("Signed out")) }]
        : []),
    ];
    const learn: Command[] = [
      { id: "docs", label: "How feeOS works", group: "Learn", icon: BookOpen, keywords: "docs help guide", run: go("/docs") },
      { id: "roadmap", label: "Roadmap", group: "Learn", icon: Map, keywords: "plans build in public", run: go("/roadmap") },
      { id: "risk", label: "Risk disclosure", group: "Learn", icon: BookOpen, keywords: "legal terms privacy audit", run: go("/risk") },
    ];
    return [...nav, ...actions, ...learn];
  }, [router, session, openConnect, signOut, theme, setTheme]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((c) => `${c.label} ${c.keywords ?? ""} ${c.group}`.toLowerCase().includes(q));
  }, [commands, query]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const run = (command: Command | undefined) => {
    if (!command) return;
    setOpen(false);
    command.run();
  };

  if (!mounted) return null;
  let index = -1;
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[110] flex items-start justify-center p-4 pt-[12vh]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
          <div className="absolute inset-0 bg-[rgba(17,17,17,0.22)] backdrop-blur-[2px] dark:bg-[rgba(0,0,0,0.55)]" onClick={() => setOpen(false)} />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            className="relative w-full max-w-[560px] overflow-hidden rounded-[20px] border border-line bg-surface shadow-lg"
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 520, damping: 38 }}
          >
            <div className="flex items-center gap-2.5 border-b border-line px-4">
              <Search className="size-4 shrink-0 text-muted" />
              <input
                ref={input}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
                  else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
                  else if (e.key === "Enter") { e.preventDefault(); run(results[active]); }
                  else if (e.key === "Escape") setOpen(false);
                }}
                placeholder="Search pages and actions…"
                aria-label="Search pages and actions"
                className="h-[52px] flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
              />
              <Kbd>Esc</Kbd>
            </div>
            <div ref={list} className="max-h-[min(420px,60vh)] overflow-y-auto p-2" role="listbox">
              {!results.length && <p className="px-3 py-8 text-center text-[13px] text-muted">Nothing matches “{query}”.</p>}
              {(["Go to", "Actions", "Learn"] as const).map((group) => {
                const items = results.filter((c) => c.group === group);
                if (!items.length) return null;
                return (
                  <div key={group} className="mb-1">
                    <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium uppercase tracking-[0.08em] text-faint">{group}</div>
                    {items.map((c) => {
                      index++;
                      const i = index;
                      const Icon = c.icon;
                      return (
                        <button
                          key={c.id}
                          data-index={i}
                          role="option"
                          aria-selected={i === active}
                          onMouseMove={() => setActive(i)}
                          onClick={() => run(c)}
                          className={cn("flex w-full items-center gap-3 rounded-[10px] px-2.5 py-2 text-left text-[13.5px] transition-colors", i === active ? "bg-orange-soft text-fg" : "text-fg-2")}
                        >
                          <Icon className={cn("size-4 shrink-0", i === active ? "text-orange" : "text-muted")} strokeWidth={1.9} />
                          <span className="flex-1 truncate">{c.label}</span>
                          {i === active && (c.group === "Go to" ? <ArrowRight className="size-3.5 text-orange" /> : <CornerDownLeft className="size-3.5 text-orange" />)}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
            <div className="flex items-center gap-3 border-t border-line bg-surface-2 px-4 py-2 text-[11.5px] text-muted">
              <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> to move</span>
              <span className="flex items-center gap-1"><Kbd>↵</Kbd> to open</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

"use client";

import { usePathname } from "next/navigation";
import { ChevronRight, Menu, Moon, Search, Sun, Wallet } from "lucide-react";
import { PaletteHint, usePalette } from "./CommandPalette";
import { toast } from "@/store/useToast";
import { useApp } from "@/store/useApp";
import { useSession } from "@/components/session/Session";
import { labelFor } from "./nav";
import { Button, Tooltip } from "../ui";
import { short } from "@/lib/format";

export function Topbar({ onMenu }: { onMenu: () => void }) {
  const pathname = usePathname();
  const theme = useApp((s) => s.theme);
  const setTheme = useApp((s) => s.setTheme);
  const { session, flow, openConnect, loading } = useSession();
  return (
    <header className="h-[60px] flex items-center gap-3 px-4 md:px-8 border-b border-line bg-bg/85 backdrop-blur-md">
      <button onClick={onMenu} className="md:hidden press p-2 -ml-2 rounded-lg text-muted hover:text-fg hover:bg-hover" aria-label="Open menu">
        <Menu className="size-5" />
      </button>
      <div className="flex items-center gap-1.5 text-[13.5px] min-w-0 flex-1">
        {flow && (
          <>
            <span className="text-muted truncate hidden sm:inline">{flow.name || short(flow.mint)}</span>
            <ChevronRight className="size-3.5 text-faint shrink-0 hidden sm:block" />
          </>
        )}
        <span className="font-medium text-fg truncate">{labelFor(pathname)}</span>
      </div>
      <button
        onClick={() => usePalette.getState().set(true)}
        className="press hidden md:inline-flex items-center gap-2 h-9 w-[220px] pl-3 pr-1.5 rounded-[11px] border border-line bg-surface text-[13px] text-faint hover:border-line-strong hover:text-muted transition-colors"
        aria-label="Search pages and actions"
      >
        <Search className="size-3.5" />
        <span className="flex-1 text-left">Jump to…</span>
        <PaletteHint />
      </button>
      <button
        onClick={() => usePalette.getState().set(true)}
        className="md:hidden press size-9 flex items-center justify-center rounded-[11px] text-muted hover:text-fg hover:bg-hover"
        aria-label="Search pages and actions"
      >
        <Search className="size-[18px]" />
      </button>
      <Tooltip content={theme === "dark" ? "Light mode" : "Dark mode"} side="bottom">
        <button
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          className="press size-9 flex items-center justify-center rounded-[11px] text-muted hover:text-fg hover:bg-hover"
          aria-label="Toggle theme"
        >
          {theme === "dark" ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
        </button>
      </Tooltip>
      {!loading && !session && (
        <Button variant="primary" size="sm" onClick={openConnect}>
          <Wallet className="size-3.5" /> Connect wallet
        </Button>
      )}
      {session && (
        <Tooltip content="Copy wallet address" side="bottom">
          <button
            onClick={() => void navigator.clipboard?.writeText(session.wallet).then(() => toast.success("Wallet address copied"))}
            className="press hidden sm:inline-flex items-center gap-2 h-9 px-3 rounded-[11px] border border-line text-[12.5px] mono text-fg-2 hover:border-line-strong hover:text-fg transition-colors"
          >
            <span className="size-1.5 rounded-full bg-pos" /> {short(session.wallet)}
          </button>
        </Tooltip>
      )}
    </header>
  );
}

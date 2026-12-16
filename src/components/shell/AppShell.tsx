"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { useApp } from "@/store/useApp";
import { cn } from "@/lib/format";
import { ConnectModal } from "@/components/session/ConnectModal";
import { CommandPalette } from "./CommandPalette";

export function AppShell({ children }: { children: React.ReactNode }) {
  const storedCollapsed = useApp((s) => s.sidebarCollapsed);
  const toggleStored = useApp((s) => s.toggleSidebar);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [studioExpanded, setStudioExpanded] = useState(false);
  const pathname = usePathname();
  // Flow Studio runs full-bleed in focus mode: the sidebar collapses to give the canvas room.
  const fullBleed = pathname === "/flow";
  const collapsed = fullBleed ? !studioExpanded : storedCollapsed;
  const toggle = () => (fullBleed ? setStudioExpanded((v) => !v) : toggleStored());

  return (
    <div className="min-h-screen">
      <Sidebar mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} collapsed={collapsed} onToggle={toggle} />
      <motion.div
        className={cn("min-h-dvh flex flex-col", fullBleed && "md:h-dvh", collapsed ? "md:pl-[68px]" : "md:pl-[232px]")}
        style={{ transition: "padding 320ms cubic-bezier(0.2,0.8,0.2,1)" }}
      >
        <div className="sticky top-0 z-20">
          <Topbar onMenu={() => setMobileOpen(true)} />
        </div>
        <main className={cn("flex-1 min-w-0", fullBleed ? "md:min-h-0" : "px-4 md:px-8 py-7 max-w-[1240px] w-full mx-auto")}>{children}</main>
      </motion.div>
      <ConnectModal />
      <CommandPalette />
    </div>
  );
}

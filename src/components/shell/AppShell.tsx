"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { OnboardingModal, WalletConnectModal } from "./Onboarding";
import { useApp } from "@/store/useApp";
import { cn } from "@/lib/format";

export function AppShell({ children }: { children: React.ReactNode }) {
  const storedCollapsed = useApp((s) => s.sidebarCollapsed);
  const toggleStored = useApp((s) => s.toggleSidebar);
  const [studioExpanded, setStudioExpanded] = useState(false);
  const connected = useApp((s) => s.wallet.connected);
  const onboarded = useApp((s) => s.onboarded);
  const complete = useApp((s) => s.completeOnboarding);
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [onboardOpen, setOnboardOpen] = useState(false);
  const fullBleed = pathname.startsWith("/flow-studio");
  // Flow Studio runs in focus mode: the sidebar collapses to give the canvas room.
  const collapsed = fullBleed ? !studioExpanded : storedCollapsed;
  const onToggleSidebar = () =>
    fullBleed ? setStudioExpanded((v) => !v) : toggleStored();

  useEffect(() => {
    if (!connected) setConnectOpen(true);
    else if (!onboarded) setOnboardOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const open = () => setConnectOpen(true);
    const onboard = () => setOnboardOpen(true);
    window.addEventListener("feeos:connect", open);
    window.addEventListener("feeos:onboard", onboard);
    return () => {
      window.removeEventListener("feeos:connect", open);
      window.removeEventListener("feeos:onboard", onboard);
    };
  }, []);

  return (
    <div className="min-h-screen">
      <Sidebar
        mobileOpen={mobileOpen}
        onClose={() => setMobileOpen(false)}
        collapsed={collapsed}
        onToggle={onToggleSidebar}
      />
      <motion.div
        className={cn(
          "min-h-dvh flex flex-col",
          fullBleed && "h-dvh",
          collapsed ? "md:pl-[68px]" : "md:pl-[232px]",
        )}
        style={{ transition: "padding 320ms cubic-bezier(0.2,0.8,0.2,1)" }}
      >
        <div className="sticky top-0 z-20">
          <p className="border-b border-orange/20 bg-orange-soft dark:bg-bg px-4 py-2 text-center text-[13px] leading-5 text-orange-deep dark:text-orange-bright">
            <strong className="font-semibold">Demo mode.</strong> Wallets,
            balances, and transactions are simulated.
          </p>
          <Topbar onMenu={() => setMobileOpen(true)} />
        </div>
        <main
          className={cn(
            "flex-1 min-w-0",
            fullBleed
              ? "min-h-0"
              : "px-4 md:px-8 py-7 max-w-[1440px] w-full mx-auto",
          )}
        >
          {children}
        </main>
      </motion.div>
      <WalletConnectModal
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        onConnected={(demo) => {
          setConnectOpen(false);
          if (demo) complete();
          else if (!useApp.getState().onboarded)
            setTimeout(() => setOnboardOpen(true), 250);
        }}
      />
      <OnboardingModal
        open={onboardOpen}
        onClose={() => {
          setOnboardOpen(false);
          complete();
        }}
      />
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { MotionConfig } from "framer-motion";
import { useApp } from "@/store/useApp";
import { Toaster } from "./Toaster";
import { LogoMark } from "./ui";

/** Waits for saved display preferences before rendering app screens. */
export function HydrationGate({ children }: { children: React.ReactNode }) {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    if (useApp.persist.hasHydrated()) setHydrated(true);
    const unsub = useApp.persist.onFinishHydration(() => setHydrated(true));
    return unsub;
  }, []);
  if (hydrated) return <>{children}</>;
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-bg">
      <LogoMark size={44} className="opacity-90 animate-pulse" />
    </div>
  );
}

export function Providers({ children }: { children: React.ReactNode }) {
  const theme = useApp((s) => s.theme);
  const reduceMotion = useApp((s) => s.reduceMotion);
  const pathname = usePathname();
  const isLanding = pathname === "/";

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark" && !isLanding);
  }, [theme, isLanding]);
  useEffect(() => {
    document.documentElement.classList.toggle("reduce-motion", reduceMotion);
  }, [reduceMotion]);

  return (
    <MotionConfig reducedMotion={reduceMotion ? "always" : "user"}>
      {children}
      <Toaster />
    </MotionConfig>
  );
}

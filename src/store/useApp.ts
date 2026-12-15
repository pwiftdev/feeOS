"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

// Display preferences only. Everything about wallets, flows and runs comes from
// the feeOS API and the Solana network.
interface Prefs {
  theme: "light" | "dark";
  sidebarCollapsed: boolean;
  reduceMotion: boolean;
  setTheme: (theme: "light" | "dark") => void;
  toggleSidebar: () => void;
  setReduceMotion: (value: boolean) => void;
}

export const useApp = create<Prefs>()(
  persist(
    (set) => ({
      theme: "light",
      sidebarCollapsed: false,
      reduceMotion: false,
      setTheme: (theme) => set({ theme }),
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setReduceMotion: (reduceMotion) => set({ reduceMotion }),
    }),
    {
      name: "feeos-prefs",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: ({ theme, sidebarCollapsed, reduceMotion }) => ({ theme, sidebarCollapsed, reduceMotion }),
    },
  ),
);

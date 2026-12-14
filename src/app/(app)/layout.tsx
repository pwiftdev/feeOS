import type { Metadata } from "next";
import { AppShell } from "@/components/shell/AppShell";
import { HydrationGate } from "@/components/Providers";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <HydrationGate>
      <AppShell>{children}</AppShell>
    </HydrationGate>
  );
}

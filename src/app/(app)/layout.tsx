import type { Metadata } from "next";
import { AppShell } from "@/components/shell/AppShell";
import { HydrationGate } from "@/components/Providers";
import { SessionProvider } from "@/components/session/Session";
import { apiOrigin } from "@/lib/api-origin";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <HydrationGate>
      <SessionProvider origin={apiOrigin()}>
        <AppShell>{children}</AppShell>
      </SessionProvider>
    </HydrationGate>
  );
}

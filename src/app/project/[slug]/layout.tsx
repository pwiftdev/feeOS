import type { Metadata } from "next";
import { HydrationGate } from "@/components/Providers";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function PublicProjectLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <HydrationGate>{children}</HydrationGate>;
}

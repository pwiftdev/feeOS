import type { Metadata } from "next";
import { Landing } from "@/components/landing/Landing";

export const metadata: Metadata = {
  title: { absolute: "feeOS — Turning fees into flows." },
  description: "Design where your creator fees go. Visually configure and automate revenue distribution for Solana tokens.",
};

export default function Home() {
  return <Landing />;
}

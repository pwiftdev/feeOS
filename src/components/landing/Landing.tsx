"use client";

import { Nav } from "./Nav";
import { HeroFlow } from "./HeroFlow";
import { Features } from "./Features";
import { Ecosystem, Faq, FinalCta, Footer } from "./Closing";
import { pilotApiOrigin } from "@/lib/pilot-origin";

export function Landing() {
  return (
    <div className="landing">
      <a
        href="#flow"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:bg-white focus:text-black focus:px-4 focus:py-2 focus:rounded-full"
      >
        Skip to product
      </a>
      <p className="bg-[#ffe8d9] px-4 py-2.5 text-center text-[13px] leading-5 font-semibold text-[#7a280e]">
        {pilotApiOrigin() ? (
          <>
            The creator pilot is open for Pump.fun coins.{" "}
            <a href="/pilot" className="underline underline-offset-2 hover:text-[#4d1806]">
              Apply with your wallet →
            </a>{" "}
            <span className="font-medium opacity-80">The app dashboard uses simulated data.</span>
          </>
        ) : (
          "Still in development. dApp is in Demo mode only."
        )}
      </p>
      <Nav />
      <main>
        <HeroFlow />
        <Features />
        <Ecosystem />
        <Faq />
        <FinalCta />
      </main>
      <Footer />
    </div>
  );
}

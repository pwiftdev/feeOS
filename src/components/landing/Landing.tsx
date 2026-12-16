"use client";

import { Nav } from "./Nav";
import { HeroFlow } from "./HeroFlow";
import { Features } from "./Features";
import { FeeState } from "./FeeState";
import { Ecosystem, Faq, FinalCta, Footer } from "./Closing";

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
        Live on Solana mainnet: route your Pump.fun creator fees.{" "}
        <a href="/app" className="underline underline-offset-2 hover:text-[#4d1806]">
          Launch the app →
        </a>
      </p>
      <Nav />
      <main>
        <HeroFlow />
        <Features />
        <FeeState />
        <Ecosystem />
        <Faq />
        <FinalCta />
      </main>
      <Footer />
    </div>
  );
}

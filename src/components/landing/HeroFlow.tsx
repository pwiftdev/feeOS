"use client";

import { ContractAddress } from "./ContractAddress";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { motion, useMotionValueEvent, useScroll, useTransform, animate, useInView } from "framer-motion";
import { ArrowDown, ArrowUpRight } from "lucide-react";
import { RiverCanvas, RiverFallback } from "./river/RiverCanvas";
import { BRANCHES, cameraFor, riverPath, type RibbonPoint } from "./river/scene";
import { FlowDiagram, useFlowDemo } from "./flow/FlowDemo";
import { N_BRANCH, N_TRUNK, easeInOut, horizontalLayout, range, ribbon, verticalLayout, type FlowLayout } from "./flow/model";
import { cn } from "@/lib/format";

const EASE = [0.22, 1, 0.36, 1] as const;
const CINEMATIC_QUERY = "(min-width: 1024px) and (min-height: 760px) and (prefers-reduced-motion: no-preference)";

function useCinematic() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(CINEMATIC_QUERY);
    const f = () => setOn(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return on;
}

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState<{ W: number; H: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize((s) => (s && Math.abs(s.W - r.width) < 1 && Math.abs(s.H - r.height) < 1 ? s : { W: r.width, H: r.height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

/* ------------------------------------------------------------------ */
/* hero copy                                                           */
/* ------------------------------------------------------------------ */

function HeroContent({ onExplore }: { onExplore: () => void }) {
  return (
    <div className="relative z-10 flex flex-col items-center text-center px-5 pt-[clamp(108px,15vh,170px)] max-lg:pt-[clamp(104px,15svh,150px)]">
      <div aria-hidden className="absolute left-1/2 top-[8%] -translate-x-1/2 w-[min(1100px,120vw)] h-[78%] pointer-events-none -z-10" style={{ background: "radial-gradient(50% 50% at 50% 50%, rgba(4,8,16,0.42), rgba(4,8,16,0) 72%)" }} />
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.7, delay: 0.2, ease: EASE }}
        className="hero-badge inline-flex items-center gap-2 h-8 pl-3 pr-3.5 rounded-full text-[12.5px] font-medium text-white/90"
      >
        <span className="relative flex size-2">
          <span className="absolute inset-0 rounded-full bg-[#FF782D] animate-ping opacity-60" />
          <span className="relative size-2 rounded-full bg-[#FF782D] shadow-[0_0_10px_#FF571A]" />
        </span>
        Built on Solana
      </motion.div>

      <h1 className="mt-6 font-semibold text-white tracking-[-0.055em] leading-[0.92] text-[clamp(52px,min(8vw,14vh),144px)] max-sm:text-[clamp(46px,14.5vw,64px)] max-sm:leading-[0.95]">
        <span className="block overflow-hidden pb-[0.06em]">
          <motion.span className="block" initial={{ y: "108%" }} animate={{ y: 0 }} transition={{ duration: 0.85, delay: 0.32, ease: EASE }}>
            Turning fees
          </motion.span>
        </span>
        <span className="block overflow-hidden pb-[0.08em] -mt-[0.06em]">
          <motion.span className="block" initial={{ y: "108%" }} animate={{ y: 0 }} transition={{ duration: 0.85, delay: 0.46, ease: EASE }}>
            into <span className="text-flows">flows.</span>
          </motion.span>
        </span>
      </h1>

      <motion.p
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.7, delay: 0.78, ease: EASE }}
        className="mt-6 max-w-[550px] text-[clamp(16px,1.35vw,19px)] leading-[1.5] text-white/78 tracking-[-0.01em] text-balance"
      >
        Design where your creator fees go.
        <br className="max-sm:hidden" /> Claim and route them on Solana in one signed run.
      </motion.p>

      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.7, delay: 0.9, ease: EASE }}
        className="mt-8 flex flex-wrap items-center justify-center gap-3"
      >
        <Link href="/app" className="btn-ivory press group inline-flex items-center gap-1.5 h-12 pl-6 pr-5 rounded-full text-[15px] font-semibold">
          Launch App
          <ArrowUpRight className="size-4 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
        </Link>
        <button onClick={onExplore} className="btn-glass press group inline-flex items-center gap-1.5 h-12 pl-6 pr-5 rounded-full text-[15px] font-medium text-white">
          Explore the flow
          <ArrowDown className="size-4 transition-transform duration-300 group-hover:translate-y-0.5" />
        </button>
        <div className="flex basis-full justify-center pt-2"><ContractAddress /></div>
      </motion.div>
    </div>
  );
}

function ScrollHint() {
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.5, duration: 0.8 }} className="absolute bottom-6 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center gap-2 text-white/55" aria-hidden>
      <span className="text-[10.5px] uppercase tracking-[0.22em]">Scroll</span>
      <span className="relative h-9 w-px bg-white/15 overflow-hidden">
        <span className="scroll-line absolute left-0 top-0 w-px h-3 bg-gradient-to-b from-transparent to-white/80" />
      </span>
    </motion.div>
  );
}

function FlowHeading({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-col lg:flex-row lg:items-end lg:justify-between gap-5", className)}>
      <div>
        <div className="mono text-[11.5px] tracking-[0.14em] text-[#D93A0A]">01 / THE FLOW</div>
        <h2 className="mt-3 text-[clamp(38px,4.4vw,66px)] font-semibold tracking-[-0.045em] leading-[0.98] text-[#090B0E]">
          One source.
          <br />
          Multiple destinations.
        </h2>
      </div>
      <div className="lg:max-w-[340px] lg:pb-1.5">
        <p className="text-[16px] leading-[1.55] text-[#4a4a48]">Build a revenue flow that works exactly the way your project needs it to.</p>
        <span className="mt-3 inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full border border-[#E8E8E5] bg-white text-[11px] font-medium text-[#737373]">
          <span className="size-1.5 rounded-full bg-[#FF571A] pulse-dot" /> Interactive demo · simulated values
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* cinematic (desktop) — sticky stage                                   */
/* ------------------------------------------------------------------ */

function CinematicStage({ containerRef }: { containerRef: React.RefObject<HTMLElement | null> }) {
  const [stageRef, size] = useSize<HTMLDivElement>();
  const demo = useFlowDemo();
  const { scrollYProgress: p } = useScroll({ target: containerRef, offset: ["start start", "end end"] });
  const solidRefs = useRef<(SVGPathElement | null)[]>([]);
  const [interactive, setInteractive] = useState(false);
  // the renderer paints the visible water itself, so the highlight is the river
  const highlight = useRef(0);

  const geo = useMemo(() => {
    if (!size) return null;
    const { W, H } = size;
    const cam = cameraFor("hero", W / H);
    // river centre lines: where the diagram lines start before they travel
    const river = BRANCHES.map((_, i) => riverPath(cam, W, H, i, N_TRUNK, N_BRANCH, 230));
    // on very large screens the diagram is laid out in design units and scaled up
    const k = Math.min(1.45, Math.max(1, Math.min(W / 1600, H / 960)));
    const Wd = W / k;
    const Hd = H / k;
    const left = Math.max(48, (Wd - 1180) / 2);
    const top = Math.max(318, Hd * 0.39);
    const layout = horizontalLayout(Wd, Hd, { left, right: Wd - left, top, bottom: Hd - 118 });
    const target = layout.paths.map((path) => path.map((pt) => ({ x: pt.x * k, y: pt.y * k })));
    return { river, layout, target, k, Wd, Hd, W, H };
  }, [size]);

  const draw = useCallback(
    (v: number) => {
      if (!geo) return;
      const { river, target, k, W, H } = geo;
      const s = 1 + 0.06 * range(v, 0, 0.45);
      const e = easeInOut(range(v, 0.3, 0.78));
      // the river lights up in the render, then hands over to lines that travel to the diagram
      highlight.current = range(v, 0.03, 0.16) * (1 - range(v, 0.4, 0.54));
      const cx = W / 2;
      const cy = H * 0.62;
      for (let i = 0; i < 4; i++) {
        const r: RibbonPoint[] = river[i];
        const f = target[i];
        const n = Math.min(r.length, f.length);
        const pts = new Array(n);
        const hw = new Array(n);
        for (let j = 0; j < n; j++) {
          const rx = cx + (r[j].x - cx) * s;
          const ry = cy + (r[j].y - cy) * s;
          pts[j] = { x: rx + (f[j].x - rx) * e, y: ry + (f[j].y - ry) * e };
          hw[j] = 1.25 * k;
        }
        const d = ribbon(pts, hw);
        solidRefs.current[i]?.setAttribute("d", d);
      }
      stageRef.current?.setAttribute("data-nav", v > 0.44 ? "light" : "dark");
    },
    [geo, stageRef],
  );

  useEffect(() => draw(p.get()), [draw, p]);
  useMotionValueEvent(p, "change", (v) => {
    draw(v);
    const on = v > 0.78;
    setInteractive((x) => (x === on ? x : on));
    if (!on && demo.selected !== null) demo.setSelected(null);
  });

  const heroO = useTransform(p, [0, 0.13], [1, 0]);
  const heroY = useTransform(p, [0, 0.2], [0, -70]);
  const canvasS = useTransform(p, [0, 0.45], [1, 1.06]);
  // once the ivory has fully bloomed the landscape is hidden and paused
  const [landscapeOn, setLandscapeOn] = useState(true);
  useMotionValueEvent(p, "change", (v) => setLandscapeOn((x) => (x === v < 0.6 ? x : v < 0.6)));
  const tint = useTransform(p, [0.06, 0.3], [0, 0.3]);
  const solidO = useTransform(p, [0.36, 0.5], [0, 1]);
  // ivory blooms outward from the fork rather than cross-fading
  const ivoryR = useTransform(p, [0.24, 0.58], [0, 150]);
  const ivoryMask = useTransform(ivoryR, (r) => (r >= 148 ? "none" : `radial-gradient(ellipse at 50% 70%, #000 ${Math.max(0, r - 40)}%, rgba(0,0,0,0.5) ${Math.max(0, r - 18)}%, transparent ${r}%)`));
  const headO = useTransform(p, [0.62, 0.8], [0, 1]);
  const headY = useTransform(p, [0.62, 0.8], [28, 0]);
  const nodesO = useTransform(p, [0.7, 0.86], [0, 1]);
  const nodesS = useTransform(p, [0.7, 0.86], [0.97, 1]);
  const hintO = useTransform(p, [0, 0.04], [1, 0]);

  const explore = () => {
    const c = containerRef.current;
    if (!c) return;
    const top = c.getBoundingClientRect().top + window.scrollY + (c.offsetHeight - window.innerHeight) * 0.97;
    window.scrollTo({ top, behavior: "smooth" });
  };

  return (
    <div ref={stageRef} data-nav="dark" className="sticky top-0 h-svh overflow-hidden bg-[#07121D]">
      <motion.div className="absolute inset-0 origin-[50%_62%]" style={{ scale: canvasS, visibility: landscapeOn ? "visible" : "hidden" }}>
        <RiverFallback />
        <RiverCanvas preset="hero" active={landscapeOn} highlight={highlight} />
      </motion.div>
      <motion.div className="absolute inset-0 bg-[#05080c] pointer-events-none" style={{ opacity: tint }} />
      <motion.div className="absolute inset-0 bg-[#FAF9F6] pointer-events-none" style={{ maskImage: ivoryMask, WebkitMaskImage: ivoryMask }}>
        <div className="absolute inset-0 opacity-70" style={{ background: "radial-gradient(70% 60% at 50% 70%, rgba(255,171,82,0.12), transparent 70%)" }} />
      </motion.div>

      {geo && (
        <svg className="absolute inset-0 pointer-events-none" width={geo.W} height={geo.H} aria-hidden>
          <defs>
            <linearGradient id="river-solid" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#FF571A" />
              <stop offset="1" stopColor="#FF782D" />
            </linearGradient>
          </defs>
          <motion.g style={{ opacity: solidO }}>
            {[0, 1, 2, 3].map((i) => (
              <path key={i} ref={(el) => void (solidRefs.current[i] = el)} fill="url(#river-solid)" />
            ))}
          </motion.g>
        </svg>
      )}

      <motion.div className="relative" style={{ opacity: heroO, y: heroY, pointerEvents: interactive ? "none" : "auto" }}>
        <HeroContent onExplore={explore} />
      </motion.div>
      <motion.div style={{ opacity: hintO }}>
        <ScrollHint />
      </motion.div>

      {geo && (
        <>
          <motion.div className="absolute left-0 right-0 mx-auto px-12" style={{ top: Math.max(104, geo.H * 0.125), maxWidth: 1180 + 96, opacity: headO, y: headY }}>
            <div style={{ transform: `scale(${geo.k})`, transformOrigin: "50% 0" }}>
              <FlowHeading />
            </div>
          </motion.div>
          <motion.div className="absolute inset-0" style={{ opacity: nodesO, scale: nodesS, pointerEvents: interactive ? "auto" : "none" }}>
            <div className="absolute left-0 top-0" style={{ width: geo.Wd, height: geo.Hd, transform: `scale(${geo.k})`, transformOrigin: "0 0" }}>
              <FlowDiagram layout={geo.layout} demo={demo} drawPaths={false} />
            </div>
          </motion.div>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* static (mobile, short screens, reduced motion)                       */
/* ------------------------------------------------------------------ */

function StaticHero() {
  const explore = () => document.getElementById("flow")?.scrollIntoView({ behavior: "smooth", block: "start" });
  return (
    <div data-nav="dark" className="relative h-svh min-h-[640px] overflow-hidden bg-[#07121D]">
      <RiverFallback />
      <RiverCanvas preset="hero" />
      <div className="absolute inset-x-0 bottom-0 h-[9%] bg-gradient-to-b from-transparent to-[#FAF9F6] pointer-events-none" />
      <HeroContent onExplore={explore} />
      <ScrollHint />
    </div>
  );
}

function StaticFlow() {
  const [ref, size] = useSize<HTMLDivElement>();
  const demo = useFlowDemo();
  const wrap = useRef<HTMLDivElement>(null);
  const inView = useInView(wrap, { once: true, amount: 0.3 });
  const [reveal, setReveal] = useState(0);
  useEffect(() => {
    if (!inView) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return setReveal(1);
    const c = animate(0, 1, { duration: 1.4, ease: EASE, onUpdate: setReveal });
    return () => c.stop();
  }, [inView]);

  const layout: FlowLayout | null = useMemo(() => {
    if (!size) return null;
    if (size.W < 720) return verticalLayout(Math.min(size.W, 520));
    return horizontalLayout(size.W, 470, { left: 0, right: size.W, top: 10, bottom: 460 });
  }, [size]);

  return (
    <section id="flow" data-nav="light" className="relative bg-[#FAF9F6] pt-16 sm:pt-24 scroll-mt-20" style={{ paddingBottom: layout?.orientation === "vertical" ? 260 : 170 }}>
      <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
        <FlowHeading />
        <div ref={wrap} className="mt-12 sm:mt-16">
          <div ref={ref} className="w-full">
            {layout && (
              <div className="relative mx-auto" style={{ width: layout.W }}>
                <FlowDiagram layout={layout} demo={demo} pathsReveal={reveal} />
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */

export function HeroFlow() {
  const cinematic = useCinematic();
  const containerRef = useRef<HTMLElement>(null);
  return (
    <>
      <section ref={containerRef} id="top" className={cn("relative", cinematic && "h-[calc(100svh+150vh)]")} aria-label="feeOS">
        {cinematic ? <CinematicStage containerRef={containerRef} /> : <StaticHero />}
        {/* in the cinematic layout the demo lives at the end of the sticky sequence */}
        {cinematic && <div id="flow" className="absolute left-0 w-px h-px top-[calc(100%-100svh-3vh)]" aria-hidden />}
      </section>
      {!cinematic && <StaticFlow />}
    </>
  );
}

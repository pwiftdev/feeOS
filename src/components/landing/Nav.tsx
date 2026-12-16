"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { LogoMark, XLogo } from "@/components/ui";
import { cn } from "@/lib/format";

const LINKS = [
  { href: "#flow", label: "Product" },
  { href: "#how", label: "How it works" },
  { href: "#transparency", label: "Transparency" },
  { href: "#faq", label: "FAQ" },
  { href: "/docs", label: "Docs" },
  { href: "/roadmap", label: "Roadmap" },
];

/** Reads the `data-nav` theme of whatever section sits under the bar. */
function useNavTheme(navRef: RefObject<HTMLElement | null>) {
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  useEffect(() => {
    let raf = 0;
    const check = () => {
      raf = 0;
      const nav = navRef.current?.getBoundingClientRect();
      if (!nav) return;
      const els = document.elementsFromPoint(
        nav.left + nav.width / 2,
        nav.top + nav.height / 2,
      );
      for (const el of els) {
        if (el.closest("[data-landing-nav]")) continue;
        const host = el.closest("[data-nav]");
        if (host) {
          const t =
            host.getAttribute("data-nav") === "light" ? "light" : "dark";
          setTheme((p) => (p === t ? p : t));
          return;
        }
      }
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(check);
    };
    check();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    const mo = new MutationObserver(on);
    mo.observe(document.body, {
      attributes: true,
      subtree: true,
      attributeFilter: ["data-nav"],
    });
    return () => {
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
      mo.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [navRef]);
  return theme;
}

export function Nav() {
  const navRef = useRef<HTMLElement>(null);
  const theme = useNavTheme(navRef);
  const [open, setOpen] = useState(false);
  const light = theme === "light";

  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open]);

  return (
    <div className="sticky top-0 z-50 h-0 pointer-events-none">
      <motion.header
        data-landing-nav
        initial={{ opacity: 0, y: -14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.8, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
        className="absolute top-4 sm:top-6 inset-x-0 px-3 sm:px-6 pointer-events-none"
      >
        <nav
          ref={navRef}
          aria-label="Main"
          className={cn(
            "nav-glass pointer-events-auto mx-auto max-w-[1240px] h-[58px] rounded-full flex items-center pl-3 pr-2 transition-[background-color,border-color,color,box-shadow] duration-500",
            light ? "nav-light text-[#111]" : "text-white",
          )}
        >
          <Link
            href="/"
            className="flex items-center gap-2 pl-1 pr-2 h-10 rounded-full"
            aria-label="feeOS home"
          >
            <LogoMark size={30} />
            <span className="text-[17px] font-semibold tracking-[-0.035em]">
              feeOS
            </span>
          </Link>
          <div className="hidden md:flex items-center gap-0.5 mx-auto">
            {LINKS.map((l) => (
              <a
                key={l.label}
                href={l.href}
                className={cn(
                  "h-9 px-3.5 inline-flex items-center rounded-full text-[13.5px] font-medium transition-colors",
                  light
                    ? "text-[#3a3a3a] hover:text-[#111] hover:bg-black/[0.045]"
                    : "text-white/75 hover:text-white hover:bg-white/[0.08]",
                )}
              >
                {l.label}
              </a>
            ))}
          </div>
          <div className="ml-auto md:ml-0 flex shrink-0 items-center gap-1.5">
            <a
              href="https://x.com/use_feeOS"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="feeOS on X (opens in a new tab)"
              className={cn(
                "press inline-flex size-[42px] items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-current",
                light ? "hover:bg-black/5" : "hover:bg-white/10",
              )}
            >
              <XLogo className="size-4" />
            </a>
            <Link
              href="/app"
              aria-label="Launch App"
              className={cn(
                "press group inline-flex items-center gap-1 h-[42px] pl-4.5 pr-3.5 rounded-full text-[13.5px] font-semibold transition-colors duration-500",
                light
                  ? "bg-[#111] text-white hover:bg-[#222]"
                  : "bg-white text-[#090B0E] hover:bg-[#FAF9F6] shadow-[0_6px_20px_-6px_rgba(255,255,255,0.35)]",
              )}
            >
              <span className="max-[360px]:hidden">Launch App</span>
              <span className="hidden max-[360px]:inline">Launch</span>
              <ArrowUpRight className="size-4 transition-transform duration-300 group-hover:translate-x-px group-hover:-translate-y-px max-[360px]:hidden" />
            </Link>
            <button
              onClick={() => setOpen((o) => !o)}
              className={cn(
                "md:hidden press size-[42px] rounded-full inline-flex items-center justify-center",
                light ? "hover:bg-black/5" : "hover:bg-white/10",
              )}
              aria-label={open ? "Close menu" : "Open menu"}
              aria-expanded={open}
            >
              {open ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </nav>
        <AnimatePresence>
          {open && (
            <motion.div
              initial={{ opacity: 0, y: -8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className={cn(
                "md:hidden pointer-events-auto nav-glass nav-menu mt-2 mx-auto max-w-[1240px] rounded-[24px] p-2",
                light ? "nav-light text-[#111]" : "text-white",
              )}
            >
              {LINKS.map((l) => (
                <a
                  key={l.label}
                  href={l.href}
                  onClick={() => setOpen(false)}
                  className={cn(
                    "flex items-center h-12 px-4 rounded-[16px] text-[15px] font-medium",
                    light ? "hover:bg-black/5" : "hover:bg-white/10",
                  )}
                >
                  {l.label}
                </a>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.header>
    </div>
  );
}

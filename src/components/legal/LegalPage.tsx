import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { LogoMark } from "@/components/ui";
import { Footer } from "@/components/landing/Closing";

export interface LegalSection {
  title: string;
  body: (string | string[])[]; // a string is a paragraph, a string[] is a bulleted list
}

export const UPDATED = "December 16, 2026";

export function LegalPage({ eyebrow, title, intro, sections }: { eyebrow: string; title: string; intro: string; sections: LegalSection[] }) {
  return (
    <div className="landing bg-[#FAF9F6] text-[#090B0E]">
      <header className="mx-auto flex max-w-[1180px] items-center justify-between px-5 py-5 sm:px-8">
        <Link href="/" className="inline-flex items-center gap-2.5" aria-label="feeOS home">
          <LogoMark size={32} />
          <span className="text-[20px] font-semibold tracking-[-0.04em]">feeOS</span>
        </Link>
        <Link href="/app" className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#111] px-5 text-[14px] font-semibold text-white hover:bg-[#2a2a28]">
          Launch App <ArrowUpRight className="size-4" />
        </Link>
      </header>
      <main className="mx-auto max-w-[760px] px-5 pb-28 pt-12 sm:px-8 sm:pt-16">
        <div className="mono text-[11.5px] tracking-[0.14em] text-[#D93A0A]">{eyebrow}</div>
        <h1 className="mt-4 text-[clamp(40px,6vw,72px)] font-semibold leading-[0.98] tracking-[-0.05em]">{title}</h1>
        <p className="mt-3 text-[13px] text-[#737373]">Last updated {UPDATED}</p>
        <p className="mt-6 text-[17px] leading-[1.65] text-[#2a2a28]">{intro}</p>
        <nav aria-label="On this page" className="mt-8 rounded-[16px] border border-[#E8E8E5] bg-white p-5 text-[14px]">
          <ol className="grid gap-x-8 gap-y-1.5 sm:grid-cols-2">
            {sections.map((s, i) => (
              <li key={s.title}><a className="text-[#4a4a48] hover:text-[#D93A0A]" href={`#s${i + 1}`}>{i + 1}. {s.title}</a></li>
            ))}
          </ol>
        </nav>
        <div className="mt-12 space-y-10">
          {sections.map((s, i) => (
            <section key={s.title} id={`s${i + 1}`} className="scroll-mt-8">
              <h2 className="text-[22px] font-semibold tracking-[-0.025em]">{i + 1}. {s.title}</h2>
              <div className="mt-3 space-y-3 text-[15.5px] leading-[1.7] text-[#3a3a38]">
                {s.body.map((b, j) =>
                  typeof b === "string" ? (
                    <p key={j}>{b}</p>
                  ) : (
                    <ul key={j} className="list-disc space-y-1.5 pl-5 marker:text-[#B5B5B0]">
                      {b.map((li) => <li key={li}>{li}</li>)}
                    </ul>
                  ),
                )}
              </div>
            </section>
          ))}
        </div>
        <p className="mt-16 border-t border-[#E3E2DD] pt-6 text-[13px] leading-relaxed text-[#737373]">
          See also: <Link className="underline" href="/terms">Terms of Use</Link> · <Link className="underline" href="/privacy">Privacy Policy</Link> · <Link className="underline" href="/risk">Risk Disclosure</Link>
        </p>
      </main>
      <Footer />
    </div>
  );
}

"use client";

import {
  forwardRef,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, animate, motion, useReducedMotion } from "framer-motion";
import { Check, ChevronDown, Copy, X, LoaderCircle } from "lucide-react";
import { cn } from "@/lib/format";
import { toast } from "@/store/useToast";

/* ---------- Button ---------- */
type BtnVariant = "primary" | "secondary" | "ghost" | "danger" | "glass" | "dark";
type BtnSize = "sm" | "md" | "lg" | "icon" | "icon-sm";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: BtnVariant;
  size?: BtnSize;
  loading?: boolean;
}

const BTN_VARIANT: Record<BtnVariant, string> = {
  primary:
    "text-white bg-[linear-gradient(180deg,#ff6a2b_0%,#ff571a_55%,#f04d12_100%)] shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_1px_2px_rgba(217,58,10,0.35),0_4px_12px_-4px_rgba(255,87,26,0.5)] hover:brightness-[1.04] disabled:opacity-50",
  secondary: "bg-surface text-fg border border-line shadow-xs hover:bg-hover hover:border-line-strong disabled:opacity-50",
  ghost: "text-fg-2 hover:bg-hover hover:text-fg disabled:opacity-40",
  danger: "bg-surface text-neg border border-line hover:bg-neg-soft hover:border-neg/30 disabled:opacity-50",
  glass: "glass text-fg hover:bg-surface shadow-sm disabled:opacity-50",
  dark: "bg-fg text-bg hover:opacity-90 disabled:opacity-50",
};
const BTN_SIZE: Record<BtnSize, string> = {
  sm: "h-8 px-3 text-[13px] gap-1.5 rounded-[10px]",
  md: "h-9 px-3.5 text-[13.5px] gap-2 rounded-[11px]",
  lg: "h-11 px-5 text-[14.5px] gap-2 rounded-[13px]",
  icon: "h-9 w-9 rounded-[11px] justify-center",
  "icon-sm": "h-7 w-7 rounded-[9px] justify-center",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", loading, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        "press inline-flex items-center font-medium whitespace-nowrap select-none outline-none focus-visible:ring-2 focus-visible:ring-orange/40 focus-visible:ring-offset-1 focus-visible:ring-offset-bg disabled:cursor-not-allowed",
        BTN_VARIANT[variant],
        BTN_SIZE[size],
        className,
      )}
      {...rest}
    >
      {loading && <LoaderCircle className="size-4 animate-spin" />}
      {children}
    </button>
  );
});

/* ---------- Badge ---------- */
type Tone = "neutral" | "orange" | "pos" | "neg" | "warn" | "info";
const TONE: Record<Tone, string> = {
  neutral: "bg-sunken text-muted border-line",
  orange: "bg-orange-soft text-orange-deep border-orange/15 dark:text-orange-bright",
  pos: "bg-pos-soft text-pos border-pos/15",
  neg: "bg-neg-soft text-neg border-neg/15",
  warn: "bg-warn-soft text-warn border-warn/20",
  info: "bg-info-soft text-info border-info/15",
};
export function Badge({ tone = "neutral", children, className, dot }: { tone?: Tone; children: ReactNode; className?: string; dot?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 h-[22px] px-2 rounded-full border text-[11.5px] font-medium whitespace-nowrap", TONE[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

/* ---------- Card ---------- */
export function Card({ children, className, ...rest }: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("card", className)} {...rest}>
      {children}
    </div>
  );
}

export function CardHeader({ title, subtitle, action, className }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-start justify-between gap-4 px-5 pt-4", className)}>
      <div className="min-w-0">
        <h3 className="text-[14.5px] font-semibold tracking-[-0.01em] text-fg">{title}</h3>
        {subtitle && <p className="text-[12.5px] text-muted mt-0.5">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

/* ---------- Page header ---------- */
export function PageHeader({ title, subtitle, actions, eyebrow }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
      <div className="min-w-0">
        {eyebrow}
        <h1 className="text-[26px] leading-[1.15] font-semibold tracking-[-0.03em] text-fg">{title}</h1>
        {subtitle && <p className="text-[14px] text-muted mt-1.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

/* ---------- Inputs ---------- */
export const Input = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, "prefix"> & { mono?: boolean; suffix?: ReactNode; prefix?: ReactNode; invalid?: boolean }>(
  function Input({ className, mono, suffix, prefix, invalid, ...rest }, ref) {
    return (
      <div
        className={cn(
          "flex items-center h-9 rounded-[11px] border bg-surface px-3 gap-2 transition-colors focus-within:border-orange/60 focus-within:ring-[3px] focus-within:ring-orange/10",
          invalid ? "border-neg/60" : "border-line hover:border-line-strong",
          className,
        )}
      >
        {prefix && <span className="text-muted text-[13px] shrink-0">{prefix}</span>}
        <input ref={ref} className={cn("flex-1 min-w-0 bg-transparent outline-none text-[13.5px] text-fg placeholder:text-faint", mono && "mono")} {...rest} />
        {suffix && <span className="text-muted text-[12.5px] shrink-0">{suffix}</span>}
      </div>
    );
  },
);

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className={cn("relative", className)}>
      <select
        className="appearance-none w-full h-9 rounded-[11px] border border-line hover:border-line-strong bg-surface pl-3 pr-8 text-[13.5px] text-fg outline-none focus:border-orange/60 focus:ring-[3px] focus:ring-orange/10 transition-colors cursor-pointer"
        {...rest}
      >
        {children}
      </select>
      <ChevronDown className="size-4 text-muted absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
    </div>
  );
}

export function Field({ label, hint, children, error, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; error?: string | null; className?: string }) {
  return (
    <label className={cn("block", className)}>
      <span className="block text-[12.5px] font-medium text-fg-2 mb-1.5">{label}</span>
      {children}
      {error ? <span className="block text-[12px] text-neg mt-1.5">{error}</span> : hint ? <span className="block text-[12px] text-muted mt-1.5">{hint}</span> : null}
    </label>
  );
}

export function Switch({ checked, onChange, size = "md", label }: { checked: boolean; onChange: (v: boolean) => void; size?: "sm" | "md"; label?: string }) {
  const w = size === "sm" ? 30 : 36;
  const h = size === "sm" ? 18 : 21;
  const k = h - 4;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className={cn("relative shrink-0 rounded-full transition-colors duration-200 outline-none focus-visible:ring-2 focus-visible:ring-orange/40", checked ? "bg-orange" : "bg-line-strong")}
      style={{ width: w, height: h }}
    >
      <motion.span
        className="absolute top-[2px] left-[2px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.25)]"
        style={{ width: k, height: k }}
        animate={{ x: checked ? w - k - 4 : 0 }}
        transition={{ type: "spring", stiffness: 600, damping: 35 }}
      />
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  size = "sm",
  className,
  layoutId,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
  size?: "sm" | "xs";
  className?: string;
  layoutId: string;
}) {
  return (
    <div className={cn("inline-flex items-center p-[3px] rounded-[11px] bg-sunken border border-line", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn(
            "relative press font-medium rounded-[8px] transition-colors",
            size === "xs" ? "h-6 px-2 text-[11.5px]" : "h-7 px-2.5 text-[12.5px]",
            value === o.value ? "text-fg" : "text-muted hover:text-fg-2",
          )}
        >
          {value === o.value && (
            <motion.span layoutId={layoutId} className="absolute inset-0 rounded-[8px] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.06),0_0_0_1px_var(--line)]" transition={{ type: "spring", stiffness: 500, damping: 38 }} />
          )}
          <span className="relative">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/* ---------- Modal ---------- */
export function Modal({
  open,
  onClose,
  children,
  width = 520,
  title,
  subtitle,
  icon,
  footer,
  bare,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  width?: number;
  title?: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  footer?: ReactNode;
  bare?: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!mounted) return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[100] flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <div className="absolute inset-0 bg-[rgba(17,17,17,0.28)] backdrop-blur-[3px] dark:bg-[rgba(0,0,0,0.6)]" onClick={onClose} />
          <motion.div
            role="dialog"
            aria-modal="true"
            className="relative w-full max-h-[calc(100vh-32px)] flex flex-col bg-surface border border-line rounded-[22px] shadow-lg overflow-hidden"
            style={{ maxWidth: width }}
            initial={{ opacity: 0, y: 14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
          >
            {bare ? (
              children
            ) : (
              <>
                {(title || icon) && (
                  <div className="flex items-start gap-3 px-6 pt-5 pb-1">
                    {icon}
                    <div className="flex-1 min-w-0">
                      <h2 className="text-[17px] font-semibold tracking-[-0.02em]">{title}</h2>
                      {subtitle && <p className="text-[13px] text-muted mt-0.5">{subtitle}</p>}
                    </div>
                    <button onClick={onClose} className="press -mr-2 -mt-1 p-1.5 rounded-lg text-muted hover:text-fg hover:bg-hover" aria-label="Close">
                      <X className="size-4" />
                    </button>
                  </div>
                )}
                <div className="px-6 py-4 overflow-y-auto">{children}</div>
                {footer && <div className="px-6 py-4 border-t border-line bg-surface-2 flex items-center justify-end gap-2">{footer}</div>}
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/* ---------- Popover / Dropdown ---------- */
export function Popover({
  trigger,
  children,
  align = "start",
  width = 240,
  open: openProp,
  onOpenChange,
  side = "bottom",
  className,
}: {
  trigger: (p: { open: boolean; toggle: () => void }) => ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  align?: "start" | "end";
  width?: number;
  open?: boolean;
  onOpenChange?: (v: boolean) => void;
  side?: "bottom" | "top";
  className?: string;
}) {
  const [inner, setInner] = useState(false);
  const open = openProp ?? inner;
  const setOpen = (v: boolean) => (onOpenChange ? onOpenChange(v) : setInner(v));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const close = () => setOpen(false);
  return (
    <div ref={ref} className={cn("relative", className)}>
      {trigger({ open, toggle: () => setOpen(!open) })}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: side === "bottom" ? -4 : 4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: side === "bottom" ? -4 : 4, scale: 0.98 }}
            transition={{ duration: 0.16, ease: [0.2, 0.8, 0.2, 1] }}
            className={cn(
              "absolute z-50 bg-surface border border-line rounded-[14px] shadow-md p-1.5",
              side === "bottom" ? "top-[calc(100%+6px)]" : "bottom-[calc(100%+6px)]",
              align === "start" ? "left-0" : "right-0",
            )}
            style={{ width, transformOrigin: side === "bottom" ? "top" : "bottom" }}
          >
            {typeof children === "function" ? children(close) : children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function MenuItem({ children, onClick, icon, danger, active, right, className }: { children: ReactNode; onClick?: () => void; icon?: ReactNode; danger?: boolean; active?: boolean; right?: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "w-full flex items-center gap-2.5 h-9 px-2.5 rounded-[9px] text-[13px] text-left transition-colors",
        danger ? "text-neg hover:bg-neg-soft" : "text-fg-2 hover:bg-hover hover:text-fg",
        active && "bg-hover text-fg",
        className,
      )}
    >
      {icon && <span className="shrink-0 text-muted [&>svg]:size-4">{icon}</span>}
      <span className="flex-1 min-w-0 truncate">{children}</span>
      {right}
    </button>
  );
}

export const MenuLabel = ({ children }: { children: ReactNode }) => <div className="px-2.5 pt-2 pb-1 text-[11px] font-medium uppercase tracking-[0.06em] text-faint">{children}</div>;
export const MenuSep = () => <div className="my-1 h-px bg-line" />;

/* ---------- Tooltip ---------- */
export function Tooltip({ content, children, side = "top", className }: { content: ReactNode; children: ReactNode; side?: "top" | "bottom" | "right" | "left"; className?: string }) {
  const [show, setShow] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pos = {
    top: "bottom-[calc(100%+6px)] left-1/2 -translate-x-1/2",
    bottom: "top-[calc(100%+6px)] left-1/2 -translate-x-1/2",
    right: "left-[calc(100%+8px)] top-1/2 -translate-y-1/2",
    left: "right-[calc(100%+8px)] top-1/2 -translate-y-1/2",
  }[side];
  return (
    <span
      className={cn("relative inline-flex", className)}
      onMouseEnter={() => {
        t.current = setTimeout(() => setShow(true), 280);
      }}
      onMouseLeave={() => {
        if (t.current) clearTimeout(t.current);
        setShow(false);
      }}
      onFocus={() => setShow(true)}
      onBlur={() => setShow(false)}
    >
      {children}
      <AnimatePresence>
        {show && (
          <motion.span
            role="tooltip"
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.12 }}
            className={cn("pointer-events-none absolute z-[200] whitespace-nowrap rounded-[8px] bg-[#161616] text-white text-[12px] font-medium px-2 py-1 shadow-md dark:bg-[#2a2a28]", pos)}
          >
            {content}
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

/* ---------- Copy ---------- */
export function useCopy() {
  const [copied, setCopied] = useState(false);
  const copy = async (text: string, label = "Copied to clipboard") => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    toast.success(label);
    setTimeout(() => setCopied(false), 1400);
  };
  return { copied, copy };
}

export function CopyButton({ text, label, className }: { text: string; label?: string; className?: string }) {
  const { copied, copy } = useCopy();
  return (
    <Tooltip content={copied ? "Copied" : "Copy"}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          copy(text, label);
        }}
        className={cn("press p-1 rounded-md text-faint hover:text-fg hover:bg-hover", className)}
        aria-label="Copy"
      >
        <AnimatePresence mode="wait" initial={false}>
          {copied ? (
            <motion.span key="c" initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }} className="block">
              <Check className="size-3.5 text-pos" />
            </motion.span>
          ) : (
            <motion.span key="d" initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }} className="block">
              <Copy className="size-3.5" />
            </motion.span>
          )}
        </AnimatePresence>
      </button>
    </Tooltip>
  );
}

/* ---------- Animated number ---------- */
export function AnimatedNumber({ value, decimals = 2, className, prefix = "", suffix = "" }: { value: number; decimals?: number; className?: string; prefix?: string; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const prev = useRef<number | null>(null);
  const reduce = useReducedMotion();
  const format = (v: number) => prefix + new Intl.NumberFormat("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(v) + suffix;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = prev.current ?? value * 0.92;
    prev.current = value;
    if (reduce) {
      el.textContent = format(value);
      return;
    }
    const c = animate(from, value, {
      duration: 0.9,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => {
        el.textContent = format(v);
      },
    });
    return () => c.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, decimals, reduce]);
  return (
    <span ref={ref} className={cn("tnum", className)}>
      {format(value)}
    </span>
  );
}

/* ---------- Avatars & brand ---------- */
export function LogoMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={size > 64 ? "/brand/feeos-mark-256.png" : "/brand/feeos-mark-128.png"} alt="feeOS" width={size} height={size} className={cn("shrink-0 select-none", className)} draggable={false} />
  );
}

export function TokenAvatar({ name, hue, size = 28, isFeeOS, className }: { name: string; hue: number; size?: number; isFeeOS?: boolean; className?: string }) {
  if (isFeeOS) return <LogoMark size={size} className={className} />;
  return (
    <span
      className={cn("inline-flex items-center justify-center shrink-0 font-semibold text-white select-none", className)}
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.3,
        fontSize: size * 0.42,
        background: `radial-gradient(120% 120% at 20% 10%, hsl(${hue} 85% 66%), hsl(${hue} 70% 44%) 60%, hsl(${(hue + 330) % 360} 60% 28%))`,
        boxShadow: "inset 0 1px 0 rgba(255,255,255,0.4), inset 0 -2px 6px rgba(0,0,0,0.2)",
      }}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function IconTile({ children, className, tone }: { children: ReactNode; className?: string; tone?: { fg: string; bg: string } }) {
  return (
    <span className={cn("icon-glass inline-flex items-center justify-center shrink-0 size-8 rounded-[10px] [&>svg]:size-4", className)} style={tone ? { color: tone.fg, background: tone.bg, borderColor: "transparent" } : undefined}>
      {children}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton", className)} />;
}

export function useMounted(delay = 0) {
  const [m, setM] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setM(true), delay);
    return () => clearTimeout(t);
  }, [delay]);
  return m;
}

export function Empty({ icon, title, body, action }: { icon: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-14 px-6">
      <IconTile className="size-11 rounded-[14px] [&>svg]:size-5 text-muted">{icon}</IconTile>
      <div className="mt-3 text-[14px] font-medium">{title}</div>
      {body && <p className="text-[13px] text-muted mt-1 max-w-sm">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function StatusDot({ tone = "pos", pulse }: { tone?: "pos" | "warn" | "neg" | "orange" | "muted"; pulse?: boolean }) {
  const c = { pos: "bg-pos", warn: "bg-warn", neg: "bg-neg", orange: "bg-orange", muted: "bg-faint" }[tone];
  return <span className={cn("inline-block size-1.5 rounded-full", c, pulse && "pulse-dot")} />;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-[6px] border border-line bg-surface-2 text-[11px] font-medium text-muted font-sans">{children}</kbd>;
}

export function XLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.48 21H2.4l7.17-8.2L2 3h6.33l4.37 5.77L17.75 3Zm-1.08 16.2h1.7L7.4 4.7H5.58l11.09 14.5Z" />
    </svg>
  );
}

export function SolanaGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden>
      <path d="M5.5 16.6h13.2l-2.4 2.4H3.1l2.4-2.4Zm0-5.8h13.2l-2.4 2.4H3.1l2.4-2.4Zm13.2-3.4H5.5L7.9 5h13.2l-2.4 2.4Z" fill="currentColor" />
    </svg>
  );
}

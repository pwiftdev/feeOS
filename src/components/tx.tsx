"use client";

import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Droplets,
  ExternalLink,
  HandCoins,
  WavesHorizontal,
  X,
  Info,
  Receipt,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import type { ProjectData, Transaction, TxType } from "@/lib/types";
import { Badge, CopyButton, Empty, Segmented, Skeleton, Tooltip } from "./ui";
import { cn, dateFmt, fmt, short, timeAgo, toUsd, usd } from "@/lib/format";
import { useProject } from "@/store/useApp";

export const TX_META: Record<TxType, { icon: typeof ArrowDownLeft; tone: string; name: string }> = {
  fee_deposit: { icon: ArrowDownLeft, tone: "text-pos bg-pos-soft", name: "Deposit" },
  manual_deposit: { icon: HandCoins, tone: "text-pos bg-pos-soft", name: "Deposit" },
  distribution: { icon: ArrowUpRight, tone: "text-orange bg-orange-soft", name: "Distribution" },
  swap: { icon: ArrowLeftRight, tone: "text-info bg-info-soft", name: "Swap" },
  withdrawal: { icon: ArrowUpRight, tone: "text-fg-2 bg-sunken", name: "Withdrawal" },
  liquidity: { icon: Droplets, tone: "text-orange bg-orange-soft", name: "Liquidity" },
  stream: { icon: WavesHorizontal, tone: "text-info bg-info-soft", name: "Stream" },
};

export function StatusBadge({ status }: { status: Transaction["status"] }) {
  if (status === "confirmed") return <Badge tone="pos" dot>Confirmed</Badge>;
  if (status === "pending") return <Badge tone="warn" dot>Pending</Badge>;
  return <Badge tone="neg" dot>Failed</Badge>;
}

export function TxIcon({ type }: { type: TxType }) {
  const m = TX_META[type];
  const I = m.icon;
  return (
    <span className={cn("size-8 rounded-[10px] flex items-center justify-center shrink-0", m.tone)}>
      <I className="size-4" strokeWidth={2} />
    </span>
  );
}

type SortKey = "time" | "amount";

export function TxTable({
  transactions,
  pageSize = 8,
  compact,
  showFilters = true,
  query = "",
  initialOpenId,
}: {
  transactions: Transaction[];
  pageSize?: number;
  compact?: boolean;
  showFilters?: boolean;
  query?: string;
  initialOpenId?: string | null;
}) {
  const [filter, setFilter] = useState<"all" | "in" | "out" | "swap">("all");
  const [status, setStatus] = useState<"all" | Transaction["status"]>("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "time", dir: "desc" });
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<Transaction | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const t = setTimeout(() => setLoading(false), 380);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (initialOpenId) {
      const t = transactions.find((x) => x.id === initialOpenId);
      if (t) setOpen(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOpenId]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    let r = transactions.filter((t) => {
      if (filter === "in" && t.amount <= 0) return false;
      if (filter === "out" && (t.amount >= 0 || t.type === "swap")) return false;
      if (filter === "swap" && t.type !== "swap") return false;
      if (status !== "all" && t.status !== status) return false;
      if (q && !(t.label + t.counterparty + t.signature + t.token).toLowerCase().includes(q)) return false;
      return true;
    });
    r = [...r].sort((a, b) => {
      const v = sort.key === "time" ? a.time - b.time : Math.abs(toUsd(a.amount, a.token)) - Math.abs(toUsd(b.amount, b.token));
      return sort.dir === "asc" ? v : -v;
    });
    return r;
  }, [transactions, filter, status, sort, query]);

  useEffect(() => setPage(0), [filter, status, query, sort]);

  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const pageRows = rows.slice(page * pageSize, page * pageSize + pageSize);

  const toggleSort = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "desc" }));
  const SortIcon = ({ k }: { k: SortKey }) =>
    sort.key !== k ? <ArrowUpDown className="size-3 text-faint" /> : sort.dir === "asc" ? <ChevronUp className="size-3.5 text-orange" /> : <ChevronDown className="size-3.5 text-orange" />;

  return (
    <div>
      {showFilters && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 pb-3">
          <Segmented
            layoutId={`txf-${compact ? "c" : "f"}`}
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "All" },
              { value: "in", label: "Inflows" },
              { value: "out", label: "Outflows" },
              { value: "swap", label: "Swaps" },
            ]}
          />
          {!compact && (
            <Segmented
              layoutId="txs"
              value={status}
              onChange={setStatus}
              options={[
                { value: "all", label: "Any status" },
                { value: "confirmed", label: "Confirmed" },
                { value: "pending", label: "Pending" },
                { value: "failed", label: "Failed" },
              ]}
            />
          )}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-[13px] min-w-[720px]">
          <thead>
            <tr className="border-y border-line bg-surface-2 text-[11.5px] uppercase tracking-[0.05em] text-faint">
              <th className="text-left font-medium py-2.5 pl-5">Transaction</th>
              <th className="text-left font-medium py-2.5">Recipient</th>
              <th className="text-right font-medium py-2.5">
                <button onClick={() => toggleSort("amount")} className="inline-flex items-center gap-1 uppercase hover:text-fg">
                  Amount <SortIcon k="amount" />
                </button>
              </th>
              <th className="text-left font-medium py-2.5 pl-8">
                <button onClick={() => toggleSort("time")} className="inline-flex items-center gap-1 uppercase hover:text-fg">
                  Time <SortIcon k="time" />
                </button>
              </th>
              <th className="text-left font-medium py-2.5">Status</th>
              <th className="text-right font-medium py-2.5 pr-5">Explorer</th>
            </tr>
          </thead>
          <tbody>
            {loading
              ? Array.from({ length: Math.min(pageSize, 5) }).map((_, i) => (
                  <tr key={i} className="border-b border-line last:border-0">
                    <td className="py-3 pl-5">
                      <div className="flex items-center gap-3">
                        <Skeleton className="size-8 rounded-[10px]" />
                        <Skeleton className="h-3.5 w-40" />
                      </div>
                    </td>
                    <td><Skeleton className="h-3.5 w-28" /></td>
                    <td><Skeleton className="h-3.5 w-20 ml-auto" /></td>
                    <td className="pl-8"><Skeleton className="h-3.5 w-14" /></td>
                    <td><Skeleton className="h-5 w-20 rounded-full" /></td>
                    <td className="pr-5"><Skeleton className="h-3.5 w-16 ml-auto" /></td>
                  </tr>
                ))
              : pageRows.map((t) => (
                  <tr key={t.id} onClick={() => setOpen(t)} className="group border-b border-line last:border-0 hover:bg-hover/70 cursor-pointer transition-colors">
                    <td className="py-2.5 pl-5">
                      <div className="flex items-center gap-3">
                        <TxIcon type={t.type} />
                        <div className="min-w-0">
                          <div className="font-medium text-fg truncate">{t.label}</div>
                          <div className="mono text-[11.5px] text-faint">{short(t.signature, 5, 5)}</div>
                        </div>
                      </div>
                    </td>
                    <td className="text-fg-2">
                      <div className="truncate max-w-[200px]">{t.counterparty}</div>
                    </td>
                    <td className="text-right">
                      <div className={cn("mono font-medium", t.amount > 0 ? "text-pos" : "text-fg")}>
                        {fmt(t.amount, 2, { sign: true })} <span className="text-muted">{t.token}</span>
                      </div>
                      <div className="mono text-[11.5px] text-faint">{usd(Math.abs(toUsd(t.amount, t.token)))}</div>
                    </td>
                    <td className="pl-8 text-muted whitespace-nowrap">
                      <Tooltip content={dateFmt(t.time, true)}>
                        <span>{timeAgo(t.time)}</span>
                      </Tooltip>
                    </td>
                    <td>
                      <StatusBadge status={t.status} />
                    </td>
                    <td className="pr-5 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpen(t);
                        }}
                        className="press inline-flex items-center gap-1 text-[12.5px] text-muted hover:text-orange font-medium"
                      >
                        View <ExternalLink className="size-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
          </tbody>
        </table>
        {!loading && rows.length === 0 && <Empty icon={<Receipt />} title="No transactions match" body="Try a different filter or search term." />}
      </div>
      <div className="flex items-center justify-between px-5 py-3 border-t border-line text-[12.5px] text-muted">
        <span className="tnum">
          {rows.length === 0 ? "0" : `${page * pageSize + 1}–${Math.min(rows.length, (page + 1) * pageSize)}`} of {rows.length}
        </span>
        <div className="flex items-center gap-1">
          <button disabled={page === 0} onClick={() => setPage(page - 1)} className="press p-1.5 rounded-lg hover:bg-hover disabled:opacity-30" aria-label="Previous page">
            <ChevronLeft className="size-4" />
          </button>
          <span className="tnum px-1">
            {page + 1} / {pages}
          </span>
          <button disabled={page >= pages - 1} onClick={() => setPage(page + 1)} className="press p-1.5 rounded-lg hover:bg-hover disabled:opacity-30" aria-label="Next page">
            <ChevronRight className="size-4" />
          </button>
        </div>
      </div>
      <TxDrawer tx={open} onClose={() => setOpen(null)} />
    </div>
  );
}

export function TxDrawer({ tx, onClose, data: override }: { tx: Transaction | null; onClose: () => void; data?: ProjectData }) {
  const active = useProject().data;
  const data = override ?? active;
  useEffect(() => {
    if (!tx) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [tx, onClose]);
  const vault = data.vaults.find((v) => v.id === tx?.vaultId);
  const wf = data.workflows.find((w) => w.id === tx?.workflowId);
  return (
    <AnimatePresence>
      {tx && (
        <motion.div className="fixed inset-0 z-[90]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-black/15" onClick={onClose} />
          <motion.aside
            initial={{ x: 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 40, opacity: 0 }}
            transition={{ type: "spring", stiffness: 420, damping: 38 }}
            className="absolute right-3 top-3 bottom-3 w-[420px] max-w-[calc(100vw-24px)] bg-surface border border-line rounded-[22px] shadow-lg flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 h-14 border-b border-line">
              <span className="text-[14.5px] font-semibold">Transaction details</span>
              <button onClick={onClose} className="p-1.5 rounded-lg text-muted hover:text-fg hover:bg-hover" aria-label="Close">
                <X className="size-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              <div className="flex items-center gap-3">
                <TxIcon type={tx.type} />
                <div>
                  <div className="text-[15px] font-semibold">{tx.label}</div>
                  <div className="text-[12.5px] text-muted">{dateFmt(tx.time, true)}</div>
                </div>
              </div>
              <div className="mt-5 rounded-[16px] bg-surface-2 border border-line p-4">
                <div className="text-[12px] text-muted">Amount</div>
                <div className={cn("mono text-[28px] font-semibold tracking-[-0.03em] mt-1", tx.amount > 0 ? "text-pos" : "text-fg")}>
                  {fmt(tx.amount, tx.token === "USDC" ? 2 : 4, { sign: true })} <span className="text-[16px] text-muted">{tx.token}</span>
                </div>
                <div className="mono text-[12.5px] text-muted mt-0.5">≈ {usd(Math.abs(toUsd(tx.amount, tx.token)))}</div>
              </div>
              <dl className="mt-4 divide-y divide-line text-[13px]">
                {[
                  ["Status", <StatusBadge key="s" status={tx.status} />],
                  ["Type", TX_META[tx.type].name],
                  ["Counterparty", tx.counterparty],
                  ...(tx.counterpartyAddress ? [["Address", <span key="a" className="flex items-center gap-1 mono">{short(tx.counterpartyAddress, 6, 6)}<CopyButton text={tx.counterpartyAddress} label="Address copied" /></span>]] : []),
                  ["Vault", vault?.name ?? "—"],
                  ["Workflow", wf?.name ?? "—"],
                  ["Network fee", <span key="f" className="mono">{fmt(tx.fee, 6)} SOL</span>],
                  ["Signature", <span key="g" className="flex items-center gap-1 mono">{short(tx.signature, 8, 8)}<CopyButton text={tx.signature} label="Signature copied" /></span>],
                ].map(([k, v], i) => (
                  <div key={i} className="flex items-center justify-between gap-4 py-2.5">
                    <dt className="text-muted">{k}</dt>
                    <dd className="text-right text-fg min-w-0 truncate">{v}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-4 flex gap-2.5 rounded-[14px] bg-warn-soft border border-warn/20 p-3 text-[12.5px] text-fg-2">
                <Info className="size-4 text-warn shrink-0 mt-0.5" />
                <span>
                  This is a <strong>simulated</strong> transaction from the feeOS demo environment. It does not exist on Solana mainnet, so no block explorer link is available.
                </span>
              </div>
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

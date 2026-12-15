"use client";

import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Lock, Plus, Trash, X, Info, CircleCheck, TriangleExclamationPoint } from "lucide-react";
import type { FlowNodeData, Recipient, SplitOutput, Token } from "@/lib/types";
import { MODULE_MAP, CATEGORY_TONE, needsRecipient, metricLabel } from "@/lib/modules";
import { Button, Field, Input, Segmented, Select, Switch, Tooltip } from "../ui";
import { cn, fmt, short, SOL_PRICE } from "@/lib/format";
import { isValidAddress, uid } from "@/lib/random";
import { evaluateCondition } from "@/lib/engine";

const OUT_COLORS = ["#ff571a", "#ffab42", "#d93a0a", "#670f26", "#ff7a1a", "#b3261e", "#8a4b2a"];

function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="px-4 py-4 border-b border-line last:border-0">
      <div className="flex items-center justify-between mb-3">
        <span className="text-[11px] font-semibold uppercase tracking-[0.07em] text-faint">{title}</span>
        {right}
      </div>
      <div className="space-y-3">{children}</div>
    </div>
  );
}

function PctSlider({ value, onChange, disabled, color }: { value: number; onChange: (v: number) => void; disabled?: boolean; color: string }) {
  return (
    <div className="relative h-5 flex items-center">
      <div className="absolute inset-x-0 h-1.5 rounded-full bg-sunken" />
      <div className="absolute left-0 h-1.5 rounded-full" style={{ width: `${value}%`, background: color, opacity: disabled ? 0.5 : 1 }} />
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(+e.target.value)}
        className="relative w-full appearance-none bg-transparent cursor-pointer disabled:cursor-not-allowed [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_1px_3px_rgba(0,0,0,0.3),0_0_0_1px_rgba(0,0,0,0.06)] [&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-white [&::-moz-range-thumb]:border-0"
        aria-label="Percentage"
      />
    </div>
  );
}

export interface ConfigPanelProps {
  nodeId: string;
  data: FlowNodeData;
  recipients: Recipient[];
  lockedPct: Record<string, number>;
  vaultBalance: number;
  treasuryBalance: number;
  vaultAddress: string;
  onSave: (data: FlowNodeData) => void;
  onDelete: () => void;
  onClose: () => void;
  readOnly?: boolean;
}

export function ConfigPanel(p: ConfigPanelProps) {
  const [d, setD] = useState<FlowNodeData>(p.data);
  useEffect(() => setD(p.data), [p.nodeId, p.data]);
  const def = MODULE_MAP[d.moduleType];
  const tone = CATEGORY_TONE[def.category];
  const Icon = def.icon;
  const set = (patch: Partial<FlowNodeData>) => setD((x) => ({ ...x, ...patch }));
  const changed = JSON.stringify(d) !== JSON.stringify(p.data);

  // split helpers
  const outputs = d.outputs ?? [];
  const total = outputs.reduce((s, o) => s + (Number.isFinite(o.pct) ? o.pct : 0), 0);
  const remaining = +(100 - total).toFixed(2);
  const setOut = (id: string, patch: Partial<SplitOutput>) => set({ outputs: outputs.map((o) => (o.id === id ? { ...o, ...patch } : o)) });

  const addressError = useMemo(() => {
    if (!needsRecipient(d.moduleType) || d.recipientId) return null;
    if (!d.address) return "Choose a recipient or enter an address";
    return isValidAddress(d.address) ? null : "Not a valid Solana address";
  }, [d]);

  const errors: string[] = [];
  if (d.moduleType === "split") {
    if (Math.abs(remaining) > 0.001) errors.push(remaining > 0 ? `${fmt(remaining, 0)}% unallocated — allocations must equal exactly 100%.` : `Over-allocated by ${fmt(-remaining, 0)}% — allocations must equal exactly 100%.`);
    if (outputs.some((o) => !o.label.trim())) errors.push("Every output needs a name.");
    if (outputs.length === 0) errors.push("Add at least one destination.");
  }
  if (d.moduleType === "conditional" && ((d.thenPct ?? 0) > 100 || (d.elsePct ?? 0) > 100)) errors.push("Percentages cannot exceed 100%.");
  if (addressError && d.address) errors.push(addressError);
  if (!d.label.trim()) errors.push("Module name is required.");

  const cond = d.moduleType === "conditional" ? evaluateCondition(d, 100, { treasuryBalance: p.treasuryBalance, vaultBalance: p.vaultBalance }) : null;

  const recipientSelect = (
    <Field label="Recipient">
      <Select
        value={d.recipientId ?? "__custom"}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "__custom") set({ recipientId: undefined });
          else set({ recipientId: v, address: undefined });
        }}
        disabled={p.readOnly}
      >
        {p.recipients.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name} · {short(r.address)}
          </option>
        ))}
        <option value="__custom">Custom address…</option>
      </Select>
    </Field>
  );

  return (
    <motion.aside
      initial={{ x: 24, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: 24, opacity: 0 }}
      transition={{ type: "spring", stiffness: 420, damping: 38 }}
      className="absolute top-4 right-4 bottom-4 z-20 w-[352px] max-w-[calc(100%-32px)] bg-surface border border-line rounded-[20px] shadow-lg flex flex-col overflow-hidden"
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-start gap-3 px-4 pt-4 pb-3 border-b border-line">
        <span className="size-10 rounded-[12px] flex items-center justify-center shrink-0 [&>svg]:size-[18px] shadow-[inset_0_1px_0_rgba(255,255,255,0.6),inset_0_0_0_1px_rgba(0,0,0,0.04)]" style={{ color: tone.fg, background: `linear-gradient(160deg, rgba(255,255,255,0.7) 0%, ${tone.bg} 55%), ${tone.bg}` }}>
          <Icon strokeWidth={2} />
        </span>
        <div className="flex-1 min-w-0">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.07em]" style={{ color: tone.fg }}>
            {def.category} · {def.name}
          </div>
          <div className="text-[15px] font-semibold tracking-[-0.02em] truncate">{p.data.label}</div>
        </div>
        <button onClick={p.onClose} className="press p-1.5 -mr-1 rounded-lg text-muted hover:text-fg hover:bg-hover" aria-label="Close configuration">
          <X className="size-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        <Section title="Module">
          <Field label="Module name">
            <Input value={d.label} onChange={(e) => set({ label: e.target.value })} maxLength={32} />
          </Field>
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[13px] font-medium">Enabled</div>
              <div className="text-[12px] text-muted">Disabled modules hold funds in the vault</div>
            </div>
            <Switch checked={d.enabled} onChange={(v) => set({ enabled: v })} label="Enabled" />
          </div>
        </Section>

        {d.moduleType === "split" && (
          <>
            <Section
              title="Output destinations"
              right={
                <span className={cn("mono text-[12px] font-semibold", Math.abs(remaining) < 0.001 ? "text-pos" : "text-neg")}>
                  {fmt(total, 0)}% / 100%
                </span>
              }
            >
              {outputs.map((o, i) => {
                const locked = o.recipientId !== undefined && p.lockedPct[o.recipientId] !== undefined;
                const color = OUT_COLORS[i % OUT_COLORS.length];
                return (
                  <motion.div layout key={o.id} className={cn("rounded-[14px] border p-3", locked ? "border-orange/25 bg-orange-soft/40" : "border-line bg-surface-2")}>
                    <div className="flex items-center gap-2">
                      <span className="size-2 rounded-full shrink-0" style={{ background: color }} />
                      <input
                        value={o.label}
                        onChange={(e) => setOut(o.id, { label: e.target.value })}
                        className="flex-1 min-w-0 bg-transparent outline-none text-[13px] font-medium"
                        placeholder="Output name"
                        aria-label="Output name"
                      />
                      {locked ? (
                        <Tooltip content={`Locked at ${p.lockedPct[o.recipientId!]}% by an active commitment`} side="left">
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-orange-deep dark:text-orange-bright">
                            <Lock className="size-3" /> Locked
                          </span>
                        </Tooltip>
                      ) : (
                        <button onClick={() => set({ outputs: outputs.filter((x) => x.id !== o.id) })} className="press p-1 rounded-md text-faint hover:text-neg hover:bg-neg-soft" aria-label="Remove output">
                          <Trash className="size-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="mt-2.5 flex items-center gap-3">
                      <div className="flex-1">
                        <PctSlider value={o.pct} color={color} disabled={locked} onChange={(v) => setOut(o.id, { pct: v })} />
                      </div>
                      <div className="w-[74px]">
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={Number.isFinite(o.pct) ? o.pct : ""}
                          disabled={locked}
                          onChange={(e) => setOut(o.id, { pct: Math.max(0, Math.min(100, +e.target.value || 0)) })}
                          suffix="%"
                          mono
                          className="h-8 px-2.5"
                        />
                      </div>
                    </div>
                    <Select className="mt-2.5" value={o.recipientId ?? ""} disabled={locked} onChange={(e) => setOut(o.id, { recipientId: e.target.value || undefined })}>
                      <option value="">No linked recipient</option>
                      {p.recipients.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </Select>
                  </motion.div>
                );
              })}
              <Button
                size="sm"
                variant="secondary"
                className="w-full justify-center border-dashed"
                onClick={() => set({ outputs: [...outputs, { id: uid("o"), label: `Destination ${outputs.length + 1}`, pct: Math.max(0, remaining) }] })}
              >
                <Plus className="size-3.5" /> Add destination
              </Button>
            </Section>
            <Section title="Distribution preview" right={<span className="text-[11.5px] text-muted">per 100 SOL</span>}>
              <div className="flex h-2.5 rounded-full overflow-hidden bg-sunken">
                {outputs.map((o, i) => (
                  <motion.span key={o.id} layout style={{ width: `${Math.min(100, o.pct)}%`, background: OUT_COLORS[i % OUT_COLORS.length] }} />
                ))}
              </div>
              <div className="space-y-1.5">
                {outputs.map((o, i) => (
                  <div key={o.id} className="flex items-center gap-2 text-[12.5px]">
                    <span className="size-1.5 rounded-full" style={{ background: OUT_COLORS[i % OUT_COLORS.length] }} />
                    <span className="flex-1 truncate text-fg-2">{o.label || "Untitled"}</span>
                    <span className="mono text-fg">{fmt(o.pct, 2)} SOL</span>
                  </div>
                ))}
                <div className={cn("flex items-center gap-2 text-[12.5px] pt-1.5 border-t border-line", Math.abs(remaining) > 0.001 ? "text-neg" : "text-muted")}>
                  <span className="size-1.5 rounded-full bg-faint" />
                  <span className="flex-1">Remaining unallocated</span>
                  <span className="mono">{fmt(remaining, 0)}%</span>
                </div>
              </div>
            </Section>
          </>
        )}

        {d.moduleType === "conditional" && (
          <Section title="Rule">
            <div className="rounded-[14px] border border-line bg-surface-2 p-3 space-y-2.5">
              <div className="flex items-center gap-2 text-[12.5px]">
                <span className="w-11 shrink-0 mono font-semibold text-orange">IF</span>
                <Select className="flex-1" value={d.condMetric} onChange={(e) => set({ condMetric: e.target.value as FlowNodeData["condMetric"] })}>
                  <option value="treasury_balance">Treasury balance</option>
                  <option value="vault_balance">Vault balance</option>
                  <option value="incoming_amount">Incoming amount</option>
                  <option value="sol_price">SOL price (USD)</option>
                </Select>
              </div>
              <div className="flex items-center gap-2 text-[12.5px]">
                <span className="w-11 shrink-0" />
                <Select className="w-[120px]" value={d.condOp} onChange={(e) => set({ condOp: e.target.value as "lt" | "gt" })}>
                  <option value="lt">is below</option>
                  <option value="gt">is above</option>
                </Select>
                <Input type="number" className="flex-1" mono value={d.condValue ?? 0} onChange={(e) => set({ condValue: +e.target.value })} suffix={d.condMetric === "sol_price" ? "USD" : "SOL"} />
              </div>
              <div className="flex items-center gap-2 text-[12.5px]">
                <span className="w-11 shrink-0 mono font-semibold text-orange">THEN</span>
                <span className="text-muted">allocate</span>
                <Input type="number" className="w-[80px]" mono value={d.thenPct ?? 0} onChange={(e) => set({ thenPct: Math.max(0, Math.min(100, +e.target.value)) })} suffix="%" />
                <span className="text-muted">to</span>
                <Input className="flex-1" value={d.condTargetLabel ?? ""} onChange={(e) => set({ condTargetLabel: e.target.value })} />
              </div>
              <div className="flex items-center gap-2 text-[12.5px]">
                <span className="w-11 shrink-0 mono font-semibold text-amber">ELSE</span>
                <span className="text-muted">allocate</span>
                <Input type="number" className="w-[80px]" mono value={d.elsePct ?? 0} onChange={(e) => set({ elsePct: Math.max(0, Math.min(100, +e.target.value)) })} suffix="%" />
                <span className="text-muted truncate">to {d.condTargetLabel || "target"}</span>
              </div>
            </div>
            <p className="text-[12.5px] text-muted leading-relaxed">
              IF {metricLabel(d.condMetric).toLowerCase()} is {d.condOp === "lt" ? "below" : "above"} {d.condValue} {d.condMetric === "sol_price" ? "USD" : "SOL"} THEN allocate {d.thenPct}% to {d.condTargetLabel || "target"} ELSE allocate {d.elsePct}%. The remainder flows through the second output.
            </p>
            {cond && (
              <div className="flex gap-2 rounded-[12px] bg-info-soft border border-info/15 p-2.5 text-[12px] text-fg-2">
                <Info className="size-3.5 text-info mt-0.5 shrink-0" />
                <span>
                  Right now {metricLabel(d.condMetric).toLowerCase()} is <span className="mono">{fmt(cond.value)}</span> → condition {cond.ok ? "met" : "not met"} → <strong>{cond.pct}%</strong> to {d.condTargetLabel || "target"}.
                </span>
              </div>
            )}
          </Section>
        )}

        {needsRecipient(d.moduleType) && (
          <Section title="Recipient">
            {recipientSelect}
            {!d.recipientId && (
              <Field label="Wallet address" error={d.address ? addressError : null} hint="Base58 Solana address">
                <Input mono value={d.address ?? ""} onChange={(e) => set({ address: e.target.value.trim() })} placeholder="e.g. 9xQe…" invalid={!!(d.address && addressError)} />
              </Field>
            )}
            {d.recipientId && (
              <div className="rounded-[12px] bg-surface-2 border border-line px-3 py-2.5 text-[12.5px]">
                <div className="text-muted">Wallet address</div>
                <div className="mono mt-0.5 break-all text-fg">{p.recipients.find((r) => r.id === d.recipientId)?.address}</div>
              </div>
            )}
            <Field label="Token">
              <Segmented layoutId={`tok-${p.nodeId}`} value={(d.token ?? "SOL") as Token} onChange={(v) => set({ token: v })} options={[{ value: "SOL", label: "SOL" }, { value: "USDC", label: "USDC" }, { value: "FEE", label: "$FEE" }]} />
            </Field>
          </Section>
        )}

        {["transfer", "fund_treasury", "multisig_send", "bounty", "wallet", "squads", "treasury_vault", "community_vault"].includes(d.moduleType) && (
          <Section title="Execution">
            {d.moduleType === "transfer" && (
              <>
                <Field label="Amount">
                  <Segmented
                    layoutId={`amt-${p.nodeId}`}
                    value={d.amountMode ?? "all"}
                    onChange={(v) => set({ amountMode: v })}
                    options={[
                      { value: "all", label: "All incoming" },
                      { value: "percent", label: "Percent" },
                      { value: "fixed", label: "Fixed" },
                    ]}
                  />
                </Field>
                {d.amountMode && d.amountMode !== "all" && (
                  <Input type="number" mono value={d.amountValue ?? 0} onChange={(e) => set({ amountValue: +e.target.value })} suffix={d.amountMode === "percent" ? "%" : d.token ?? "SOL"} />
                )}
              </>
            )}
            <Field label="Execution frequency">
              <Select value={d.frequency ?? "instant"} onChange={(e) => set({ frequency: e.target.value as FlowNodeData["frequency"] })}>
                <option value="instant">Instantly, on every distribution</option>
                <option value="hourly">Batched hourly</option>
                <option value="daily">Batched daily</option>
                <option value="weekly">Batched weekly</option>
              </Select>
            </Field>
            <Field label="Minimum distribution threshold" hint="Smaller amounts accumulate until the threshold is met.">
              <Input type="number" mono value={d.minThreshold ?? 0} step={0.1} min={0} onChange={(e) => set({ minThreshold: Math.max(0, +e.target.value) })} suffix={d.token ?? "SOL"} />
            </Field>
          </Section>
        )}

        {d.moduleType === "swap" && (
          <Section title="Conversion">
            <div className="grid grid-cols-2 gap-2.5">
              <Field label="From">
                <Select value={d.fromToken} onChange={(e) => set({ fromToken: e.target.value as Token })}>
                  <option>SOL</option>
                  <option>USDC</option>
                </Select>
              </Field>
              <Field label="To">
                <Select value={d.toToken} onChange={(e) => set({ toToken: e.target.value as Token })}>
                  <option>USDC</option>
                  <option>SOL</option>
                  <option value="FEE">$FEE</option>
                </Select>
              </Field>
            </div>
            <Field label="Max slippage">
              <Segmented layoutId={`slip-${p.nodeId}`} value={String(d.slippage ?? 0.5)} onChange={(v) => set({ slippage: +v })} options={["0.1", "0.5", "1"].map((v) => ({ value: v, label: `${v}%` }))} />
            </Field>
            <div className="rounded-[12px] bg-surface-2 border border-line px-3 py-2.5 text-[12.5px] space-y-1">
              <div className="flex justify-between"><span className="text-muted">Route</span><span>Jupiter aggregator (simulated)</span></div>
              <div className="flex justify-between"><span className="text-muted">Assumed rate</span><span className="mono">1 SOL = {fmt(SOL_PRICE)} USDC</span></div>
            </div>
          </Section>
        )}

        {d.moduleType === "threshold" && (
          <Section title="Threshold">
            <Field label="Release funds when balance reaches" hint="Below this amount, funds accumulate in the vault.">
              <Input type="number" mono value={d.threshold ?? 0} onChange={(e) => set({ threshold: Math.max(0, +e.target.value) })} suffix="SOL" />
            </Field>
          </Section>
        )}
        {d.moduleType === "schedule" && (
          <Section title="Schedule">
            <Field label="Execute">
              <Segmented layoutId={`cron-${p.nodeId}`} value={d.cron ?? "daily"} onChange={(v) => set({ cron: v })} options={["hourly", "daily", "weekly", "monthly"].map((v) => ({ value: v as NonNullable<FlowNodeData["cron"]>, label: v[0].toUpperCase() + v.slice(1) }))} />
            </Field>
          </Section>
        )}
        {d.moduleType === "spending_limit" && (
          <Section title="Limit">
            <div className="grid grid-cols-[1fr_120px] gap-2.5">
              <Field label="Maximum outflow">
                <Input type="number" mono value={d.limit ?? 0} onChange={(e) => set({ limit: Math.max(0, +e.target.value) })} suffix="SOL" />
              </Field>
              <Field label="Per">
                <Select value={d.limitPeriod} onChange={(e) => set({ limitPeriod: e.target.value as FlowNodeData["limitPeriod"] })}>
                  <option value="day">Day</option>
                  <option value="week">Week</option>
                  <option value="month">Month</option>
                </Select>
              </Field>
            </div>
          </Section>
        )}
        {(d.moduleType === "add_liquidity" || d.moduleType === "external_protocol") && (
          <Section title="Protocol">
            <Field label="Protocol">
              <Select value={d.protocol} onChange={(e) => set({ protocol: e.target.value })}>
                {(d.moduleType === "add_liquidity" ? ["Meteora", "Raydium", "PumpSwap"] : ["Kamino", "Marginfi", "Drift"]).map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </Select>
            </Field>
            {d.moduleType === "add_liquidity" && (
              <Field label="Pool">
                <Input value={d.pool ?? ""} onChange={(e) => set({ pool: e.target.value })} />
              </Field>
            )}
          </Section>
        )}
        {d.moduleType === "stream" && (
          <Section title="Stream">
            <Field label="Vesting duration">
              <Input type="number" mono value={d.streamDays ?? 30} onChange={(e) => set({ streamDays: Math.max(1, +e.target.value) })} suffix="days" />
            </Field>
          </Section>
        )}
        {def.category === "source" && (
          <Section title="Source">
            {d.moduleType === "creator_fees" && (
              <Field label="Launch platform">
                <Select value={d.sourcePlatform} onChange={(e) => set({ sourcePlatform: e.target.value })}>
                  {["Pump.fun", "Tech.fun", "Bags"].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </Select>
              </Field>
            )}
            {d.moduleType === "lp_fees" && (
              <Field label="Position">
                <Input value={d.pool ?? ""} onChange={(e) => set({ pool: e.target.value })} />
              </Field>
            )}
            <div className="text-[12.5px] text-muted leading-relaxed">Revenue from this source is deposited into the connected feeOS vault before any distribution logic runs.</div>
          </Section>
        )}
        {d.moduleType === "vault" && (
          <Section title="Vault">
            <div className="rounded-[12px] bg-surface-2 border border-line px-3 py-2.5 text-[12.5px] space-y-1.5">
              <div className="flex justify-between"><span className="text-muted">Balance</span><span className="mono">{fmt(p.vaultBalance)} SOL</span></div>
              <div className="flex justify-between"><span className="text-muted">Address</span><span className="mono">{short(p.vaultAddress, 6, 6)}</span></div>
              <div className="flex justify-between"><span className="text-muted">Custody</span><span>Program-derived (non-custodial)</span></div>
            </div>
            <p className="text-[12.5px] text-muted leading-relaxed">Revenue commitments apply only to funds received by this vault.</p>
          </Section>
        )}
      </div>

      <div className="border-t border-line p-3 bg-surface-2">
        {errors.length > 0 ? (
          <div className="flex gap-2 text-[12px] text-neg mb-2.5 px-1">
            <TriangleExclamationPoint className="size-3.5 mt-0.5 shrink-0" />
            <span>{errors[0]}</span>
          </div>
        ) : changed ? (
          <div className="flex gap-2 text-[12px] text-muted mb-2.5 px-1">
            <Info className="size-3.5 mt-0.5 shrink-0" /> Unsaved module changes
          </div>
        ) : (
          <div className="flex gap-2 text-[12px] text-pos mb-2.5 px-1">
            <CircleCheck className="size-3.5 mt-0.5 shrink-0" /> Configuration valid
          </div>
        )}
        <div className="flex items-center gap-2">
          <Button variant="danger" size="sm" onClick={p.onDelete} disabled={p.readOnly}>
            <Trash className="size-3.5" /> Delete
          </Button>
          <div className="flex-1" />
          {changed && (
            <Button size="sm" variant="ghost" onClick={() => setD(p.data)}>
              Reset
            </Button>
          )}
          <Button size="sm" variant="primary" disabled={!changed || errors.length > 0 || p.readOnly} onClick={() => p.onSave(d)}>
            Save changes
          </Button>
        </div>
      </div>
    </motion.aside>
  );
}

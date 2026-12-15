"use client";

import { memo } from "react";
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from "@xyflow/react";
import { sol } from "@/lib/api";
import { cn } from "@/lib/format";
import { useStudio, type SEdge } from "./context";

export const StudioEdge = memo(function StudioEdge({ id, source, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data }: EdgeProps<SEdge>) {
  const ui = useStudio();
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, curvature: 0.42 });
  const fromSource = source === "source";
  const legId = target.startsWith("leg:") ? target.slice(4) : null;
  const row = legId ? ui.preview[legId] : null;
  const known = ui.claim !== null;
  const dead = (known && !!row?.skipped) || (target === "keep" && ui.keep.bps === 0 && (!known || ui.keep.lamports === 0n));
  const stage = ui.sim?.stage ?? -1;
  const flowing = !dead && (fromSource ? stage === 1 : stage === 2);
  const done = !dead && (fromSource ? stage > 1 : stage > 2);
  const simIdle = ui.sim?.running && !flowing && !done;
  const hovered = ui.hoverIds?.has(source) && ui.hoverIds?.has(target);
  const dimmed = ui.hoverIds && !hovered;
  const color = legId ? ui.legColor(legId) : "#ff571a";
  const amount = fromSource ? ui.sim?.lamports ?? ui.claim : legId ? row?.lamports : ui.keep.lamports;
  const stroke = flowing || done ? color : dead ? "var(--line-strong)" : "rgba(255,87,26,0.55)";
  const width = flowing ? 3 : hovered ? 2.5 : 1.8;

  return (
    <>
      <g style={{ opacity: dimmed || simIdle ? 0.22 : 1, transition: "opacity 200ms" }}>
        {(hovered || flowing) && <path d={path} fill="none" stroke={color} strokeOpacity={0.14} strokeWidth={width + 8} strokeLinecap="round" />}
        <BaseEdge
          id={id}
          path={path}
          style={{ stroke, strokeWidth: width, strokeDasharray: dead ? "5 5" : undefined, animation: dead ? "dash-flow 1.2s linear infinite" : undefined }}
          interactionWidth={18}
        />
        {!dead &&
          Array.from({ length: flowing ? 4 : 2 }).map((_, k) => (
            <circle key={`${k}-${flowing ? "f" : "a"}`} r={flowing ? 3.6 : 2.6} fill={flowing ? "#fff" : color} stroke={color} strokeWidth={flowing ? 2 : 0} className="motion-particle">
              <animateMotion dur={flowing ? "0.9s" : "2.8s"} repeatCount="indefinite" begin={`-${(k * (flowing ? 0.9 : 2.8)) / (flowing ? 4 : 2)}s`} path={path} />
            </circle>
          ))}
      </g>
      <EdgeLabelRenderer>
        {(data?.label || amount !== undefined) && (
          <div
            className="nodrag nopan absolute"
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`, opacity: dimmed || simIdle ? 0.3 : 1, transition: "opacity 200ms" }}
          >
            <span
              className={cn(
                "inline-flex items-center h-[22px] px-2 rounded-full border text-[11px] font-semibold mono shadow-xs whitespace-nowrap transition-colors",
                (flowing || done) && amount ? "bg-orange text-white border-orange" : hovered ? "bg-orange-soft text-orange-deep border-orange/30 dark:text-orange-bright" : "bg-surface text-fg-2 border-line",
              )}
            >
              {(flowing || done) && amount !== null && amount !== undefined ? sol(amount, 4) : data?.label}
            </span>
          </div>
        )}
      </EdgeLabelRenderer>
    </>
  );
});

export const edgeTypes = { studio: StudioEdge };

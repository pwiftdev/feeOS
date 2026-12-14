"use client";

import { memo } from "react";
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from "@xyflow/react";
import { X } from "lucide-react";
import { useFlowUI, type FEdge } from "./context";
import { cn, fmt } from "@/lib/format";

export const FlowEdge = memo(function FlowEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected }: EdgeProps<FEdge>) {
  const ui = useFlowUI();
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, curvature: 0.42 });
  const active = ui.activeEdges.has(id);
  const hovered = ui.hoverEdges?.has(id);
  const dimmed = ui.hoverEdges && !hovered;
  const flowing = ui.sim?.flowingEdges.has(id);
  const done = ui.sim?.doneEdges.has(id);
  const simIdle = ui.sim?.running && !flowing && !done;
  const label = ui.edgeLabels[id];
  const amt = ui.sim?.edgeAmount[id];
  const stroke = flowing || done ? "#ff571a" : active ? "rgba(255,87,26,0.55)" : "var(--line-strong)";
  const width = flowing ? 3 : hovered || selected ? 2.5 : active ? 1.8 : 1.5;

  return (
    <>
      <g style={{ opacity: dimmed || simIdle ? 0.22 : 1, transition: "opacity 200ms" }}>
        {(selected || hovered || flowing) && <path d={path} fill="none" stroke="#ff571a" strokeOpacity={0.14} strokeWidth={width + 8} strokeLinecap="round" />}
        <BaseEdge
          id={id}
          path={path}
          style={{
            stroke,
            strokeWidth: width,
            strokeDasharray: active || flowing || done ? undefined : "5 5",
            animation: active || flowing ? undefined : "dash-flow 1.2s linear infinite",
          }}
          interactionWidth={22}
        />
        {(active || flowing) &&
          Array.from({ length: flowing ? 4 : 2 }).map((_, k) => (
            <circle key={`${k}-${flowing ? "f" : "a"}`} r={flowing ? 3.6 : 2.6} fill={flowing ? "#fff" : "#ff571a"} stroke="#ff571a" strokeWidth={flowing ? 2 : 0} className="motion-particle">
              <animateMotion dur={flowing ? "0.9s" : "2.8s"} repeatCount="indefinite" begin={`${(k * (flowing ? 0.9 : 2.8)) / (flowing ? 4 : 2)}s`} path={path} />
            </circle>
          ))}
      </g>
      <EdgeLabelRenderer>
        {(label || amt || selected) && (
          <div
            className="nodrag nopan absolute flex items-center gap-1"
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`, pointerEvents: "all", opacity: dimmed || simIdle ? 0.3 : 1, transition: "opacity 200ms" }}
          >
            {(label || amt) && (
              <span
                className={cn(
                  "inline-flex items-center h-[22px] px-2 rounded-full border text-[11px] font-semibold mono shadow-xs whitespace-nowrap transition-colors",
                  amt && (flowing || done) ? "bg-orange text-white border-orange" : selected || hovered ? "bg-orange-soft text-orange-deep border-orange/30 dark:text-orange-bright" : "bg-surface text-fg-2 border-line",
                )}
              >
                {amt && (flowing || done) ? `${fmt(amt.amount, 2)} ${amt.token}` : label}
              </span>
            )}
            {selected && !ui.sim && (
              <button
                onClick={() => ui.removeEdge(id)}
                className="press size-[22px] rounded-full bg-surface border border-line shadow-xs flex items-center justify-center text-muted hover:text-neg hover:border-neg/30"
                aria-label="Delete connection"
              >
                <X className="size-3" />
              </button>
            )}
          </div>
        )}
      </EdgeLabelRenderer>
    </>
  );
});

export const edgeTypes = { flow: FlowEdge };

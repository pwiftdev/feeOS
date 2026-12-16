"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useSession } from "@/components/session/Session";
import type { Automation } from "@/lib/api";

export interface SetupStep {
  key: "coin" | "run" | "deploy";
  label: string;
  done: boolean;
  href: string;
  next: string;
}

export interface Setup {
  steps: SetupStep[];
  done: number;
  total: number;
  current: SetupStep | null;
  deployment: Automation | null;
  ready: boolean;
}

// Where a creator is on the path from "connected" to "automated", computed from real data:
// a saved flow, a completed run of it, and an active deployment. Refreshed on navigation.
export function useSetup(): Setup {
  const { session, flow, api } = useSession();
  const pathname = usePathname();
  const [ran, setRan] = useState(false);
  const [deployment, setDeployment] = useState<Automation | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!api || !session || !flow) {
      setRan(false);
      setDeployment(null);
      setReady(!!session);
      return;
    }
    const controller = new AbortController();
    void Promise.all([
      api.runs(controller.signal).catch(() => null),
      api.automation(flow.mint, controller.signal).catch(() => null),
    ]).then(([runs, status]) => {
      if (controller.signal.aborted) return;
      setRan(!!runs?.runs.some((run) => run.mint === flow.mint && run.steps[0]?.status === "confirmed"));
      setDeployment(status?.deployment ?? null);
      setReady(true);
    });
    return () => controller.abort();
  }, [api, session, flow, pathname]);

  const active = deployment?.state === "active";
  const inSetup = deployment?.state === "setup";
  const steps: SetupStep[] = [
    { key: "coin", label: "Design your flow", done: !!flow, href: "/flow", next: "Pick your coin" },
    { key: "run", label: "Run it once", done: ran || active, href: "/flow", next: "Run your flow once" },
    {
      key: "deploy",
      label: "Automate",
      done: active,
      href: "/automation",
      next: inSetup ? "Finish deploying" : "Deploy automation",
    },
  ];
  const done = steps.filter((step) => step.done).length;
  return { steps, done, total: steps.length, current: steps.find((step) => !step.done) ?? null, deployment, ready };
}

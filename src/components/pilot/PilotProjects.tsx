"use client";

import { useEffect, useState } from "react";
import { Badge, Button, Card, Field, Input } from "@/components/ui";
import { short } from "@/lib/format";
import type { PilotApi, PilotDraft, PilotProject } from "@/lib/pilot/api";
import { validSolanaAddress } from "@/lib/pilot/split";
import { PilotSplit } from "./PilotSplit";

const statusTone = {
  pending: "orange",
  approved: "pos",
  rejected: "neg",
} as const;

type Details = { project: PilotProject; draft: PilotDraft | null };

function ProjectDetail({
  api,
  mint,
  onError,
}: {
  api: PilotApi;
  mint: string;
  onError: (error: unknown) => string;
}) {
  const [detail, setDetail] = useState<Details | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const request = new AbortController();
    api
      .project(mint, request.signal)
      .then((result) => {
        if (!request.signal.aborted) setDetail(result);
      })
      .catch((failure) => {
        if (!request.signal.aborted) setError(onError(failure));
      });
    return () => request.abort();
  }, [api, mint, onError]);

  if (error)
    return (
      <p className="text-sm text-neg" role="alert">
        {error}
      </p>
    );
  if (!detail)
    return (
      <p className="text-sm text-muted" role="status">
        Loading project…
      </p>
    );
  const { project, draft } = detail;
  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold">Project details</h2>
          <Badge tone={statusTone[project.status]}>{project.status}</Badge>
        </div>
        <dl className="space-y-2 text-sm">
          <div>
            <dt className="text-muted">Pump.fun mint</dt>
            <dd className="mono break-all">{project.mint}</dd>
          </div>
          <div>
            <dt className="text-muted">Fee asset</dt>
            <dd className="mono break-all">
              {project.quoteMint ===
              "So11111111111111111111111111111111111111112"
                ? "SOL"
                : project.quoteMint}
            </dd>
          </div>
        </dl>
        {project.status === "pending" && (
          <p className="text-sm text-muted">
            An operator will verify your application before you can save a
            split.
          </p>
        )}
        {project.status === "rejected" && (
          <p className="text-sm text-muted">Your application was declined.</p>
        )}
      </Card>
      {project.status === "approved" && (
        <PilotSplit
          key={`${mint}:${draft?.version ?? 0}`}
          api={api}
          project={project}
          draft={draft}
          onError={onError}
        />
      )}
    </div>
  );
}

export function PilotProjects({
  api,
  onError,
}: {
  api: PilotApi;
  onError: (error: unknown) => string;
}) {
  const [projects, setProjects] = useState<PilotProject[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [mint, setMint] = useState("");
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const request = new AbortController();
    api
      .projects(request.signal)
      .then(({ projects }) => {
        if (request.signal.aborted) return;
        setProjects(projects);
        setSelected((current) =>
          projects.some((project) => project.mint === current)
            ? current
            : (projects[0]?.mint ?? null),
        );
      })
      .catch((failure) => {
        if (!request.signal.aborted) setError(onError(failure));
      })
      .finally(() => {
        if (!request.signal.aborted) setLoading(false);
      });
    return () => request.abort();
  }, [api, onError, revision]);

  async function apply() {
    if (applying || loading) return;
    if (!validSolanaAddress(mint.trim()))
      return setError("Enter a valid Pump.fun mint address.");
    setApplying(true);
    setError("");
    try {
      const { project } = await api.apply(mint.trim());
      setProjects((current) => [
        project,
        ...current.filter(({ mint }) => mint !== project.mint),
      ]);
      setSelected(project.mint);
      setMint("");
    } catch (failure) {
      setError(onError(failure));
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="mt-5 grid items-start gap-5 lg:grid-cols-[320px_1fr]">
      <div className="space-y-4">
        <Card className="space-y-4 p-5">
          <h2 className="font-semibold">Apply for a project</h2>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void apply();
            }}
          >
            <Field label="Pump.fun mint">
              <Input
                aria-label="Pump.fun mint"
                value={mint}
                onChange={(event) => setMint(event.target.value)}
                maxLength={44}
                autoComplete="off"
                mono
              />
            </Field>
            <Button
              type="submit"
              variant="primary"
              loading={applying}
              disabled={loading}
            >
              Submit application
            </Button>
          </form>
          {error && (
            <p className="text-sm text-neg" role="alert">
              {error}
            </p>
          )}
        </Card>
        <Card className="space-y-3 p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">Your projects</h2>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              loading={loading}
              disabled={applying}
              onClick={() => {
                setError("");
                setLoading(true);
                setRevision((value) => value + 1);
              }}
            >
              Refresh
            </Button>
          </div>
          {projects.length ? (
            projects.map((project) => (
              <Button
                key={project.mint}
                type="button"
                className="w-full justify-between"
                aria-pressed={selected === project.mint}
                variant={selected === project.mint ? "secondary" : "ghost"}
                onClick={() => setSelected(project.mint)}
              >
                <span className="mono" title={project.mint}>
                  {short(project.mint, 8, 6)}
                </span>
                <Badge tone={statusTone[project.status]}>
                  {project.status}
                </Badge>
              </Button>
            ))
          ) : (
            <p className="text-sm text-muted">
              {loading
                ? "Loading projects…"
                : "Your applications will appear here."}
            </p>
          )}
        </Card>
      </div>
      {selected && (
        <ProjectDetail
          key={`${selected}:${revision}`}
          mint={selected}
          api={api}
          onError={onError}
        />
      )}
    </div>
  );
}

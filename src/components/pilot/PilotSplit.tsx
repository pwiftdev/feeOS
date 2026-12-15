"use client";

import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button, Card, Field, Input } from "@/components/ui";
import { short } from "@/lib/format";
import { PilotActivation } from "./PilotActivation";
import {
  PilotApiError,
  type PilotApi,
  type PilotDraft,
  type PilotProject,
  type Preview,
} from "@/lib/pilot/api";
import {
  buildSplitGraph,
  formatBaseUnits,
  MAX_SPLIT_RECIPIENTS,
  readSplitGraph,
  SplitInputError,
  type SplitRow,
} from "@/lib/pilot/split";

type EditorProps = {
  api: PilotApi;
  project: PilotProject;
  onError: (error: unknown) => string;
};
const emptyRows: SplitRow[] = [{ address: "", share: "100" }];

export function PilotSplit({
  draft,
  ...props
}: EditorProps & { draft: PilotDraft | null }) {
  const saved = draft ? readSplitGraph(draft.graph) : null;
  if (draft && !saved)
    return (
      <Card className="p-5">
        <h2 className="font-semibold">Fee split draft</h2>
        <p className="mt-1 text-sm text-neg" role="alert">
          This draft cannot be opened in the pilot editor.
        </p>
      </Card>
    );
  return (
    <SplitEditor
      {...props}
      initialRows={saved}
      initialVersion={draft?.version ?? 0}
    />
  );
}

function SplitEditor({
  api,
  project,
  initialRows,
  initialVersion,
  onError,
}: EditorProps & { initialRows: SplitRow[] | null; initialVersion: number }) {
  const [rows, setRows] = useState(initialRows ?? emptyRows);
  const [savedRows, setSavedRows] = useState(() =>
    initialRows ? JSON.stringify(initialRows) : "",
  );
  const [version, setVersion] = useState(initialVersion);
  const [amount, setAmount] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<"save" | "preview" | "reload" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  const unchanged = savedRows === JSON.stringify(rows);

  function edit(next: SplitRow[]) {
    setRows(next);
    setPreview(null);
    setNotice("");
  }

  function update(index: number, patch: Partial<SplitRow>) {
    edit(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  function handleError(failure: unknown) {
    setConflict(
      failure instanceof PilotApiError && failure.code === "version_conflict",
    );
    setError(
      failure instanceof SplitInputError ? failure.message : onError(failure),
    );
  }

  async function save() {
    if (busy) return;
    setBusy("save");
    setError("");
    setNotice("");
    try {
      const graph = buildSplitGraph(rows, project.mint, project.quoteMint);
      const result = await api.saveDraft(project.mint, version, graph);
      setVersion(result.draft.version);
      setSavedRows(JSON.stringify(rows));
      setConflict(false);
      setNotice("Draft saved.");
    } catch (failure) {
      handleError(failure);
    } finally {
      setBusy(null);
    }
  }

  async function reload() {
    setBusy("reload");
    setError("");
    try {
      const { draft } = await api.project(project.mint);
      const latest = draft ? readSplitGraph(draft.graph) : null;
      if (draft && !latest)
        throw new SplitInputError(
          "This draft cannot be opened in the pilot editor.",
        );
      edit(latest ?? emptyRows);
      setSavedRows(latest ? JSON.stringify(latest) : "");
      setVersion(draft?.version ?? 0);
      setConflict(false);
    } catch (failure) {
      setError(
        failure instanceof SplitInputError ? failure.message : onError(failure),
      );
    } finally {
      setBusy(null);
    }
  }

  async function runPreview() {
    if (busy || !version || !unchanged) return;
    setBusy("preview");
    setError("");
    setPreview(null);
    try {
      setPreview(await api.preview(project.mint, version, amount.trim()));
    } catch (failure) {
      handleError(failure);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <Card className="space-y-5 p-5">
        <div>
          <h2 className="font-semibold">Fee split draft</h2>
          <p className="mt-1 text-sm text-muted">
            Split the project’s fee asset across up to five wallets.
          </p>
        </div>
        <div
          className="flex flex-wrap items-center gap-2 text-xs text-muted"
          aria-label="Fee flow"
        >
          {["Pump.fun", "Project wallet", "Percentage split", "Recipients"].map(
            (step, index) => (
              <span className="flex items-center gap-2" key={step}>
                {index > 0 && <ArrowRight aria-hidden className="size-3" />}
                <span className="rounded-lg border border-line bg-surface-2 px-2.5 py-1.5">
                  {step}
                </span>
              </span>
            ),
          )}
        </div>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {rows.map((row, index) => (
            <div
              key={index}
              className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_112px_auto]"
            >
              <Field label={`Recipient ${index + 1}`}>
                <Input
                  aria-label={`Recipient ${index + 1}`}
                  value={row.address}
                  onChange={(event) =>
                    update(index, { address: event.target.value })
                  }
                  maxLength={44}
                  disabled={!!busy}
                  mono
                />
              </Field>
              <Field label={`Share ${index + 1} (%)`}>
                <Input
                  aria-label={`Share ${index + 1} (%)`}
                  value={row.share}
                  onChange={(event) =>
                    update(index, { share: event.target.value })
                  }
                  inputMode="decimal"
                  maxLength={6}
                  disabled={!!busy}
                />
              </Field>
              {rows.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove recipient ${index + 1}`}
                  disabled={!!busy}
                  onClick={() => edit(rows.filter((_, n) => n !== index))}
                >
                  Remove
                </Button>
              )}
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={!!busy || rows.length >= MAX_SPLIT_RECIPIENTS}
              onClick={() => edit([...rows, { address: "", share: "" }])}
            >
              Add recipient
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={!!busy || unchanged || conflict}
              loading={busy === "save"}
            >
              Save draft
            </Button>
            {conflict && (
              <Button
                type="button"
                loading={busy === "reload"}
                onClick={reload}
              >
                Reload saved draft
              </Button>
            )}
          </div>
        </form>
        {notice && (
          <p className="text-sm text-pos" role="status">
            {notice}
          </p>
        )}
        {error && (
          <p className="text-sm text-neg" role="alert">
            {error}
          </p>
        )}
        <form
          className="space-y-3 border-t border-line pt-4"
          onSubmit={(event) => {
            event.preventDefault();
            void runPreview();
          }}
        >
          <h3 className="text-sm font-semibold">Payout preview</h3>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Amount in fee asset">
              <Input
                aria-label="Amount in fee asset"
                value={amount}
                onChange={(event) => {
                  setAmount(event.target.value);
                  setPreview(null);
                }}
                inputMode="decimal"
                maxLength={280}
                disabled={!!busy}
              />
            </Field>
            <Button
              type="submit"
              disabled={
                !!busy || !version || !unchanged || !amount.trim() || conflict
              }
              loading={busy === "preview"}
            >
              Preview payout
            </Button>
          </div>
          {preview && (
            <ul className="space-y-2 text-sm" aria-label="Payout allocations">
              {preview.recipients.map((recipient) => (
                <li
                  key={recipient.address}
                  className="flex justify-between gap-3"
                >
                  <span className="mono" title={recipient.address}>
                    {short(recipient.address, 8, 6)}
                  </span>
                  <span className="mono break-all">
                    {formatBaseUnits(
                      recipient.amountBaseUnits,
                      project.quoteDecimals,
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </form>
      </Card>
      <PilotActivation
        api={api}
        project={project}
        version={version}
        draftChanged={!unchanged || conflict || !!busy}
        onError={onError}
      />
    </>
  );
}

"use client";

import { getWallets } from "@wallet-standard/app";
import { useEffect, useRef, useState } from "react";
import { Badge, Button, Card, Field, Input, Select } from "@/components/ui";
import {
  PilotApiError,
  type PilotActivationStatus,
  type PilotApi,
  type PilotPreparedSetup,
  type PilotProject,
  type PilotSetupStep,
} from "@/lib/pilot/api";
import {
  connectPilotWallet,
  PilotWalletError,
  readUnsignedPilotTransaction,
  sendPilotTransaction,
  supportsPilotSending,
  type PilotWallet,
} from "@/lib/pilot/wallet";

type Props = {
  api: PilotApi;
  project: PilotProject;
  version: number;
  draftChanged?: boolean;
  onError: (failure: unknown) => string;
};

function downloadSetup(
  prepared: PilotPreparedSetup,
  project: PilotProject,
  draftVersion: number,
) {
  const contents = JSON.stringify(
    {
      ...prepared,
      mint: project.mint,
      creator: project.ownerWallet,
      draftVersion,
    },
    null,
    2,
  );
  const url = URL.createObjectURL(
    new Blob([contents], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `feeos-${prepared.step}-${project.mint}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function matchesSetup(
  setup: PilotPreparedSetup,
  step: PilotSetupStep,
  project: PilotProject,
  revenueWallet: string,
) {
  return (
    setup.step === step &&
    setup.irreversible === (step === "lock") &&
    setup.projectWallet === (step === "lock" ? revenueWallet : null) &&
    setup.quote?.mint === project.quoteMint &&
    setup.quote.tokenProgram === project.quoteTokenProgram &&
    setup.quote.decimals === project.quoteDecimals &&
    Number.isSafeInteger(setup.lastValidBlockHeight) &&
    setup.lastValidBlockHeight > 0
  );
}

export function PilotActivation({ api, project, version, draftChanged, onError }: Props) {
  const [status, setStatus] = useState<PilotActivationStatus | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const request = new AbortController();
    api
      .activation(project.mint, request.signal)
      .then((value) => {
        if (!request.signal.aborted) setStatus(value);
      })
      .catch((failure) => {
        if (
          !request.signal.aborted &&
          !(failure instanceof PilotApiError && failure.status === 404)
        )
          setError(onError(failure));
      });
    return () => request.abort();
  }, [api, onError, project.mint]);

  if (error)
    return (
      <p className="text-sm text-neg" role="alert">
        {error}
      </p>
    );
  if (!status) return null;
  const { revenueWallet, activation } = status;
  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Activate Pump.fun fees</h2>
        {activation && <Badge tone="pos">Active</Badge>}
      </div>
      {revenueWallet ? (
        <dl className="text-sm">
          <dt className="text-muted">Project revenue wallet</dt>
          <dd className="mono break-all">{revenueWallet}</dd>
        </dl>
      ) : (
        <p className="text-sm text-muted">
          The operator needs to verify and register this project’s revenue
          wallet.
        </p>
      )}
      {activation ? (
        <p className="text-sm text-muted">
          Split version {activation.draftVersion} is active. The 100% fee route
          was verified at finalized slot {activation.verifiedSlot}.
        </p>
      ) : (
        revenueWallet && (
          <SetupControls
            key={`${revenueWallet}:${version}`}
            api={api}
            project={project}
            version={version}
            draftChanged={draftChanged}
            revenueWallet={revenueWallet}
            onError={onError}
            onActivated={(activation) =>
              setStatus({ revenueWallet, activation })
            }
          />
        )
      )}
    </Card>
  );
}

function SetupControls({
  api,
  project,
  version,
  draftChanged,
  revenueWallet,
  onError,
  onActivated,
}: Props & {
  revenueWallet: string;
  onActivated: (
    activation: NonNullable<PilotActivationStatus["activation"]>,
  ) => void;
}) {
  const [confirmedWallet, setConfirmedWallet] = useState("");
  const [prepared, setPrepared] = useState<PilotPreparedSetup | null>(null);
  const [wallets, setWallets] = useState<readonly PilotWallet[]>([]);
  const [walletChoice, setWalletChoice] = useState<PilotWallet | null>(null);
  const [busy, setBusy] = useState<PilotSetupStep | "send" | "confirm" | null>(
    null,
  );
  const [submission, setSubmission] = useState<{
    step: PilotSetupStep;
    signature: string;
  } | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(false);
  const canSend = useRef(!draftChanged);
  const wallet =
    walletChoice && wallets.includes(walletChoice) ? walletChoice : wallets[0];
  const matchesWallet = confirmedWallet === revenueWallet;
  const canPrepareCreate = !draftChanged && !busy && !uncertain && !submission;
  const canPrepareLock =
    !draftChanged && !busy && !uncertain && matchesWallet && submission?.step !== "lock";

  useEffect(() => {
    canSend.current = !draftChanged;
  }, [draftChanged]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!prepared) return;
    const registry = getWallets();
    const refresh = () =>
      setWallets(registry.get().filter(supportsPilotSending));
    const offRegister = registry.on("register", refresh);
    const offUnregister = registry.on("unregister", refresh);
    refresh();
    return () => {
      offRegister();
      offUnregister();
    };
  }, [prepared]);

  async function prepare(step: PilotSetupStep) {
    if (!version || !(step === "lock" ? canPrepareLock : canPrepareCreate))
      return;
    setBusy(step);
    setPrepared(null);
    setError("");
    try {
      const setup = await api.prepareActivation(project.mint, {
        version,
        step,
        ...(step === "lock" && { confirmedWallet }),
      });
      if (!matchesSetup(setup, step, project, revenueWallet))
        throw new PilotWalletError(
          "The transaction details do not match this project and fee route.",
        );
      readUnsignedPilotTransaction(
        setup.unsignedTransactionBase64,
        project.ownerWallet,
      );
      setPrepared(setup);
    } catch (failure) {
      setError(
        failure instanceof PilotWalletError
          ? failure.message
          : onError(failure),
      );
    } finally {
      setBusy(null);
    }
  }

  async function send() {
    if (
      !prepared ||
      !wallet ||
      busy ||
      draftChanged ||
      (prepared.step === "lock" && !matchesWallet)
    )
      return;
    setBusy("send");
    setError("");
    try {
      const account = (await connectPilotWallet(wallet)).find(
        ({ address }) => address === project.ownerWallet,
      );
      if (!mounted.current || !canSend.current) return;
      if (!account)
        throw new PilotWalletError(
          "Connect the creator wallet for this project before signing.",
        );
      try {
        const value = await sendPilotTransaction(
          wallet,
          account,
          project.ownerWallet,
          prepared.unsignedTransactionBase64,
        );
        setSubmission({ step: prepared.step, signature: value });
        setPrepared(null);
      } catch (failure) {
        if (failure instanceof PilotWalletError) throw failure;
        setPrepared(null);
        setUncertain(true);
        setError(
          "The wallet did not confirm submission. Check its activity before preparing another transaction.",
        );
      }
    } catch (failure) {
      setError(
        failure instanceof PilotWalletError
          ? failure.message
          : "The wallet could not connect. Check the wallet prompt and try again.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function confirm() {
    if (busy || !version) return;
    setBusy("confirm");
    setError("");
    try {
      const { activation } = await api.confirmActivation(project.mint, version);
      onActivated(activation);
    } catch (failure) {
      setError(onError(failure));
    } finally {
      setBusy(null);
    }
  }

  if (!version)
    return (
      <p className="text-sm text-muted">
        Save a split draft before preparing the fee route.
      </p>
    );

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        This activates saved split version {version}. Create a Pump.fun sharing
        configuration if needed. The second transaction permanently redirects
        100% of creator fees to the verified project wallet. Before signing,
        check the wallet and the permanent change in your wallet prompt.
      </p>
      {draftChanged && (
        <p className="text-sm text-muted">
          Save your split changes before preparing or sending a transaction.
        </p>
      )}
      <Field label="Type the project revenue wallet to confirm permanent redirection">
        <Input
          aria-label="Confirm project revenue wallet"
          value={confirmedWallet}
          maxLength={44}
          autoComplete="off"
          spellCheck={false}
          mono
          disabled={!!busy || uncertain || submission?.step === "lock"}
          onChange={(event) => {
            setConfirmedWallet(event.target.value);
            if (prepared?.step === "lock") setPrepared(null);
          }}
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={!canPrepareCreate}
          loading={busy === "create"}
          onClick={() => void prepare("create")}
        >
          Prepare sharing configuration
        </Button>
        <Button
          type="button"
          variant="primary"
          disabled={!canPrepareLock}
          loading={busy === "lock"}
          onClick={() => void prepare("lock")}
        >
          Prepare permanent redirect
        </Button>
      </div>
      {prepared && (
        <div className="space-y-3 rounded-lg border border-line p-3">
          <p className="text-sm font-medium">
            {prepared.step === "lock"
              ? "Permanent redirect is ready for wallet review."
              : "Sharing configuration is ready for wallet review."}
          </p>
          <p className="text-sm text-muted">
            Transaction expires after block height{" "}
            {prepared.lastValidBlockHeight}.
          </p>
          {wallets.length > 1 && (
            <Field label="Creator wallet">
              <Select
                aria-label="Choose creator wallet"
                value={wallet ? wallets.indexOf(wallet) : ""}
                disabled={!!busy || draftChanged}
                onChange={(event) =>
                  setWalletChoice(wallets[Number(event.target.value)])
                }
              >
                {wallets.map((option, index) => (
                  <option key={index} value={index}>
                    {option.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <div className="flex flex-wrap gap-2">
            {wallet && (
              <Button
                type="button"
                variant="primary"
                disabled={!!busy}
                loading={busy === "send"}
                onClick={() => void send()}
              >
                Review and send with {wallet.name}
              </Button>
            )}
            <Button
              type="button"
              disabled={!!busy || draftChanged}
              onClick={() => downloadSetup(prepared, project, version)}
            >
              Download unsigned transaction
            </Button>
          </div>
        </div>
      )}
      {submission && (
        <p className="text-sm text-muted" role="status">
          Wallet submitted{" "}
          <span className="mono break-all">{submission.signature}</span>. Allow
          Solana to finalize the transaction before checking the fee route.
        </p>
      )}
      {error && (
        <p className="text-sm text-neg" role="alert">
          {error}
        </p>
      )}
      <Button
        type="button"
        variant="secondary"
        disabled={!!busy}
        loading={busy === "confirm"}
        onClick={() => void confirm()}
      >
        Verify redirect on Solana and activate split
      </Button>
    </div>
  );
}

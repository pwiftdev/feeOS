"use client";

import { useEffect, useState } from "react";
import { getWallets } from "@wallet-standard/app";
import { Button, Card, Field, Select } from "@/components/ui";
import { short } from "@/lib/format";
import {
  PilotApiError,
  pilotErrorMessage,
  type PilotApi,
  type PilotSession,
} from "@/lib/pilot/api";
import {
  connectPilotWallet,
  PilotWalletError,
  signPilotChallenge,
  supportsPilot,
  watchPilotAccounts,
  type PilotAccount,
  type PilotWallet,
} from "@/lib/pilot/wallet";

export function PilotSignIn({
  api,
  onSignIn,
}: {
  api: PilotApi;
  onSignIn: (session: PilotSession) => void;
}) {
  const [wallets, setWallets] = useState<readonly PilotWallet[] | null>(null);
  const [choice, setChoice] = useState<PilotWallet | null>(null);
  const [connected, setConnected] = useState<PilotWallet | null>(null);
  const [accounts, setAccounts] = useState<readonly PilotAccount[]>([]);
  const [accountChoice, setAccountChoice] = useState<string | null>(null);
  const [busy, setBusy] = useState<"connect" | "sign" | null>(null);
  const [error, setError] = useState("");
  const selectedWallet =
    choice && wallets?.includes(choice) ? choice : wallets?.[0];
  const account =
    accounts.find(({ address }) => address === accountChoice) ?? accounts[0];

  useEffect(() => {
    const registry = getWallets();
    const refresh = () => setWallets(registry.get().filter(supportsPilot));
    const offRegister = registry.on("register", refresh);
    const offUnregister = registry.on("unregister", refresh);
    refresh();
    return () => {
      offRegister();
      offUnregister();
    };
  }, []);

  useEffect(() => {
    if (connected) return watchPilotAccounts(connected, setAccounts);
  }, [connected]);

  async function connect() {
    if (!selectedWallet || busy) return;
    setBusy("connect");
    setError("");
    try {
      const available = await connectPilotWallet(selectedWallet);
      setConnected(selectedWallet);
      setAccounts(available);
      setAccountChoice(available[0].address);
    } catch (error) {
      setError(
        error instanceof PilotWalletError
          ? error.message
          : "Unable to connect the wallet. Check the wallet prompt and try again.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function signIn() {
    if (!connected || !account || busy) return;
    setBusy("sign");
    setError("");
    try {
      const challenge = await api.challenge(account.address);
      const signature = await signPilotChallenge(
        connected,
        account,
        challenge,
        window.location.origin,
      );
      await api.signIn(challenge.challengeId, account.address, signature);
      const session = await api.session();
      if (session.wallet !== account.address)
        throw new PilotWalletError(
          "The signed-in session did not match the selected wallet. Try again.",
        );
      onSignIn(session);
    } catch (error) {
      if (error instanceof PilotWalletError) setError(error.message);
      else if (
        error instanceof PilotApiError &&
        error.code === "session_required"
      )
        setError(
          "The browser could not keep the pilot session. Check your cookie settings and try again.",
        );
      else if (error instanceof PilotApiError)
        setError(pilotErrorMessage(error));
      else
        setError(
          "Sign-in was interrupted. Check your wallet prompt or connection and try again.",
        );
    } finally {
      setBusy(null);
    }
  }

  function chooseAnotherWallet() {
    setConnected(null);
    setAccounts([]);
    setAccountChoice(null);
    setError("");
  }

  return (
    <Card className="mt-7 max-w-xl space-y-4 p-5 sm:p-6">
      <div>
        <h2 className="text-base font-semibold">Sign in with Solana</h2>
        <p className="mt-1 text-sm leading-6 text-muted">
          Sign a message to prove you control a wallet. This sends no
          transaction and costs no fee.
        </p>
      </div>
      {wallets === null ? (
        <p className="text-sm text-muted" role="status">
          Looking for wallets…
        </p>
      ) : connected && wallets.includes(connected) ? (
        <>
          {accounts.length ? (
            <Field label={`Account in ${connected.name}`}>
              <Select
                value={account?.address ?? ""}
                disabled={!!busy}
                onChange={(event) => setAccountChoice(event.target.value)}
              >
                {accounts.map(({ address, label }) => (
                  <option key={address} value={address}>
                    {label ? `${label} · ${short(address, 7, 5)}` : address}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <p className="text-sm text-muted" role="status">
              This wallet has no connected mainnet account.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="primary"
              disabled={!account || !!busy}
              loading={busy === "sign"}
              onClick={signIn}
            >
              Sign in
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={!!busy}
              onClick={chooseAnotherWallet}
            >
              Choose another wallet
            </Button>
          </div>
        </>
      ) : wallets.length ? (
        <>
          <Field label="Wallet">
            <Select
              value={selectedWallet ? wallets.indexOf(selectedWallet) : ""}
              disabled={!!busy}
              onChange={(event) =>
                setChoice(wallets[Number(event.target.value)])
              }
            >
              {wallets.map((wallet, index) => (
                <option key={`${wallet.name}-${index}`} value={index}>
                  {wallet.name}
                </option>
              ))}
            </Select>
          </Field>
          <Button
            type="button"
            variant="primary"
            loading={busy === "connect"}
            onClick={connect}
          >
            Connect wallet
          </Button>
        </>
      ) : (
        <p className="text-sm text-muted" role="status">
          Open this page in a browser with a Solana wallet that supports message
          signing.
        </p>
      )}
      {error && (
        <p className="text-sm text-neg" role="alert">
          {error}
        </p>
      )}
    </Card>
  );
}

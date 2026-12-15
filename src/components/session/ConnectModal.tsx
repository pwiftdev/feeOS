"use client";

import { ExternalLink, ShieldCheck, Wallet } from "lucide-react";
import { Modal } from "@/components/ui";
import { useSession } from "./Session";

const INSTALL = [
  { name: "Phantom", url: "https://phantom.com/download" },
  { name: "Solflare", url: "https://solflare.com/download" },
  { name: "Backpack", url: "https://backpack.app/downloads" },
];

export function ConnectModal() {
  const { connectOpen, setConnectOpen, wallets, connect, connecting, connectError, api } = useSession();
  return (
    <Modal
      open={connectOpen}
      onClose={() => !connecting && setConnectOpen(false)}
      title="Connect your wallet"
      subtitle="Use the wallet that created your Pump.fun coin."
      width={440}
    >
      {!api ? (
        <p className="text-[13.5px] text-muted">The feeOS API is not configured for this site.</p>
      ) : (
        <div className="space-y-2">
          {wallets.map((w) => (
            <button
              key={w.name}
              disabled={connecting}
              onClick={() => void connect(w)}
              className="press w-full flex items-center gap-3 rounded-[14px] border border-line bg-surface px-3.5 h-14 text-left hover:border-line-strong hover:bg-hover disabled:opacity-60"
            >
              {/* Wallet Standard icons are data: URIs supplied by the installed extension. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={w.icon} alt="" className="size-8 rounded-[9px]" />
              <span className="flex-1 text-[14.5px] font-medium">{w.name}</span>
              <span className="text-[12px] text-muted">{connecting ? "Check your wallet…" : "Detected"}</span>
            </button>
          ))}
          {!wallets.length && (
            <div className="rounded-[14px] border border-dashed border-line p-4">
              <div className="flex items-center gap-2 text-[13.5px] font-medium">
                <Wallet className="size-4 text-muted" /> No Solana wallet detected
              </div>
              <p className="mt-1 text-[12.5px] text-muted">Install one, then reload this page.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {INSTALL.map((i) => (
                  <a
                    key={i.name}
                    href={i.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-full border border-line px-3 h-8 text-[12.5px] hover:bg-hover"
                  >
                    {i.name} <ExternalLink className="size-3" />
                  </a>
                ))}
              </div>
            </div>
          )}
          {connectError && <p className="text-[12.5px] text-neg pt-1">{connectError}</p>}
          <p className="flex gap-2 pt-2 text-[12px] leading-5 text-muted">
            <ShieldCheck className="size-4 shrink-0 text-pos mt-0.5" />
            You sign a free sign-in message, not a transaction. feeOS never asks for your seed phrase
            or private key, and every transaction is shown in your wallet before you approve it.
          </p>
        </div>
      )}
    </Modal>
  );
}

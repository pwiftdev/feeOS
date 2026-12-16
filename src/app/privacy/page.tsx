import type { Metadata } from "next";
import { LegalPage, type LegalSection } from "@/components/legal/LegalPage";

export const metadata: Metadata = { title: "Privacy Policy", description: "What feeOS collects, why, and what it doesn't." };

const SECTIONS: LegalSection[] = [
  {
    title: "Who we are",
    body: [
      "feeOS is run by an independent solo developer, not a company. This policy says what information the service handles. You can contact us on X at @use_feeOS.",
    ],
  },
  {
    title: "The short version",
    body: [
      ["We never ask for your private key or seed phrase, and you should never send one to us.", "We don't ask for your name, email address, phone number or postal address to use feeOS.", "We don't run advertising or analytics trackers, and we don't sell your data.", "Most of what feeOS handles is already public, because it is on the Solana blockchain."],
    ],
  },
  {
    title: "What we collect",
    body: [
      "Wallet address and sign-in. When you connect a wallet, we ask it to sign a message to prove you control the address. We store your wallet address and the short-lived records needed for that sign-in. The signature is not a transaction and can't move funds.",
      "What you create. We store the flows you save (coin, split, labels, destination addresses, versions), the runs and automation deployments you start, their status and transaction signatures, and airdrop plans you create, including the recipient addresses you provide.",
      "Automation records. For permanent automation we store the project wallet address, its encrypted key, your locked flow, thresholds and status, and a log of the worker's actions and results. These records are needed to run the automation and to show it can be verified, so they can't always be deleted.",
      "Technical logs. Our hosting providers' standard logs record requests to the service, including IP addresses, time, path and response status. We use them to keep the service working and secure and to investigate problems.",
    ],
  },
  {
    title: "What we do not collect",
    body: [
      ["Private keys or seed phrases for your own wallets.", "Personal identity details such as your name, email, phone number or home address.", "Advertising identifiers or cross-site tracking data.", "The contents of your wallet beyond what is public on-chain."],
    ],
  },
  {
    title: "Cookies and browser storage",
    body: [
      "We set one session cookie after you sign in. It keeps you signed in for up to 24 hours and is not used for advertising. Signing out clears it.",
      "Your browser also stores, on your own device: your display preferences (such as theme), your canvas layout, an unsaved flow draft for your wallet, and the name of the wallet you last used. This stays in your browser and is not sent to us until you save a flow. You can clear it in your browser settings.",
    ],
  },
  {
    title: "Public blockchain data",
    body: [
      "Transactions, wallet addresses, balances and token movements on Solana are public and permanent. We can't edit or delete anything on-chain. The public explorer on feeOS shows each coin's split and the runs and transaction links of its flow, so anyone can verify where fees went. If you save a flow for a coin, that flow is public in the explorer, including the destination addresses and labels you chose. Don't put anything in a label you want to keep private.",
    ],
  },
  {
    title: "How we use information",
    body: [
      ["To sign you in and show you your flows, runs and automation.", "To build, simulate, send and verify the transactions you ask for.", "To run, secure and fix the service, prevent abuse and investigate incidents.", "To publish public, verifiable results, such as the explorer and fee totals."],
      "We don't use your information to profile you or to send you marketing.",
    ],
  },
  {
    title: "Who we share it with",
    body: [
      "We don't sell your information. To run feeOS we rely on service providers who process data on our behalf: web hosting, an application and database host, and Solana RPC providers that receive the addresses and transactions we query or send. Your wallet and any third-party protocols you use handle data under their own policies.",
      "We may disclose information if the law requires it or to protect the service and its users.",
    ],
  },
  {
    title: "How long we keep it",
    body: [
      "Sign-in records are short-lived. Flows, runs and automation records are kept while the service operates because they power your history and the public explorer. Hosting logs are kept for a limited time by the provider. You can ask us to remove off-chain records tied to your wallet; we will do so where we can, but we can't remove blockchain data, and records of a deployed automation may need to be kept.",
    ],
  },
  {
    title: "Security",
    body: [
      "We use HTTPS, restricted session cookies, encryption of automation keys at rest and other safeguards. No system is perfectly secure, and feeOS has not been independently audited. Please read the Risk Disclosure.",
    ],
  },
  {
    title: "Your choices and rights",
    body: [
      "You can disconnect your wallet, sign out, clear your browser storage and stop using the service at any time. Depending on where you live, you may have rights over your personal information, such as access, correction or deletion. Message @use_feeOS on X and we will respond as best we can.",
    ],
  },
  {
    title: "Children",
    body: ["feeOS is not meant for anyone under 18, and we don't knowingly collect information from children."],
  },
  {
    title: "Changes",
    body: ["We may update this policy. The “last updated” date shows the current version, and we'll try to make significant changes easy to notice."],
  },
  {
    title: "Thank you",
    body: ["We're grateful to everyone who trusts feeOS with their time and attention while it is early. We take that trust seriously."],
  },
];

export default function Privacy() {
  return (
    <LegalPage
      eyebrow="LEGAL"
      title="Privacy Policy"
      intro="feeOS is built to need as little about you as possible: a wallet address and what you choose to save. This page explains exactly what is collected and what isn't."
      sections={SECTIONS}
    />
  );
}

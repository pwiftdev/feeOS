import type { Metadata } from "next";
import { LegalPage, type LegalSection } from "@/components/legal/LegalPage";

export const metadata: Metadata = { title: "Risk Disclosure", description: "The risks of using feeOS, and why it is not financial advice." };

const SECTIONS: LegalSection[] = [
  {
    title: "Not financial advice",
    body: [
      "feeOS and everything published about it, including this website, the documentation, the roadmap, videos, posts and messages, is for information only. It is not financial, investment, legal or tax advice and is not an offer or a recommendation to buy, sell or hold any asset. Figures and examples show how the software behaves, not what you should do or what you will earn.",
      "Do your own research and speak to a qualified professional where appropriate.",
    ],
  },
  {
    title: "The software is unaudited",
    body: [
      "No independent security firm has audited feeOS. It was written by a single developer, quickly, and is early. It may contain bugs or vulnerabilities, including ones that could lose or misroute funds. A feature working today does not mean it is safe.",
    ],
  },
  {
    title: "Automation and the project wallet",
    body: [
      "Permanent automation holds your coin's creator fees in a project wallet whose key is held, encrypted, by the feeOS server and used by an automated worker. While funds are in that wallet you are relying on the operator, the infrastructure and the code. A server breach, a leaked or lost key, a bug, or an operator mistake could cause losses that can't be reversed.",
      "The redirect of your coin's creator fees to that wallet is locked on-chain and the split can't be changed afterwards. If something goes wrong or you change your mind, you can't undo it.",
    ],
  },
  {
    title: "Markets, prices and liquidity",
    body: [
      ["Coins, especially memecoins, are extremely volatile and can lose all of their value.", "Buybacks, swaps and liquidity run at market prices. Slippage, thin liquidity, front-running and sudden price moves can make a run worth much less than expected, or fail.", "Providing liquidity carries its own risks, including impermanent loss.", "Burned tokens are gone permanently. Swapped or transferred funds can't be recovered."],
    ],
  },
  {
    title: "Blockchain and network risk",
    body: [
      ["Solana transactions are final. A wrong address or a bad configuration can't be reversed.", "The network can be congested, slow, or down. Transactions can fail or be delayed, and automated runs can be skipped.", "RPC providers can return stale or incorrect data.", "Protocol upgrades and forks can break things without warning."],
    ],
  },
  {
    title: "Third-party protocols",
    body: [
      "feeOS builds on Pump.fun, PumpSwap, Jupiter and other third-party software we don't control. They can change their rules, fees or contracts, suffer exploits, or stop working, and feeOS may stop working with them. No partnership or endorsement is implied.",
    ],
  },
  {
    title: "Wallets and your own security",
    body: [
      "You are responsible for your wallet and its keys. Phishing, malicious sites and wallet extensions that modify transactions are real threats. Always check the address and details your wallet shows before you sign. feeOS will never ask for your private key or seed phrase.",
    ],
  },
  {
    title: "The $FEE coin",
    body: [
      "$FEE is a community coin. It is not a security or an investment product and gives no claim on the operator, the project, revenue or profits. Its price can fall to zero, and fee routing figures shown on this site are not a promise of future results.",
    ],
  },
  {
    title: "Legal and tax",
    body: [
      "Crypto rules differ by country and may change. You are responsible for checking that your use is legal where you live and for any taxes on claims, swaps, burns, airdrops or payouts. The operator is an individual, not a company, and offers no compliance services.",
    ],
  },
  {
    title: "No guarantees, no recourse",
    body: [
      "There is no insurance, no guarantee and no compensation scheme. You could lose everything you put in. Only use amounts you can afford to lose. By using feeOS you accept these risks, as set out in the Terms of Use.",
    ],
  },
];

export default function Risk() {
  return (
    <LegalPage
      eyebrow="LEGAL"
      title="Risk Disclosure"
      intro="feeOS is early, unaudited software that moves real funds on Solana mainnet. Here is, plainly, what could go wrong and why you should only use what you can afford to lose."
      sections={SECTIONS}
    />
  );
}

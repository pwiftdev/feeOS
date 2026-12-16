import type { Metadata } from "next";
import { LegalPage, type LegalSection } from "@/components/legal/LegalPage";

export const metadata: Metadata = { title: "Terms of Use", description: "The terms for using feeOS." };

const SECTIONS: LegalSection[] = [
  {
    title: "Who runs feeOS",
    body: [
      "feeOS is built and run by an independent solo developer. It is not a company, a corporation or any other registered entity, and there is no team, board or investor behind it. In these terms, “feeOS”, “we”, “us” and “the operator” all mean that individual.",
      "You can reach us on X at @use_feeOS. Please don't send private keys, seed phrases or other secrets to anyone, ever, including us.",
    ],
  },
  {
    title: "Acceptance",
    body: [
      "By connecting a wallet to feeOS or otherwise using the website, app or API (together, “the service”), you agree to these terms and to the Privacy Policy and Risk Disclosure. If you don't agree, don't use the service.",
      "You must be old enough to enter a binding agreement where you live and legally allowed to use software like this in your location. You are responsible for knowing and following the laws that apply to you, including tax rules.",
    ],
  },
  {
    title: "What feeOS is",
    body: [
      "feeOS is software that helps the creator of a Pump.fun coin route that coin's creator fees on Solana: wallet payouts, buyback and burn, USDC swaps, PumpSwap liquidity, holder rewards and token airdrops. It builds transactions, and in some modes sends them.",
      "feeOS is a tool, not a bank, exchange, broker, custodian, investment manager, financial adviser or money transmitter. We don't offer investment products, and we never promise any outcome.",
    ],
  },
  {
    title: "Not financial advice",
    body: [
      "Nothing on feeOS, in its documentation, on our website or social accounts, in the roadmap, in videos, or in any message from us is financial, investment, legal or tax advice, or a recommendation or offer to buy or sell anything. Splits, percentages, example numbers and figures shown are information about how the software works, not suggestions of what you should do.",
      "You make your own decisions. Talk to a qualified professional before relying on anything here.",
    ],
  },
  {
    title: "How custody works",
    body: [
      "Manual runs and airdrops: your own wallet signs every transaction. We never receive your private key or seed phrase, and we do not hold your funds. Funds move from where they are straight to the destinations in the transaction you signed.",
      "Permanent automation is different, and you should understand it before you use it. To run without you present, feeOS creates a project wallet for your coin. Its private key is generated and held by the feeOS server, encrypted at rest, and is used only by the feeOS worker. When you deploy, you redirect your coin's Pump.fun creator fees to that project wallet. Those fees, and the SOL you send to cover network costs, are held in that wallet until the worker routes them out according to your locked flow. During that time the funds are controlled by the feeOS software, not by you.",
      "That means you are trusting the operator, the server infrastructure and the code with those funds while they pass through. If the key is compromised, the server is attacked, or there is a bug, funds in the project wallet could be lost or misrouted. Do not deploy automation for amounts you are not prepared to lose.",
    ],
  },
  {
    title: "Automation is permanent",
    body: [
      "Deploying permanent automation redirects 100% of your coin's creator fees to the project wallet on Pump.fun's side, and that redirect is locked on-chain. The payout split is frozen at the version you deployed. Neither you nor we can edit that split afterwards. Until you sign the final lock you can cancel, and the project wallet's balance is returned to your wallet.",
      "We may pause or stop the automation worker at any time, for example to fix a bug, respond to an incident or protect users. A pause delays routing; it does not delete funds, but we cannot promise any particular timing or that every run will succeed. Runs can be skipped, delayed or fail because of network conditions, price movement, liquidity, rate limits or errors.",
    ],
  },
  {
    title: "The software is not audited",
    body: [
      "feeOS has not been audited by an independent security firm. It was built quickly by one person and may contain bugs, security vulnerabilities and incorrect assumptions, some of which could cause a loss of funds. Features may change, break or be removed.",
      "We run tests and verify transactions before sending them, but that is not a guarantee. We will try to fix problems we learn about and to be open about incidents, but we make no promise to do so on any timeline.",
    ],
  },
  {
    title: "Risks you accept",
    body: [
      "Crypto assets are volatile and can lose all of their value. Swaps, buybacks and liquidity are exposed to price movement, slippage and thin markets. Transactions on Solana are final and can't be reversed. Third-party protocols and RPC providers can change, fail or be attacked. Read the Risk Disclosure for more.",
      "By using the service you accept these risks. Use only what you can afford to lose.",
    ],
  },
  {
    title: "Third-party services",
    body: [
      "feeOS builds transactions against third-party protocols and services, such as Pump.fun, PumpSwap, Jupiter, Solana RPC providers and your wallet software. We are not affiliated with, endorsed by or partnered with them unless we explicitly say so, and we don't control them. Their rules and risks apply to you.",
      "Names and logos of other projects are their owners' and appear only to describe compatibility.",
    ],
  },
  {
    title: "Costs",
    body: [
      "feeOS does not currently charge a fee for the service. You pay all Solana network fees, priority fees, token-account rent and any third-party or venue fees. We may introduce fees in the future; if we do, we will say so before they apply.",
    ],
  },
  {
    title: "The $FEE coin",
    body: [
      "$FEE is a community coin associated with this project. It is not a security, not a share in the operator or the project, and gives no right to profits, revenue, governance, a refund or any promise from us. Nothing we publish is an invitation to buy it. Its price may go to zero, and we do not control it. Whatever we do with $FEE's own creator fees is described publicly and may change.",
    ],
  },
  {
    title: "Acceptable use",
    body: [
      "Don't use feeOS to break the law, to launder or hide the origin of funds, to evade sanctions, to defraud or mislead others, or to attack or overload the service. Don't attempt to access other people's data or funds, or to bypass safeguards. We may refuse or limit access to anyone, at any time, for any reason, including to protect users or the service.",
      "You are responsible for the coins, wallets and recipient lists you use, including having the right to send the tokens and rewards you configure.",
    ],
  },
  {
    title: "No warranties",
    body: [
      "The service is provided “as is” and “as available”, without warranties of any kind, express or implied, including fitness for a particular purpose, accuracy, availability, security or non-infringement. We don't promise it will be uninterrupted, error-free or free of harmful components, or that numbers shown (including on-chain data we display) are complete or current.",
    ],
  },
  {
    title: "Limit of liability",
    body: [
      "To the maximum extent the law allows, the operator is not liable for any loss or damage arising from your use of, or inability to use, the service. That includes lost funds, lost profits, lost opportunities, market losses, failed or delayed transactions, bugs, downtime, security incidents, third-party failures or decisions you make based on the service.",
      "Some places do not allow certain limits, so parts of this section may not apply to you. Where a limit can't apply, our liability is limited to the smallest amount the law permits. Nothing here excludes liability that can't legally be excluded.",
    ],
  },
  {
    title: "Changes and ending use",
    body: [
      "We may change the service or these terms at any time. The “last updated” date shows the current version, and continued use after a change means you accept it. You can stop using feeOS at any time; locked automation deployments can't be undone by stopping.",
      "We may suspend or end the service, or your access, at any time.",
    ],
  },
  {
    title: "Contact, and thank you",
    body: [
      "Questions, security reports or requests: message @use_feeOS on X. If you find a vulnerability, please report it privately and give us time to fix it before you share details.",
      "feeOS exists because people tested it, shared it and kept going while it was still rough. We are very thankful for that support.",
    ],
  },
];

export default function Terms() {
  return (
    <LegalPage
      eyebrow="LEGAL"
      title="Terms of Use"
      intro="feeOS is early software built in public by one developer. These terms explain what it is, what it isn't, and the risks you take by using it. Please read them, especially the parts on custody, permanent automation and the lack of an audit."
      sections={SECTIONS}
    />
  );
}

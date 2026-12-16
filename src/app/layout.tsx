import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";
import { Providers } from "@/components/Providers";

export const metadata: Metadata = {
  title: { default: "feeOS — Route your Pump.fun creator fees", template: "%s · feeOS" },
  description:
    "Claim your Pump.fun creator fees and split them in one signed run: payouts, buyback and burn, USDC treasury and PumpSwap liquidity. Manual runs are non-custodial. Early, unaudited software on Solana mainnet.",
  icons: { icon: "/favicon.png", apple: "/brand/feeos-mark-256.png" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F7F7F5" },
    { media: "(prefers-color-scheme: dark)", color: "#0c0c0b" },
  ],
};

const themeScript = `try{var s=JSON.parse(localStorage.getItem('feeos-prefs')||'{}');if(s.state&&s.state.theme==='dark'&&location.pathname!=='/')document.documentElement.classList.add('dark');if(s.state&&s.state.reduceMotion)document.documentElement.classList.add('reduce-motion')}catch(e){}`;

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get("x-feeos-nonce") ?? undefined;
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: themeScript }}
        />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}

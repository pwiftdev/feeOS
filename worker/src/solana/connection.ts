import { Connection } from "@solana/web3.js";

export const MAINNET_GENESIS_HASH =
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

export async function connectToSolanaMainnet(endpoint: string) {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error("Invalid Solana RPC URL");
  }
  const localHttp =
    url.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !localHttp) ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw new Error(
      "Use an HTTPS Solana RPC URL or an HTTP loopback URL, without embedded credentials or a fragment",
    );
  }
  const connection = new Connection(url.href, {
    commitment: "finalized",
    disableRetryOnRateLimit: true,
    fetch: (resource, options) => {
      const timeout = AbortSignal.timeout(6_000);
      return fetch(resource, {
        ...options,
        redirect: "error",
        signal: options?.signal
          ? AbortSignal.any([options.signal, timeout])
          : timeout,
      });
    },
  });
  if ((await connection.getGenesisHash()) !== MAINNET_GENESIS_HASH) {
    throw new Error("RPC endpoint must be Solana mainnet");
  }
  return connection;
}

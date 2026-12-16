// Load-balanced RPC providers answer from nodes that are a slot or two apart. A read pinned to a
// slot one node has seen fails on a node that has not, with a message like "Minimum context slot
// has not been reached". The next attempt almost always lands on a caught-up node.
const STALE = /minimum context slot|has not been reached|node is behind|blockhash not found/i;

export function isStaleRpc(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  return code === -32016 || STALE.test(message) || STALE.test(JSON.stringify((error as { logs?: unknown })?.logs ?? ""));
}

export async function retryStaleRpc<T>(read: () => Promise<T>, attempts = 6, delayMs = 400): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      if (attempt >= attempts || !isStaleRpc(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }
}

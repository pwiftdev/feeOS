import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { PublicKey } from "@solana/web3.js";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export function json(response: ServerResponse, status: number, body: object) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  });
  response.end(JSON.stringify(body));
}

export function parseAddress(address: unknown) {
  if (
    typeof address !== "string" ||
    !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)
  )
    return null;
  try {
    const key = new PublicKey(address);
    return key.toBase58() === address ? key : null;
  } catch {
    return null;
  }
}

export function needAddress(address: unknown) {
  const key = parseAddress(address);
  if (!key) throw new ApiError(400, "invalid_address");
  return key;
}

export function operatorAuth(token: string) {
  if (!/^[a-zA-Z0-9_-]{32,128}$/.test(token)) {
    throw new Error(
      "FEEOS_OPERATOR_TOKEN must contain 32–128 URL-safe characters",
    );
  }
  const digest = (value: string) => createHash("sha256").update(value).digest();
  const expected = digest(`Bearer ${token}`);
  return (request: IncomingMessage) => {
    const header = request.headers.authorization;
    if (!header || !timingSafeEqual(expected, digest(header)))
      throw new ApiError(401, "unauthorized");
  };
}

export function sendError(response: ServerResponse, error: unknown) {
  if (response.headersSent) return response.destroy();
  if (error instanceof ApiError) {
    if (error.status === 413) response.setHeader("Connection", "close");
    return json(response, error.status, { error: error.code });
  }
  return json(response, 500, { error: "internal_error" });
}

export async function readJson(
  request: IncomingMessage,
  limit = 16_384,
): Promise<Record<string, unknown>> {
  const mime = request.headers["content-type"]
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (mime !== "application/json") throw new ApiError(415, "expected_json");
  if (Number(request.headers["content-length"] ?? 0) > limit)
    throw new ApiError(413, "body_too_large");
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request.iterator({
    destroyOnReturn: false,
  }) as AsyncIterable<Buffer>) {
    length += chunk.length;
    if (length > limit) throw new ApiError(413, "body_too_large");
    chunks.push(chunk);
  }
  try {
    const data: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    );
    if (!data || typeof data !== "object" || Array.isArray(data))
      throw new Error();
    return data as Record<string, unknown>;
  } catch {
    throw new ApiError(400, "invalid_json");
  }
}

export function version(input: unknown) {
  if (
    typeof input !== "number" ||
    !Number.isInteger(input) ||
    input < 0 ||
    input > 2_147_483_646
  ) {
    throw new ApiError(400, "invalid_version");
  }
  return input;
}

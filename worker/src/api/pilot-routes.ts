import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import type { ActivationService } from "../activation/service.ts";
import { AuthError, type createWalletAuth } from "../auth/service.ts";
import {
  ApiError,
  json,
  needAddress,
  readJson,
  version,
  type operatorAuth,
} from "./http.ts";
import type { createPilotService } from "./pilot-service.ts";
import type { RpcGate } from "./rpc-inspection.ts";
import type { RouterService } from "../router/service.ts";
import type { AutomationEnrollment } from "../automation/enrollment.ts";
import type { AirdropService } from "../airdrop/service.ts";

type WalletAuth = ReturnType<typeof createWalletAuth>;
type Pilot = ReturnType<typeof createPilotService>;

function method(
  request: IncomingMessage,
  response: ServerResponse,
  ...allowed: string[]
) {
  if (!allowed.includes(request.method ?? "")) {
    response.setHeader("Allow", allowed.join(", "));
    throw new ApiError(405, "method_not_allowed");
  }
}

function sessionCookies(secure: boolean) {
  const name = secure ? "__Host-feeos_session" : "feeos_session";
  const attributes = `Path=/; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
  return {
    read(request: IncomingMessage) {
      const pairs = (request.headers.cookie ?? "")
        .split(";")
        .map((pair) => pair.trim())
        .filter((pair) => pair.startsWith(`${name}=`));
      const token = pairs.length === 1 ? pairs[0].slice(name.length + 1) : "";
      return /^[A-Za-z0-9_-]{32,128}$/.test(token) ? token : null;
    },
    write(response: ServerResponse, token: string, expiresAt: Date) {
      response.setHeader(
        "Set-Cookie",
        `${name}=${token}; ${attributes}; Expires=${expiresAt.toUTCString()}`,
      );
    },
    clear(response: ServerResponse) {
      response.setHeader("Set-Cookie", `${name}=; ${attributes}; Max-Age=0`);
    },
  };
}

export function createPilotRoutes(
  auth: WalletAuth,
  pilot: Pilot,
  authorizeOperator: ReturnType<typeof operatorAuth>,
  activation?: ActivationService,
  runActivation: RpcGate = (task) => task(),
  useHerokuRouter = false,
  router?: RouterService,
  airdrop?: AirdropService,
  automation?: AutomationEnrollment,
) {
  const cookies = sessionCookies(new URL(auth.origin).protocol === "https:");
  let authWindow = 0;
  let authRequests = 0;
  const authClients = new Map<string, number>();

  function limitAuth(request: IncomingMessage, response: ServerResponse) {
    const window = Math.floor(Date.now() / 60_000);
    if (window !== authWindow) {
      authWindow = window;
      authRequests = 0;
      authClients.clear();
    }
    const header = useHerokuRouter
      ? request.headers["x-forwarded-for"]
      : undefined;
    const forwarded = (Array.isArray(header) ? header.at(-1) : header)
      ?.split(",")
      .at(-1)
      ?.trim();
    const client =
      forwarded && isIP(forwarded)
        ? forwarded
        : (request.socket.remoteAddress ?? "");
    const count = authClients.get(client) ?? 0;
    if (count >= 20 || authRequests >= 240) {
      response.setHeader(
        "Retry-After",
        String(60 - (Math.floor(Date.now() / 1_000) % 60)),
      );
      throw new ApiError(429, "auth_rate_limit");
    }
    authClients.set(client, count + 1);
    authRequests++;
  }

  async function session(request: IncomingMessage) {
    const token = cookies.read(request);
    const user = token ? await auth.getSession(token) : null;
    if (!user) throw new ApiError(401, "session_required");
    return user;
  }

  async function handleOperator(
    request: IncomingMessage,
    response: ServerResponse,
    pathname: string,
  ) {
    authorizeOperator(request);
    if (pathname === "/v1/operator/projects") {
      method(request, response, "GET");
      json(response, 200, { projects: await pilot.pending() });
      return;
    }
    const registration =
      /^\/v1\/operator\/projects\/([^/]+)\/revenue-wallet$/.exec(pathname);
    if (registration && activation) {
      method(request, response, "POST");
      const { revenueWallet, proof } = await readJson(request, 1024);
      if (typeof proof !== "string")
        throw new ApiError(400, "invalid_revenue_wallet_proof");
      json(
        response,
        200,
        await runActivation(() =>
          activation.register(
            needAddress(registration[1]).toBase58(),
            needAddress(revenueWallet),
            proof,
          ),
        ),
      );
      return;
    }
    const review = /^\/v1\/operator\/projects\/([^/]+)\/review$/.exec(pathname);
    if (!review) throw new ApiError(404, "not_found");
    method(request, response, "POST");
    const { decision } = await readJson(request, 1024);
    if (decision !== "approved" && decision !== "rejected")
      throw new ApiError(400, "invalid_decision");
    json(response, 200, {
      project: await pilot.review(needAddress(review[1]), decision),
    });
  }

  async function handleBrowser(
    request: IncomingMessage,
    response: ServerResponse,
    pathname: string,
  ) {
    response.setHeader("Vary", "Origin");
    if (request.headers.origin !== auth.origin)
      throw new ApiError(403, "origin_not_allowed");
    response.setHeader("Access-Control-Allow-Origin", auth.origin);
    response.setHeader("Access-Control-Allow-Credentials", "true");
    if (request.method === "OPTIONS") {
      response.writeHead(204, {
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "600",
        "Cache-Control": "no-store",
      });
      response.end();
      return;
    }
    if (pathname === "/v1/auth/challenges") {
      method(request, response, "POST");
      limitAuth(request, response);
      const { wallet } = await readJson(request, 1024);
      if (typeof wallet !== "string") throw new ApiError(400, "invalid_wallet");
      json(response, 201, await auth.issueChallenge(wallet));
      return;
    }
    if (pathname === "/v1/auth/sessions") {
      method(request, response, "POST");
      limitAuth(request, response);
      const { challengeId, wallet, signature } = await readJson(request, 2048);
      if (
        typeof challengeId !== "string" ||
        typeof wallet !== "string" ||
        typeof signature !== "string"
      )
        throw new ApiError(400, "invalid_wallet_proof");
      const signedIn = await auth.verifyChallenge({
        challengeId,
        wallet,
        signature,
      });
      cookies.write(response, signedIn.token, signedIn.expiresAt);
      json(response, 201, {
        wallet: signedIn.wallet,
        expiresAt: signedIn.expiresAt,
      });
      return;
    }
    if (pathname === "/v1/auth/session") {
      method(request, response, "GET", "DELETE");
      if (request.method === "DELETE") {
        const token = cookies.read(request);
        if (token) await auth.revokeSession(token);
        cookies.clear(response);
        json(response, 200, { signedOut: true });
      } else {
        json(response, 200, await session(request));
      }
      return;
    }
    if (router) {
      const coin = /^\/v1\/coins\/([^/]+)$/.exec(pathname);
      if (coin) {
        method(request, response, "GET");
        const mint = needAddress(coin[1]);
        const token = cookies.read(request);
        const viewer = token ? await auth.getSession(token) : null;
        json(response, 200, await runActivation(() => router.coin(mint, viewer?.wallet)));
        return;
      }
      if (pathname === "/v1/explorer") {
        method(request, response, "GET");
        json(response, 200, await router.explorer());
        return;
      }
      const explored = /^\/v1\/explorer\/([^/]+)$/.exec(pathname);
      if (explored) {
        method(request, response, "GET");
        json(response, 200, await router.explorerCoin(needAddress(explored[1]).toBase58()));
        return;
      }
    }
    const { wallet } = await session(request);
    if (pathname === "/v1/automations") {
      method(request, response, "GET");
      if (!automation) throw new ApiError(403, "automation_unavailable");
      json(response, 200, { deployments: await automation.list(wallet) });
      return;
    }
    const enrollment = /^\/v1\/automations\/([^/]+)(?:\/(provision|prepare|submit|activate|cancel))?$/.exec(pathname);
    if (enrollment) {
      if (!automation) throw new ApiError(403, "automation_unavailable");
      const mint = needAddress(enrollment[1]).toBase58();
      const action = enrollment[2];
      if (!action) {
        method(request, response, "GET");
        json(response, 200, await runActivation(() => automation.status(wallet, mint)));
        return;
      }
      method(request, response, "POST");
      const input = await readJson(request, 4_096);
      if (action === "provision") {
        json(response, 201, await runActivation(() => automation.provision(wallet, mint, input)));
      } else if (action === "cancel") {
        json(response, 200, await runActivation(() => automation.cancel(wallet, mint)));
      } else if (action === "activate") {
        json(response, 200, await runActivation(() => automation.activate(wallet, mint, input.confirmedWallet)));
      } else {
        const { step } = input;
        if (step !== "create" && step !== "lock") throw new ApiError(400, "invalid_setup_step");
        const result = action === "prepare"
          ? await runActivation(() => automation.prepare(wallet, mint, step, input.confirmedWallet))
          : await runActivation(() => automation.submit(wallet, mint, step, input.transaction));
        json(response, 200, result);
      }
      return;
    }
    if (airdrop) {
      if (pathname === "/v1/airdrops/quote") {
        method(request, response, "POST");
        const input = await readJson(request, 32_768);
        json(response, 200, await runActivation(() => airdrop.quote(wallet, input)));
        return;
      }
      if (pathname === "/v1/airdrops") {
        method(request, response, "GET", "POST");
        if (request.method === "GET") {
          json(response, 200, { airdrop: await runActivation(() => airdrop.latest(wallet)) });
        } else {
          const input = await readJson(request, 32_768);
          json(response, 201, await runActivation(() => airdrop.create(wallet, input)));
        }
        return;
      }
      const drop = /^\/v1\/airdrops\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/(rebroadcast|stop|batches\/([0-9]{1,3})\/(prepare|submit))$/.exec(pathname);
      if (drop) {
        method(request, response, "POST");
        const [, id, action, index, step] = drop;
        if (action === "rebroadcast") json(response, 200, await runActivation(() => airdrop.rebroadcast(wallet, id)));
        else if (action === "stop") json(response, 200, await runActivation(() => airdrop.stop(wallet, id)));
        else if (step === "prepare") json(response, 200, await runActivation(() => airdrop.prepare(wallet, id, Number(index))));
        else {
          const { transaction } = await readJson(request, 4096);
          json(response, 200, await runActivation(() => airdrop.submit(wallet, id, Number(index), transaction)));
        }
        return;
      }
    }
    if (router) {
      if (pathname === "/v1/flow") {
        method(request, response, "GET", "PUT");
        if (request.method === "GET") json(response, 200, await runActivation(() => router.myFlow(wallet)));
        else {
          const input = await readJson(request, 8_192);
          json(response, 200, await runActivation(() => router.saveFlow(wallet, input)));
        }
        return;
      }
      if (pathname === "/v1/runs") {
        method(request, response, "GET", "POST");
        if (request.method === "GET") json(response, 200, await router.myRuns(wallet));
        else json(response, 201, await runActivation(() => router.prepareRun(wallet)));
        return;
      }
      const run = /^\/v1\/runs\/([0-9a-f-]{36})(?:\/(retry)|\/steps\/([0-7]))?$/.exec(pathname);
      if (run) {
        if (run[2]) {
          method(request, response, "POST");
          json(response, 200, await runActivation(() => router.retryRun(wallet, run[1])));
        } else if (run[3] !== undefined) {
          method(request, response, "POST");
          const { transaction } = await readJson(request, 4_096);
          json(
            response,
            200,
            await runActivation(() => router.submitStep(wallet, run[1], Number(run[3]), transaction)),
          );
        } else {
          method(request, response, "GET");
          json(response, 200, await runActivation(() => router.run(wallet, run[1])));
        }
        return;
      }
    }
    const activationPath =
      /^\/v1\/projects\/([^/]+)\/activation(?:\/(prepare|confirm))?$/.exec(
        pathname,
      );
    if (activationPath && activation) {
      const mint = needAddress(activationPath[1]).toBase58();
      const action = activationPath[2];
      if (!action) {
        method(request, response, "GET");
        json(response, 200, await activation.status(mint, wallet));
      } else {
        method(request, response, "POST");
        const input = await readJson(request, 1024);
        const draftVersion = version(input.version);
        if (action === "confirm") {
          const result = await runActivation(() =>
            activation.confirm(mint, wallet, draftVersion),
          );
          json(response, 200, {
            activation: {
              draftVersion: result.draftVersion,
              verifiedSlot: result.verifiedSlot,
              activatedAt: result.activatedAt,
            },
          });
        } else {
          if (input.step !== "create" && input.step !== "lock")
            throw new ApiError(400, "invalid_setup_step");
          const { step } = input;
          json(
            response,
            200,
            await runActivation(() =>
              activation.prepare(
                mint,
                wallet,
                draftVersion,
                step,
                typeof input.confirmedWallet === "string"
                  ? input.confirmedWallet
                  : null,
              ),
            ),
          );
        }
      }
      return;
    }
    if (pathname === "/v1/projects") {
      method(request, response, "GET", "POST");
      if (request.method === "GET") {
        json(response, 200, { projects: await pilot.list(wallet) });
      } else {
        const { mint } = await readJson(request, 1024);
        const result = await pilot.apply(needAddress(mint), wallet);
        json(response, result.status === "created" ? 201 : 200, {
          project: result.project,
        });
      }
      return;
    }
    const project =
      /^\/v1\/projects\/([^/]+)(?:\/(draft)(?:\/(preview))?)?$/.exec(pathname);
    if (!project) throw new ApiError(404, "not_found");
    const mint = needAddress(project[1]).toBase58();
    if (project[3]) {
      method(request, response, "POST");
      const input = await readJson(request, 1024);
      json(
        response,
        200,
        await pilot.preview(mint, wallet, version(input.version), input.amount),
      );
    } else if (project[2]) {
      method(request, response, "PUT");
      const input = await readJson(request);
      const draft = await pilot.saveDraft(
        mint,
        wallet,
        version(input.expectedVersion),
        input.graph,
      );
      json(response, draft.status === "saved" ? 200 : 409, draft);
    } else {
      method(request, response, "GET");
      json(response, 200, await pilot.detail(mint, wallet));
    }
  }

  return async (request: IncomingMessage, response: ServerResponse) => {
    const raw = request.url ?? "";
    if (!/^\/v1\/(?:auth|projects|operator|coins|flow|runs|explorer|airdrops|automations)(?:\/|\?|$)/.test(raw))
      return false;
    if (raw.includes("?") || raw.includes("#"))
      throw new ApiError(400, "invalid_query");
    if (
      ["GET", "DELETE", "OPTIONS"].includes(request.method ?? "") &&
      (request.headers["transfer-encoding"] ||
        Number(request.headers["content-length"] ?? 0) !== 0)
    ) {
      response.setHeader("Connection", "close");
      throw new ApiError(400, "unexpected_body");
    }
    try {
      if (raw.startsWith("/v1/operator/"))
        await handleOperator(request, response, raw);
      else await handleBrowser(request, response, raw);
    } catch (error) {
      if (error instanceof AuthError)
        throw new ApiError(
          error.code === "invalid_wallet" ? 400 : 401,
          error.code,
        );
      throw error;
    }
    return true;
  };
}

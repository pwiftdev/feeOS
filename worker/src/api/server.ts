import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import {
  ApiError,
  json,
  operatorAuth,
  parseAddress,
  sendError,
} from "./http.ts";
import {
  createRpcGate,
  limitInspection,
  type InspectProject,
  type RpcGate,
} from "./rpc-inspection.ts";

type Handler = (
  request: IncomingMessage,
  response: ServerResponse,
) => Promise<boolean>;
interface Options {
  operatorToken: string;
  inspect: InspectProject;
  maxInFlight?: number;
  pilot?: (
    inspect: InspectProject,
    authorizeOperator: ReturnType<typeof operatorAuth>,
    gate: RpcGate,
  ) => Handler;
}

export function createPreflightServer({
  operatorToken,
  inspect,
  maxInFlight = 4,
  pilot,
}: Options) {
  const authorizeOperator = operatorAuth(operatorToken);
  const gate = createRpcGate(maxInFlight);
  const inspectProject = limitInspection(inspect, gate);
  const handlePilot = pilot?.(inspectProject, authorizeOperator, gate);

  async function handle(request: IncomingMessage, response: ServerResponse) {
    if (handlePilot && (await handlePilot(request, response))) return;
    if (request.method !== "GET") {
      response.setHeader("Allow", "GET");
      return json(response, 405, { error: "method_not_allowed" });
    }
    if (
      request.headers["transfer-encoding"] ||
      (request.headers["content-length"] &&
        request.headers["content-length"] !== "0")
    ) {
      response.setHeader("Connection", "close");
      return json(response, 400, { error: "unexpected_body" });
    }
    if (request.url === "/healthz")
      return json(response, 200, { status: "ok" });
    if (!request.url?.startsWith("/v1/pump/projects/"))
      return json(response, 404, { error: "not_found" });
    authorizeOperator(request);
    const url = new URL(request.url, "http://localhost");
    const path = /^\/v1\/pump\/projects\/([^/]+)$/.exec(url.pathname);
    if (!path) return json(response, 404, { error: "not_found" });
    if (
      url.hash ||
      [...url.searchParams.keys()].some((key) => key !== "creator") ||
      url.searchParams.getAll("creator").length > 1
    ) {
      return json(response, 400, { error: "invalid_query" });
    }
    const mint = parseAddress(path[1]);
    const creator = parseAddress(url.searchParams.get("creator"));
    if (!mint || (url.searchParams.has("creator") && !creator))
      return json(response, 400, { error: "invalid_address" });
    json(response, 200, await inspectProject(mint, creator ?? undefined));
  }

  const server = createServer(
    { headersTimeout: 5_000, requestTimeout: 10_000, maxHeaderSize: 8_192 },
    (request, response) => {
      void handle(request, response).catch((error: unknown) => {
        if (error instanceof ApiError && !response.headersSent) {
          if (error.code === "busy") response.setHeader("Retry-After", "2");
          if (error.status === 401 && request.url?.startsWith("/v1/pump/"))
            response.setHeader("WWW-Authenticate", "Bearer");
        }
        sendError(response, error);
      });
    },
  );
  server.on("checkContinue", (_request, response) => {
    response.setHeader("Connection", "close");
    json(response, 417, { error: "unexpected_body" });
  });
  server.setTimeout(20_000, (socket) => socket.destroy());
  return server;
}

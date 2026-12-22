import path from "node:path";

import {
  getChinaCaseProviderStatus,
  getCourtListenerStatus,
  searchCourtListenerCases,
} from "./courtlistener.mjs";
import { createWebRuntimeService } from "./web-runtime-service.mjs";
import { createWorkspaceStore } from "./workspace-store.mjs";

function sendJson(response, statusCode, payload) {
  response.statusCode = statusCode;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.end(JSON.stringify(payload));
}

async function readJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 1_000_000) {
      const error = new Error("请求内容过大");
      error.statusCode = 413;
      throw error;
    }
  }
  if (!body) return {};
  try {
    return JSON.parse(body);
  } catch {
    const error = new Error("请求内容不是有效的 JSON");
    error.statusCode = 400;
    throw error;
  }
}

function pageAccessToken(request) {
  return String(request.headers["x-qoder-access-token"] ?? "").trim();
}

function ownerKey(request) {
  const supplied = String(request.headers["x-lvshu-session-id"] ?? "").trim();
  return /^[a-zA-Z0-9_-]{8,120}$/.test(supplied) ? supplied : "local-web-session";
}

function streamHeaders(response, requestId) {
  response.statusCode = 200;
  response.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  response.setHeader("Cache-Control", "no-store, no-transform");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Accel-Buffering", "no");
  response.setHeader("X-Agent-Request-Id", requestId);
  response.flushHeaders?.();
}

export function createLocalApiMiddleware({ dataRoot, projectRoot = process.cwd() }) {
  const store = createWorkspaceStore(dataRoot);
  const outputRoot = path.join(dataRoot, "drafts", "web");
  const agentService = createWebRuntimeService({
    projectRoot,
    transport: "web-local-http",
    allowDingTalk: true,
  });

  return async function localApi(request, response, next) {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    if (!url.pathname.startsWith("/api/lvshu/")) return next();
    const sessionOwner = ownerKey(request);

    try {
      if (request.method === "GET" && url.pathname === "/api/lvshu/workspace") {
        return sendJson(response, 200, await store.getWorkspace());
      }

      if (request.method === "GET" && url.pathname === "/api/lvshu/legal/providers") {
        return sendJson(response, 200, {
          providers: [getCourtListenerStatus(), getChinaCaseProviderStatus()],
        });
      }

      if (request.method === "GET" && url.pathname === "/api/lvshu/agent/status") {
        return sendJson(response, 200, await agentService.getStatus({
          outputRoot,
          pageAccessToken: pageAccessToken(request),
        }));
      }

      if (request.method === "POST" && url.pathname === "/api/lvshu/agent/run") {
        const run = await agentService.prepareRun({
          ownerKey: sessionOwner,
          payload: await readJson(request),
          workspaceStore: store,
          outputRoot,
          pageAccessToken: pageAccessToken(request),
        });
        streamHeaders(response, run.requestId);
        const send = (event) => {
          if (!response.destroyed && !response.writableEnded) {
            response.write(`${JSON.stringify({ requestId: run.requestId, ...event })}\n`);
          }
        };
        response.once("close", () => {
          if (!response.writableEnded) agentService.cancel(sessionOwner, run.requestId);
        });
        try {
          await run.execute(send);
        } catch {
          // The shared Runtime emits a sanitized terminal error before rejecting.
        } finally {
          if (!response.destroyed && !response.writableEnded) response.end();
        }
        return;
      }

      const cancelMatch = url.pathname.match(/^\/api\/lvshu\/agent\/cancel\/([^/]+)$/);
      if (request.method === "POST" && cancelMatch) {
        return sendJson(response, 200, agentService.cancel(
          sessionOwner,
          decodeURIComponent(cancelMatch[1]),
        ));
      }

      if (request.method === "GET" && url.pathname === "/api/lvshu/dingtalk/status") {
        return sendJson(response, 200, agentService.getDingTalkStatus(sessionOwner));
      }

      if (request.method === "POST" && url.pathname === "/api/lvshu/dingtalk/configure") {
        return sendJson(response, 200, agentService.configureDingTalk(
          sessionOwner,
          await readJson(request),
        ));
      }

      if (request.method === "POST" && url.pathname === "/api/lvshu/dingtalk/send") {
        return sendJson(response, 200, await agentService.sendDingTalk(
          sessionOwner,
          await readJson(request),
        ));
      }

      if (request.method === "POST" && url.pathname === "/api/lvshu/clients") {
        return sendJson(response, 201, await store.createClient(await readJson(request)));
      }

      if (request.method === "POST" && url.pathname === "/api/lvshu/matters") {
        return sendJson(response, 201, await store.createMatter(await readJson(request)));
      }

      const materialMatch = url.pathname.match(/^\/api\/lvshu\/matters\/([^/]+)\/materials$/);
      if (request.method === "POST" && materialMatch) {
        const body = await readJson(request);
        return sendJson(response, 201, await store.importMatterMaterials(
          decodeURIComponent(materialMatch[1]),
          body.materials,
        ));
      }

      if (request.method === "POST" && url.pathname === "/api/lvshu/leads") {
        return sendJson(response, 201, await store.createLead(await readJson(request)));
      }

      const workItemMatch = url.pathname.match(/^\/api\/lvshu\/work-items\/([^/]+)$/);
      if (request.method === "PATCH" && workItemMatch) {
        const body = await readJson(request);
        return sendJson(response, 200, await store.updateWorkItem(decodeURIComponent(workItemMatch[1]), body));
      }

      if (request.method === "POST" && url.pathname === "/api/lvshu/legal/search") {
        const body = await readJson(request);
        const result = await searchCourtListenerCases(body);
        await store.recordKnowledgeSearch({
          query: result.query,
          provider: result.provider,
          resultCount: result.resultCount,
        });
        return sendJson(response, 200, result);
      }

      return sendJson(response, 404, { error: "接口不存在" });
    } catch (error) {
      const statusCode = Number(error?.statusCode) || 500;
      return sendJson(response, statusCode, {
        error: error instanceof Error ? error.message : String(error),
        ...(error?.code ? { code: error.code } : {}),
      });
    }
  };
}

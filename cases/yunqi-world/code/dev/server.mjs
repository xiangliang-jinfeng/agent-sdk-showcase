// Local preview: serves web/ as static files and runs the real Function chain
// (adapter.mjs + handler.mjs) against in-memory fakes. Loopback only, no cloud resources.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serveSite } from "../functions/adapter.mjs";
import { handleApp } from "../functions/handler.mjs";
import { createFakeSupabase } from "./fake-supabase.mjs";
import { createFakeStorage } from "./fake-storage.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "../web");
const tokenFile = path.join(here, ".local-token");
const port = Number(process.argv.find((a) => a.startsWith("--port="))?.slice(7) || 8787);
const instanceId = "0f0f0f0f-0000-4000-8000-000000000001";
const MAX_BODY = 8 * 1024 * 1024;
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ico": "image/x-icon", ".json": "application/json", ".txt": "text/plain; charset=utf-8",
};

function loadToken() {
  const fromEnv = (process.env.YUNQI_WORKER_TOKEN || "").trim();
  if (fromEnv) return fromEnv;
  if (fs.existsSync(tokenFile)) {
    const saved = fs.readFileSync(tokenFile, "utf8").trim();
    if (saved.length >= 16) return saved;
  }
  const fresh = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
  fs.writeFileSync(tokenFile, fresh + "\n", { mode: 0o600 });
  return fresh;
}

const workerToken = loadToken();
const db = createFakeSupabase();
export const storage = createFakeStorage();
const env = (name) => ({
  SUPABASE_URL: "https://db.local/", SUPABASE_ANON_KEY: "local-anon-key", WORKER_TOKEN: workerToken,
  MAX_ACTIVE_JOBS: process.env.YUNQI_MAX_ACTIVE_JOBS,
})[name];
const serve = serveSite((context) => handleApp({ ...context, storage, env }), { createClient: () => db, env });

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error("payload_too_large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function handleFunction(req, res) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  headers.set("x-instance-id", instanceId);
  const hasBody = !["GET", "HEAD"].includes(req.method);
  const body = hasBody ? await readBody(req) : undefined;
  const request = new Request(`http://127.0.0.1:${port}${req.url}`, { method: req.method, headers, body: body && body.length ? body : undefined });
  const response = await serve(request);
  const out = Buffer.from(await response.arrayBuffer());
  const outHeaders = {};
  response.headers.forEach((value, name) => { outHeaders[name] = value; });
  outHeaders["content-length"] = String(out.length);
  res.writeHead(response.status, outHeaders);
  res.end(out);
  return response.status;
}

function handleStatic(req, res) {
  const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
  const target = path.resolve(webRoot, "." + (pathname === "/" ? "/index.html" : pathname));
  if (!target.startsWith(webRoot + path.sep) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
    return 404;
  }
  res.writeHead(200, { "content-type": MIME[path.extname(target)] || "application/octet-stream", "cache-control": "no-cache" });
  fs.createReadStream(target).pipe(res);
  return 200;
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  let status = 500;
  try {
    status = req.url.startsWith("/functions/v1/") ? await handleFunction(req, res) : handleStatic(req, res);
  } catch (error) {
    status = error.status || 500;
    if (!res.headersSent) {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: status === 413 ? "payload_too_large" : "dev_server_error" }));
    }
  }
  console.log(`${new Date().toISOString()} ${req.method} ${req.url.split("?")[0]} -> ${status} (${Date.now() - started}ms)`);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`yunqi-world dev server pid=${process.pid} url=http://127.0.0.1:${port}/ token-file=${tokenFile}`);
});

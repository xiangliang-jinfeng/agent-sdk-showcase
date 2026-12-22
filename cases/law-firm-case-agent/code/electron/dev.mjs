import { existsSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const electronPath = require("electron");
const electronDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(electronDirectory, "..");

try {
  process.loadEnvFile(path.join(projectRoot, ".env.local"));
} catch (error) {
  if (error?.code !== "ENOENT") throw error;
}

const host = "127.0.0.1";
const port = process.env.LVSHU_PORT || "3001";
const startUrl = process.env.ELECTRON_START_URL || `http://${host}:${port}`;
let webProcess;
let electronProcess;

function serverReady(url) {
  return new Promise((resolve) => {
    const request = http.get(url, (response) => {
      response.resume();
      resolve((response.statusCode ?? 500) < 500);
    });
    request.setTimeout(1_000, () => request.destroy());
    request.once("error", () => resolve(false));
  });
}

async function waitForServer(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await serverReady(url)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`律枢本地界面未能在 ${url} 启动。`);
}

function resolveViteBinary() {
  const executable = process.platform === "win32" ? "vite.cmd" : "vite";
  const candidates = [
    path.join(projectRoot, "node_modules", ".bin", executable),
    path.join(projectRoot, "..", "node_modules", ".bin", executable),
  ];
  const binary = candidates.find(existsSync);
  if (!binary) throw new Error("未找到 Vite，请先安装项目依赖。");
  return binary;
}

async function start() {
  if (!await serverReady(startUrl)) {
    const url = new URL(startUrl);
    webProcess = spawn(resolveViteBinary(), ["--host", url.hostname, "--port", url.port || "3001"], {
      cwd: projectRoot,
      env: { ...process.env },
      stdio: "inherit",
    });
    await waitForServer(startUrl);
  }

  electronProcess = spawn(electronPath, [projectRoot], {
    cwd: projectRoot,
    env: { ...process.env, ELECTRON_START_URL: startUrl },
    stdio: "inherit",
  });

  electronProcess.once("exit", (code) => {
    if (webProcess && !webProcess.killed) webProcess.kill("SIGTERM");
    process.exit(code ?? 0);
  });
}

function stop() {
  if (electronProcess && !electronProcess.killed) electronProcess.kill("SIGTERM");
  if (webProcess && !webProcess.killed) webProcess.kill("SIGTERM");
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
start().catch((error) => {
  console.error(error);
  stop();
  process.exit(1);
});

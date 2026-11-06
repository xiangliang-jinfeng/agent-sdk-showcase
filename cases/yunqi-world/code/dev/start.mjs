// Booth launcher: local dev server + a fresh world + the SDK worker + the browser, all on loopback.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const workerDir = path.join(root, "worker");
const workerCli = path.join(workerDir, "src", "cli.mjs");
const tokenFile = path.join(here, ".local-token");
const { values } = parseArgs({
  options: {
    port: { type: "string", default: "8787" },
    title: { type: "string", default: "云栖世界 · 现场共创" },
    mode: { type: "string", default: "ai" },
    concurrency: { type: "string", default: "5" },
    "new-world": { type: "boolean", default: false },
    "no-browser": { type: "boolean", default: false },
  },
});
const port = Number(values.port);
const site = `http://127.0.0.1:${port}`;
const log = (...parts) => console.log(new Date().toISOString(), "[start]", ...parts);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const children = [];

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

async function probe() {
  try {
    const res = await fetch(`${site}/functions/v1/app/state`, { headers: { "x-visitor": "yunqi-launcher-probe-0000" } });
    const data = await res.json().catch(() => ({}));
    if (res.status === 200 && data.world) return "world";
    if (res.status === 409) return "empty";
    return "foreign";
  } catch {
    return "down";
  }
}

function run(name, args, env, { cwd = root, prefix = true } = {}) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  const forward = (stream, out) => {
    let rest = "";
    stream.on("data", (chunk) => {
      rest += chunk;
      const lines = rest.split("\n");
      rest = lines.pop();
      for (const line of lines) out.write(prefix ? `[${name}] ${line}\n` : line + "\n");
    });
  };
  forward(child.stdout, process.stdout);
  forward(child.stderr, process.stderr);
  child.on("exit", (code, signal) => log(`${name} 已退出 (${signal || code})`));
  children.push(child);
  return child;
}

function workerCommand(args, env) {
  const result = spawnSync(process.execPath, [workerCli, ...args], { cwd: workerDir, env, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${args[0]} 失败：${(result.stderr || result.stdout || "").trim()}`);
  return result.stdout.trim();
}

function openBrowser(url) {
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  spawn(opener, args, { stdio: "ignore", detached: true }).unref();
}

async function main() {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`端口无效：${values.port}`);
  if (values.mode !== "ai" && values.mode !== "demo") throw new Error("--mode 只能是 ai 或 demo");
  if (!fs.existsSync(path.join(workerDir, "node_modules", "sharp"))) {
    log("worker 依赖未安装，正在执行 npm install（需要网络）…");
    const install = spawnSync("npm", ["install", "--no-audit", "--no-fund"], { cwd: workerDir, stdio: "inherit" });
    if (install.status !== 0) throw new Error("npm install 失败，请在 worker/ 目录手动安装后重试");
  }
  const token = loadToken();
  // The booth browser is a single visitor, so the per-visitor cap must match the worker lanes.
  const env = {
    ...process.env, YUNQI_WORKER_TOKEN: token, YUNQI_SITE_URL: site,
    YUNQI_CONCURRENCY: values.concurrency, YUNQI_MAX_ACTIVE_JOBS: values.concurrency,
  };

  let status = await probe();
  if (status === "down") {
    run("server", [path.join(here, "server.mjs"), `--port=${port}`], env);
    for (let i = 0; i < 50 && status === "down"; i++) {
      await sleep(200);
      status = await probe();
    }
    if (status === "down") throw new Error("dev server 未能在 10 秒内启动");
  } else {
    log(`复用已在运行的 dev server ${site}`);
  }
  if (status === "foreign") throw new Error(`端口 ${port} 被其他程序占用（可能是旧版启动器），请先关闭它，或用 --port 换一个端口`);

  workerCommand(["check"], env);
  if (status === "empty" || values["new-world"]) {
    log(workerCommand(["init-world", "--title", values.title, "--mode", values.mode], env));
  } else {
    log("沿用当前画卷（加 --new-world 可开启新画卷并归档旧的）");
  }

  run("worker", [workerCli, "run"], env, { cwd: workerDir });
  log(`大屏地址 ${site}/  ·  按 Ctrl+C 结束全部进程（画卷数据只在内存中，关闭后清空）`);
  if (!values["no-browser"]) openBrowser(`${site}/`);

  const shutdown = () => {
    log("停止中…");
    for (const child of children) child.kill("SIGTERM");
    setTimeout(() => {
      for (const child of children) child.kill("SIGKILL");
      process.exit(0);
    }, 8000).unref();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error(error.message);
  for (const child of children) child.kill("SIGTERM");
  process.exit(1);
});

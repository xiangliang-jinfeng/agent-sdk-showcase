import { spawn } from "node:child_process";

const children = [
  spawn(process.execPath, ["runner/server.mjs"], { stdio: "inherit", env: process.env }),
  spawn("npm", ["run", "dev"], { stdio: "inherit", env: process.env }),
];

let stopping = false;
function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  windowlessExit(exitCode);
}

function windowlessExit(exitCode) {
  const timer = setTimeout(() => process.exit(exitCode), 800);
  timer.unref();
}

for (const child of children) {
  child.on("error", (error) => {
    process.stderr.write(`${error.message}\n`);
    stop(1);
  });
  child.on("exit", (code, signal) => {
    if (!stopping && signal !== "SIGTERM") stop(code ?? 1);
  });
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

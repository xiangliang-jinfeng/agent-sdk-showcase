import react from "@vitejs/plugin-react";
import path from "node:path";
import { defineConfig, loadEnv } from "vite";

import { createLocalApiMiddleware } from "./lib/agent/local-api.mjs";

const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === "seatbelt";

export default defineConfig(({ mode }) => {
  const localEnv = loadEnv(mode, process.cwd(), "");
  for (const [key, value] of Object.entries(localEnv)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }

  const dataRoot = path.resolve(process.cwd(), ".lvshu-data");

  return {
    base: "./",
    cacheDir: ".vite-cache",
    plugins: [
      react(),
      {
        name: "lvshu-local-api",
        configureServer(server) {
          server.middlewares.use(createLocalApiMiddleware({ dataRoot, projectRoot: process.cwd() }));
        },
        configurePreviewServer(server) {
          server.middlewares.use(createLocalApiMiddleware({ dataRoot, projectRoot: process.cwd() }));
        },
      },
    ],
    server: {
      host: "127.0.0.1",
      port: 3001,
      strictPort: true,
      watch: isCodexSeatbeltSandbox
        ? { useFsEvents: false, usePolling: true }
        : undefined,
    },
    build: {
      outDir: "renderer-dist",
      emptyOutDir: true,
    },
  };
});

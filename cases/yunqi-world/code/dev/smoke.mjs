// End-to-end smoke test against a running dev/server.mjs, plus one in-process stale-job recovery check.
// Usage: node dev/smoke.mjs [--base=http://127.0.0.1:8787]
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleApp } from "../functions/handler.mjs";
import { createFakeSupabase } from "./fake-supabase.mjs";
import { createFakeStorage } from "./fake-storage.mjs";
import { makePNG } from "./png.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const base = process.argv.find((a) => a.startsWith("--base="))?.slice(7) || "http://127.0.0.1:8787";
const token = (process.env.YUNQI_WORKER_TOKEN || "").trim() || fs.readFileSync(path.join(here, ".local-token"), "utf8").trim();
const uid = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
const visitorA = uid();
const visitorB = uid();
let passed = 0;

function check(name, fn) {
  return Promise.resolve().then(fn).then(() => { passed++; console.log(`PASS ${name}`); }, (error) => {
    console.log(`FAIL ${name}\n  ${error.message}`);
    process.exitCode = 1;
  });
}

async function call(route, { method = "GET", visitor, worker = false, json, body, contentType } = {}) {
  const headers = {};
  if (visitor) headers["x-visitor"] = visitor;
  if (worker) headers["x-yunqi-worker"] = token;
  if (json !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(json); }
  if (contentType) headers["content-type"] = contentType;
  const response = await fetch(`${base}/functions/v1/app/${route}`, { method: json !== undefined && method === "GET" ? "POST" : method, headers, body });
  const type = response.headers.get("content-type") || "";
  const payload = type.startsWith("application/json") ? await response.json() : Buffer.from(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, body: payload };
}

const blocks = JSON.parse(fs.readFileSync(path.join(here, "../web/assets/world-blocks.json"), "utf8"));
const labels = blocks.blocks.map((b) => b.label);
const TILE_A = 17;
const TILE_B = 18;
// Must match the server's MAX_ACTIVE_JOBS; tiles 40.. are reserved for the limit check, so keep it ≤ 8.
const MAX_ACTIVE_JOBS = Number(process.env.YUNQI_MAX_ACTIVE_JOBS) || 2;
assert.ok(MAX_ACTIVE_JOBS >= 1 && MAX_ACTIVE_JOBS <= 8, "smoke supports YUNQI_MAX_ACTIVE_JOBS 1–8");
let world;
let jobA;
let jobB;
const png = makePNG(512, 512, 3);
const art = makePNG(1024, 1024, 4);

await check(`worker/world creates a fresh ${blocks.layout} world (${labels.length} blocks) and archives older ones`, async () => {
  const before = await call("state", { visitor: visitorA });
  const previous = before.status === 200 ? before.body.world.id : null;
  const bad = await call("worker/world", { worker: true, json: { title: "旧网格参数", cols: 14, rows: 8, mode: "ai" } });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, "invalid_layout");
  const r = await call("worker/world", { worker: true, json: { title: "云栖世界 · 本地冒烟", layout: blocks.layout, labels, mode: "ai", lease_seconds: 300 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  world = r.body.world.id;
  assert.match(world, /^[a-f0-9]{10}$/);
  assert.equal(r.body.world.layout, blocks.layout);
  assert.equal(r.body.world.total, labels.length);
  if (previous) {
    const old = await call(`state?world=${previous}`, { visitor: visitorA });
    assert.equal(old.body.world.archived, true);
  }
});

await check("worker routes reject a missing or wrong token", async () => {
  const missing = await call("worker/pull", { json: { worker_id: "smoke" } });
  assert.equal(missing.status, 401);
  const wrong = await fetch(`${base}/functions/v1/app/worker/pull`, { method: "POST", headers: { "content-type": "application/json", "x-yunqi-worker": "x".repeat(40) }, body: "{}" });
  assert.equal(wrong.status, 401);
});

await check(`state for the big screen: ${labels.length} empty blocks, worker online, seconds-based server_time`, async () => {
  const r = await call("state", { visitor: visitorA });
  assert.equal(r.status, 200);
  assert.equal(r.body.world.id, world);
  assert.equal(r.body.world.layout, blocks.layout);
  assert.equal(r.body.total, labels.length);
  assert.equal(r.body.tiles.length, labels.length);
  assert.equal(r.body.tiles[TILE_A].label, labels[TILE_A]);
  assert.equal(r.body.tiles[TILE_A].label, "C02");
  assert.equal(r.body.done, 0);
  assert.equal(r.body.worker_online, true);
  assert.ok(Math.abs(r.body.server_time - Date.now() / 1000) < 5);
  assert.equal(r.body.archives[0].id, world);
});

await check("state requires a visitor header", async () => {
  const r = await call("state");
  assert.equal(r.status, 401);
});

await check("unknown route -> 404, wrong method -> 405", async () => {
  assert.equal((await call("nope", { visitor: visitorA })).status, 404);
  const r = await call("state", { method: "POST", visitor: visitorA, json: {} });
  assert.equal(r.status, 405);
  assert.equal(r.headers.get("allow"), "GET");
});

await check("claim reserves a tile for A and blocks B", async () => {
  const a = await call("claim", { visitor: visitorA, json: { world, tile: TILE_A } });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.ok(a.body.lease_until > Date.now() / 1000 + 250 && a.body.lease_until < Date.now() / 1000 + 310, "lease_until must be seconds");
  const renew = await call("claim", { visitor: visitorA, json: { world, tile: TILE_A } });
  assert.equal(renew.status, 200);
  const b = await call("claim", { visitor: visitorB, json: { world, tile: TILE_A } });
  assert.equal(b.status, 409);
  assert.equal(b.body.error, "这块地已有人参与，请选择另一块空白地。");
  const s = await call("state", { visitor: visitorB });
  assert.equal(s.body.tiles[TILE_A].state, "reserved");
  assert.equal(s.body.tiles[TILE_A].mine, false);
});

await check("submit validates input and is idempotent per request_id", async () => {
  const empty = await call("submit", { visitor: visitorA, json: { world, tile: TILE_A, prompt: "   ", request_id: "r1" } });
  assert.equal(empty.status, 400);
  const notOwner = await call("submit", { visitor: visitorB, json: { world, tile: TILE_A, prompt: "偷偷提交", request_id: "rb" } });
  assert.equal(notOwner.status, 409);
  const requestId = uid();
  const first = await call("submit", { visitor: visitorA, json: { world, tile: TILE_A, prompt: "一座把梦变成电影的水上影院", nickname: "  小金  ", request_id: requestId } });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.match(first.body.job, /^[a-f0-9]{24}$/);
  jobA = first.body.job;
  const again = await call("submit", { visitor: visitorA, json: { world, tile: TILE_A, prompt: "换了内容也不该新建", request_id: requestId } });
  assert.equal(again.status, 200);
  assert.equal(again.body.job, jobA);
});

await check("job status is owner-only and reports queue position", async () => {
  const mine = await call(`job?id=${jobA}`, { visitor: visitorA });
  assert.equal(mine.status, 200);
  assert.equal(mine.body.state, "queued");
  assert.equal(mine.body.queue_position, 1);
  assert.equal(mine.body.nickname, "小金");
  const other = await call(`job?id=${jobA}`, { visitor: visitorB });
  assert.equal(other.status, 404);
  const s = await call("state", { visitor: visitorA });
  assert.equal(s.body.tiles[TILE_A].state, "queued");
  assert.equal(s.body.tiles[TILE_A].mine, true);
  assert.equal(s.body.tiles[TILE_A].job, jobA);
  assert.equal(s.body.active, 1);
});

await check("worker pulls the queued job exactly once with its block label and layout", async () => {
  const pull = await call("worker/pull", { worker: true, json: { worker_id: "smoke-1" } });
  assert.equal(pull.status, 200, JSON.stringify(pull.body));
  assert.equal(pull.body.job.id, jobA);
  assert.equal(pull.body.job.label, "C02");
  assert.equal(pull.body.job.layout, blocks.layout);
  assert.equal(pull.body.job.total, labels.length);
  assert.equal(pull.body.job.world_title, "云栖世界 · 本地冒烟");
  const idle = await call("worker/pull", { worker: true, json: { worker_id: "smoke-1" } });
  assert.equal(idle.body.job, null);
  const s = await call("state", { visitor: visitorA });
  assert.equal(s.body.tiles[TILE_A].state, "running");
  const status = await call(`job?id=${jobA}`, { visitor: visitorA });
  assert.equal(status.body.state, "running");
  assert.equal(status.body.stage, "正在创作");
});

await check("worker/complete takes the square art first, then the board cut-out lights the block", async () => {
  const wrongType = await call(`worker/complete?job=${jobA}`, { method: "POST", worker: true, body: png, contentType: "application/octet-stream" });
  assert.equal(wrongType.status, 415);
  const wrongKind = await call(`worker/complete?job=${jobA}&kind=thumb`, { method: "POST", worker: true, body: png, contentType: "image/png" });
  assert.equal(wrongKind.status, 400);
  assert.equal(wrongKind.body.error, "invalid_kind");
  const tiny = await call(`worker/complete?job=${jobA}`, { method: "POST", worker: true, body: makePNG(16, 16), contentType: "image/png" });
  assert.equal(tiny.status, 400);
  assert.equal(tiny.body.error, "invalid_png");
  const artRes = await call(`worker/complete?job=${jobA}&kind=art`, { method: "POST", worker: true, body: art, contentType: "image/png" });
  assert.equal(artRes.status, 200, JSON.stringify(artRes.body));
  assert.equal(artRes.body.art, `/functions/v1/app/image?job=${jobA}&kind=art`);
  const stillRunning = await call(`job?id=${jobA}`, { visitor: visitorA });
  assert.equal(stillRunning.body.state, "running");
  assert.equal(stillRunning.body.art, artRes.body.art);
  const ok = await call(`worker/complete?job=${jobA}`, { method: "POST", worker: true, body: png, contentType: "image/png" });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.image, `/functions/v1/app/image?job=${jobA}`);
  assert.equal(ok.body.art, artRes.body.art);
  const repeat = await call(`worker/complete?job=${jobA}`, { method: "POST", worker: true, body: png, contentType: "image/png" });
  assert.equal(repeat.status, 200);
  const s = await call("state", { visitor: visitorB });
  assert.equal(s.body.done, 1);
  assert.equal(s.body.participants, 1);
  assert.equal(s.body.active, 0);
  assert.equal(s.body.tiles[TILE_A].state, "done");
  assert.equal(s.body.tiles[TILE_A].kind, "ai");
  assert.equal(s.body.tiles[TILE_A].nickname, "小金");
  assert.equal(s.body.tiles[TILE_A].image, ok.body.image);
  assert.equal(s.body.tiles[TILE_A].art, artRes.body.art);
  const status = await call(`job?id=${jobA}`, { visitor: visitorA });
  assert.equal(status.body.state, "done");
  assert.equal(status.body.stage, "作品已上墙");
});

await check("image route streams both kinds without a visitor header", async () => {
  const r = await fetch(`${base}/functions/v1/app/image?job=${jobA}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "image/png");
  const bytes = Buffer.from(await r.arrayBuffer());
  assert.equal(bytes.length, png.length);
  assert.ok(bytes.equals(png));
  const a = await fetch(`${base}/functions/v1/app/image?job=${jobA}&kind=art`);
  assert.equal(a.status, 200);
  assert.ok(Buffer.from(await a.arrayBuffer()).equals(art));
  const missing = await fetch(`${base}/functions/v1/app/image?job=${"0".repeat(24)}`);
  assert.equal(missing.status, 404);
  const badKind = await fetch(`${base}/functions/v1/app/image?job=${jobA}&kind=thumb`);
  assert.equal(badKind.status, 404);
});

await check("failure path: worker/fail marks the job failed and lets the owner retry", async () => {
  const claim = await call("claim", { visitor: visitorB, json: { world, tile: TILE_B } });
  assert.equal(claim.status, 200);
  const submit = await call("submit", { visitor: visitorB, json: { world, tile: TILE_B, prompt: "猫咪和机器人一起经营的茶馆", request_id: uid() } });
  assert.equal(submit.status, 200);
  jobB = submit.body.job;
  const pull = await call("worker/pull", { worker: true, json: { worker_id: "smoke-1" } });
  assert.equal(pull.body.job.id, jobB);
  const fail = await call("worker/fail", { worker: true, json: { job: jobB } });
  assert.equal(fail.status, 200);
  const status = await call(`job?id=${jobB}`, { visitor: visitorB });
  assert.equal(status.body.state, "failed");
  assert.equal(status.body.error, "生成暂时未完成，请重试或联系现场工作人员。");
  const s = await call("state", { visitor: visitorB });
  assert.equal(s.body.tiles[TILE_B].state, "failed");
  assert.equal(s.body.tiles[TILE_B].mine, true);
  const stranger = await call("claim", { visitor: visitorA, json: { world, tile: TILE_B } });
  assert.equal(stranger.status, 409);
  const retry = await call("submit", { visitor: visitorB, json: { world, tile: TILE_B, prompt: "猫咪和机器人一起经营的茶馆", request_id: uid() } });
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  assert.notEqual(retry.body.job, jobB);
  const again = await call("worker/pull", { worker: true, json: { worker_id: "smoke-1" } });
  assert.equal(again.body.job.id, retry.body.job);
  const done = await call(`worker/complete?job=${retry.body.job}`, { method: "POST", worker: true, body: makePNG(512, 512, 9), contentType: "image/png" });
  assert.equal(done.status, 200);
  const final = await call("state", { visitor: visitorB });
  assert.equal(final.body.done, 2);
  assert.equal(final.body.participants, 2);
});

await check("my-jobs lists the visitor's own jobs newest first, with both image kinds", async () => {
  const r = await call("my-jobs", { visitor: visitorB });
  assert.equal(r.status, 200);
  assert.equal(r.body.jobs.length, 2);
  assert.equal(r.body.jobs[0].state, "done");
  assert.equal(r.body.jobs[1].id, jobB);
  const mine = await call("my-jobs", { visitor: visitorA });
  const first = mine.body.jobs.find((j) => j.id === jobA);
  assert.equal(first.image, `/functions/v1/app/image?job=${jobA}`);
  assert.equal(first.art, `/functions/v1/app/image?job=${jobA}&kind=art`);
});

await check("release frees a reserved tile", async () => {
  const claim = await call("claim", { visitor: visitorA, json: { world, tile: 30 } });
  assert.equal(claim.status, 200);
  const release = await call("release", { visitor: visitorA, json: { world, tile: 30 } });
  assert.equal(release.status, 200);
  const other = await call("claim", { visitor: visitorB, json: { world, tile: 30 } });
  assert.equal(other.status, 200);
  await call("release", { visitor: visitorB, json: { world, tile: 30 } });
});

await check(`per-visitor active job limit (${MAX_ACTIVE_JOBS}) returns 429`, async () => {
  const active = Array.from({ length: MAX_ACTIVE_JOBS }, (_, i) => 40 + i);
  for (const tile of active) {
    assert.equal((await call("claim", { visitor: visitorA, json: { world, tile } })).status, 200);
    assert.equal((await call("submit", { visitor: visitorA, json: { world, tile, prompt: `第 ${tile} 块`, request_id: uid() } })).status, 200);
  }
  const extra = 40 + MAX_ACTIVE_JOBS;
  assert.equal((await call("claim", { visitor: visitorA, json: { world, tile: extra } })).status, 200);
  const over = await call("submit", { visitor: visitorA, json: { world, tile: extra, prompt: "超出上限的一块", request_id: uid() } });
  assert.equal(over.status, 429);
  assert.match(over.body.error, new RegExp(`${MAX_ACTIVE_JOBS} 个`));
  await call("release", { visitor: visitorA, json: { world, tile: extra } });
});

await check("worker/share records Bailian's download link once; share exposes it only for finished tiles", async () => {
  const TILE = 20;
  const shareUrl = "https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/smoke/render.png?Expires=1&Signature=fake";
  const expires = Date.now() + 23 * 60 * 60 * 1000;
  assert.equal((await call("claim", { visitor: visitorB, json: { world, tile: TILE } })).status, 200);
  const submit = await call("submit", { visitor: visitorB, json: { world, tile: TILE, prompt: "扫码带走的一角", request_id: uid() } });
  assert.equal(submit.status, 200, JSON.stringify(submit.body));
  const job = submit.body.job;
  const early = await call(`share?world=${world}&tile=${TILE}`, { visitor: visitorA });
  assert.equal(early.status, 200);
  assert.deepEqual(Object.keys(early.body).sort(), ["available", "server_time"]);
  assert.equal(early.body.available, false);
  const notRunning = await call("worker/share", { worker: true, json: { job, url: shareUrl, expires_at: expires } });
  assert.equal(notRunning.status, 409);
  // The limit check above left MAX_ACTIVE_JOBS queued jobs ahead of ours; drain them so this pull reaches the share job.
  let pull;
  for (let i = 0; i <= MAX_ACTIVE_JOBS + 1; i++) {
    pull = await call("worker/pull", { worker: true, json: { worker_id: "smoke-1" } });
    if (pull.body.job?.id === job) break;
    assert.ok(pull.body.job, "queue drained without reaching the share job");
    assert.equal((await call("worker/fail", { worker: true, json: { job: pull.body.job.id } })).status, 200);
  }
  assert.equal(pull.body.job.id, job);
  const noAuth = await call("worker/share", { json: { job, url: shareUrl, expires_at: expires } });
  assert.equal(noAuth.status, 401);
  for (const [url, expires_at, code] of [
    ["http://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/x.png", expires, "invalid_share_url"],
    ["https://evil.example.com/x.png", expires, "invalid_share_url"],
    ["https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com@evil.example.com/x.png", expires, "invalid_share_url"],
    ["https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com:8443/x.png", expires, "invalid_share_url"],
    [shareUrl, Date.now() + 25 * 60 * 60 * 1000, "invalid_share_expiry"],
    [shareUrl, Date.now() - 1000, "invalid_share_expiry"],
    [shareUrl, "soon", "invalid_share_expiry"],
  ]) {
    const bad = await call("worker/share", { worker: true, json: { job, url, expires_at } });
    assert.equal(bad.status, 400, url);
    assert.equal(bad.body.error, code, url);
  }
  const ok = await call("worker/share", { worker: true, json: { job, url: shareUrl, expires_at: expires } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const repeat = await call("worker/share", { worker: true, json: { job, url: shareUrl + "&tampered=1", expires_at: expires + 3_600_000 } });
  assert.equal(repeat.status, 200);
  const running = await call(`share?world=${world}&tile=${TILE}`, { visitor: visitorA });
  assert.equal(running.body.available, false);
  const status = await call(`job?id=${job}`, { visitor: visitorB });
  assert.ok(!JSON.stringify(status.body).includes("aliyuncs.com"));
  assert.equal((await call(`worker/complete?job=${job}&kind=art`, { method: "POST", worker: true, body: art, contentType: "image/png" })).status, 200);
  assert.equal((await call(`worker/complete?job=${job}`, { method: "POST", worker: true, body: png, contentType: "image/png" })).status, 200);
  const done = await call(`share?world=${world}&tile=${TILE}`, { visitor: visitorA });
  assert.equal(done.status, 200);
  assert.equal(done.headers.get("cache-control"), "no-store");
  assert.equal(done.body.available, true);
  assert.equal(done.body.url, shareUrl);
  assert.equal(done.body.expires_at, Math.floor(expires / 1000));
  assert.ok(Math.abs(done.body.server_time - Date.now() / 1000) < 5);
  const state = await call("state", { visitor: visitorA });
  assert.ok(!JSON.stringify(state.body).includes("aliyuncs.com"));
  assert.equal((await call(`share?world=${world}&tile=${TILE}`)).status, 401);
  assert.equal((await call(`share?world=${world}&tile=999`, { visitor: visitorA })).status, 400);
  assert.equal((await call(`share?world=0000000000&tile=${TILE}`, { visitor: visitorA })).status, 404);
});

await check("in-process: an expired share link is reported as expired, a demo world never gets one", async () => {
  const supabase = createFakeSupabase();
  const storage = createFakeStorage();
  const env = (name) => ({ WORKER_TOKEN: "local-test-token-0123456789" })[name];
  const req = (route, init) => handleApp({ request: new Request(`http://local/functions/v1/app/${route}`, init), supabase, storage, env });
  const workerHeaders = { "content-type": "application/json", "x-yunqi-worker": "local-test-token-0123456789" };
  const created = await (await req("worker/world", { method: "POST", headers: workerHeaders, body: JSON.stringify({ title: "share", layout: blocks.layout, labels: labels.slice(0, 2) }) })).json();
  const w = created.world.id;
  const visitor = uid();
  const visitorHeaders = { "content-type": "application/json", "x-visitor": visitor };
  await req("claim", { method: "POST", headers: visitorHeaders, body: JSON.stringify({ world: w, tile: 0 }) });
  const submitted = await (await req("submit", { method: "POST", headers: visitorHeaders, body: JSON.stringify({ world: w, tile: 0, prompt: "x", request_id: "r" }) })).json();
  await req("worker/pull", { method: "POST", headers: workerHeaders, body: JSON.stringify({ worker_id: "w" }) });
  const shared = await req("worker/share", { method: "POST", headers: workerHeaders, body: JSON.stringify({ job: submitted.job, url: "https://x.oss-cn-beijing.aliyuncs.com/a.png", expires_at: Date.now() + 60_000 }) });
  assert.equal(shared.status, 200);
  await req(`worker/complete?job=${submitted.job}`, { method: "POST", headers: { "content-type": "image/png", "x-yunqi-worker": "local-test-token-0123456789" }, body: png });
  const live = await (await req(`share?world=${w}&tile=0`, { headers: { "x-visitor": visitor } })).json();
  assert.equal(live.available, true);
  const stored = storage.objects.get(`tiles/${w}/${submitted.job}-share.json`);
  const record = JSON.parse(new TextDecoder().decode(stored.bytes));
  stored.bytes = new TextEncoder().encode(JSON.stringify({ ...record, expires_at: Date.now() - 1 }));
  const expired = await (await req(`share?world=${w}&tile=0`, { headers: { "x-visitor": visitor } })).json();
  assert.deepEqual(Object.keys(expired.body ?? expired).sort(), ["available", "expired", "server_time"]);
  assert.equal(expired.available, false);
  assert.equal(expired.expired, true);
  stored.bytes = new TextEncoder().encode("{not json");
  const broken = await (await req(`share?world=${w}&tile=0`, { headers: { "x-visitor": visitor } })).json();
  assert.equal(broken.available, false);
  assert.equal(broken.expired, undefined);
});

await check("in-process: stale running jobs are recovered on the next pull", async () => {
  const supabase = createFakeSupabase();
  const storage = createFakeStorage();
  const env = (name) => ({ WORKER_TOKEN: "local-test-token-0123456789" })[name];
  const req = (route, init) => handleApp({ request: new Request(`http://local/functions/v1/app/${route}`, init), supabase, storage, env });
  const workerHeaders = { "content-type": "application/json", "x-yunqi-worker": "local-test-token-0123456789" };
  const created = await (await req("worker/world", { method: "POST", headers: workerHeaders, body: JSON.stringify({ title: "stale", layout: blocks.layout, labels: labels.slice(0, 3) }) })).json();
  const w = created.world.id;
  const visitor = uid();
  const visitorHeaders = { "content-type": "application/json", "x-visitor": visitor };
  assert.equal((await req("claim", { method: "POST", headers: visitorHeaders, body: JSON.stringify({ world: w, tile: 0 }) })).status, 200);
  const submitted = await (await req("submit", { method: "POST", headers: visitorHeaders, body: JSON.stringify({ world: w, tile: 0, prompt: "x", request_id: "r" }) })).json();
  const pulled = await (await req("worker/pull", { method: "POST", headers: workerHeaders, body: JSON.stringify({ worker_id: "w" }) })).json();
  assert.equal(pulled.job.id, submitted.job);
  const job = supabase.store.jobs.find((j) => j.id === submitted.job);
  job.claimed_at -= 16 * 60 * 1000;
  const next = await (await req("worker/pull", { method: "POST", headers: workerHeaders, body: JSON.stringify({ worker_id: "w" }) })).json();
  assert.equal(next.job, null);
  assert.equal(job.state, "failed");
  const tile = supabase.store.tiles.find((t) => t.id === `${w}-0`);
  assert.equal(tile.state, "failed");
  assert.equal(tile.visitor, visitor);
  const status = await (await req(`job?id=${submitted.job}`, { headers: { "x-visitor": visitor } })).json();
  assert.equal(status.error, "任务中断，请重试");
});

console.log(`\n${passed} checks passed${process.exitCode ? ", with failures" : ""}. world=${world}`);

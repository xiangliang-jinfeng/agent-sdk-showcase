const DB_ERROR = "数据服务暂时不可用，请稍后重试";
const IMAGE_ROUTE = "/functions/v1/app/image?job=";
const STALE_RUNNING_MS = 15 * 60 * 1000;
const WORKER_ONLINE_MS = 20 * 1000;
const DEFAULT_MAX_ACTIVE_JOBS = 2;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const MAX_JSON_BYTES = 16 * 1024;
const JOB_ID = /^[a-f0-9]{24}$/;
const WORLD_ID = /^[a-f0-9]{10}$/;
const VISITOR = /^[A-Za-z0-9_-]{20,120}$/;
const REQUEST_ID = /^[A-Za-z0-9_-]{1,100}$/;
const WORKER_ID = /^[A-Za-z0-9_.-]{1,64}$/;
const LAYOUT_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const IMAGE_KINDS = ["image", "art"];
const TILE_TAKEN = "这块地已有人参与，请选择另一块空白地。";
const TILE_NOT_OWNED = "地块未被你占用或已经提交，请重新选择。";
const WORLD_ARCHIVED = "这幅画卷已归档，请参与当前画卷。";
const BAD_REQUEST = "请求格式不正确，请刷新后重试。";
const FAIL_STAGE = "创作遇到一点问题";
const FAIL_ERROR = "生成暂时未完成，请重试或联系现场工作人员。";
const PROGRESS_STAGES = ["读取白模", "设计改造", "渲染出图", "拼回画卷"];
const EXPECTED_SECONDS = { ai: 45, demo: 3 };
const RECENT_DONE_SAMPLE = 10;
const SHARE_MAX_TTL_MS = 24 * 60 * 60 * 1000;
const SHARE_MAX_URL = 2048;

class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const json = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
const tileId = (world, idx) => `${world}-${idx}`;
const objectPath = (world, job, kind = "image") => `tiles/${world}/${job}${kind === "art" ? "-art" : ""}.png`;
const sharePath = (world, job) => `tiles/${world}/${job}-share.json`;
const seconds = (ms) => Math.floor(ms / 1000);
const effectiveState = (tile, now) =>
  (tile.state === "reserved" || tile.state === "failed") && tile.lease_until != null && tile.lease_until < now ? "empty" : tile.state;
const publicWorld = (world) => ({
  id: world.id, title: world.title, layout: world.layout, total: world.total, archived: world.archived,
  mode: world.mode, lease_seconds: world.lease_seconds, created: world.created_at,
});

async function run(query) {
  const result = await query;
  if (result.error) throw new AppError(503, DB_ERROR);
  return result;
}

async function readBytes(request, max, tooLarge) {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new AppError(413, tooLarge);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function readJSON(request) {
  if (!/^application\/json\b/i.test(request.headers.get("content-type") || "")) throw new AppError(415, BAD_REQUEST);
  const bytes = await readBytes(request, MAX_JSON_BYTES, "内容过大，请缩短后重试。");
  let body;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new AppError(400, BAD_REQUEST);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new AppError(400, BAD_REQUEST);
  return body;
}

function visitorOf(request) {
  const visitor = request.headers.get("x-visitor") || "";
  if (!VISITOR.test(visitor)) throw new AppError(401, "参与标识无效，请刷新页面。");
  return visitor;
}

function timingSafeEqual(a, b) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

function requireWorker(request, env) {
  const token = typeof env("WORKER_TOKEN") === "string" ? env("WORKER_TOKEN").trim() : "";
  if (token.length < 16) throw new AppError(503, "service_not_configured");
  if (!timingSafeEqual(request.headers.get("x-yunqi-worker") || "", token)) throw new AppError(401, "unauthorized");
}

function intIn(value, min, max, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

function pngSize(bytes) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 33 || signature.some((b, i) => bytes[i] !== b)) return null;
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

async function loadWorlds(supabase) {
  const { data } = await run(supabase.from("worlds").select("*").order("created_at", { ascending: false }).limit(50));
  return data ?? [];
}

function pickWorld(worlds, requested) {
  if (requested) {
    const world = WORLD_ID.test(requested) ? worlds.find((w) => w.id === requested) : null;
    if (!world) throw new AppError(404, "画卷不存在。");
    return world;
  }
  const current = worlds.find((w) => !w.archived);
  if (!current) throw new AppError(409, "画卷尚未开启，请稍候。");
  return current;
}

async function loadWorld(supabase, id) {
  if (typeof id !== "string" || !WORLD_ID.test(id)) throw new AppError(404, "画卷不存在。");
  const { data } = await run(supabase.from("worlds").select("*").eq("id", id).maybeSingle());
  if (!data) throw new AppError(404, "画卷不存在。");
  return data;
}

async function loadTiles(supabase, world) {
  const { data } = await run(supabase.from("tiles").select("*").eq("world", world.id).order("idx", { ascending: true }).range(0, world.total - 1));
  return data ?? [];
}

function tileIndex(world, value) {
  const idx = Number(value);
  if (!Number.isInteger(idx) || idx < 0 || idx >= world.total) throw new AppError(400, "地块编号无效。");
  return idx;
}

async function loadTile(supabase, world, idx) {
  const { data } = await run(supabase.from("tiles").select("*").eq("id", tileId(world.id, idx)).maybeSingle());
  if (!data) throw new AppError(404, "地块不存在。");
  return data;
}

async function failTile(supabase, job, now) {
  const world = await loadWorld(supabase, job.world);
  await run(
    supabase.from("tiles").update({ state: "failed", lease_until: now + world.lease_seconds * 1000, updated_at: now })
      .eq("id", tileId(job.world, job.tile)).eq("job", job.id),
  );
}

async function recoverStale(supabase, now) {
  const { data } = await run(
    supabase.from("jobs").select("id,world,tile,claimed_at").eq("state", "running").lt("claimed_at", now - STALE_RUNNING_MS).limit(20),
  );
  for (const stale of data ?? []) {
    const { data: failed } = await run(
      supabase.from("jobs").update({ state: "failed", stage: FAIL_STAGE, error: "任务中断，请重试", updated_at: now })
        .eq("id", stale.id).eq("state", "running").eq("claimed_at", stale.claimed_at).select("id,world,tile").maybeSingle(),
    );
    if (failed) await failTile(supabase, failed, now);
  }
}

async function state({ request, url, supabase }) {
  const visitor = visitorOf(request);
  const now = Date.now();
  const worlds = await loadWorlds(supabase);
  const world = pickWorld(worlds, url.searchParams.get("world"));
  const current = worlds.find((w) => !w.archived);
  const rows = await loadTiles(supabase, world);
  const byIdx = new Map(rows.map((t) => [t.idx, t]));
  const tiles = [];
  const participants = new Set();
  let done = 0;
  let active = 0;
  for (let idx = 0; idx < world.total; idx++) {
    const t = byIdx.get(idx);
    const st = t ? effectiveState(t, now) : "empty";
    const out = { idx, label: t?.label ?? String(idx), state: st, mine: false, updated: t?.updated_at ?? world.created_at };
    if (t && st !== "empty" && t.visitor === visitor) {
      out.mine = true;
      if (t.job) out.job = t.job;
    }
    if (st === "queued" || st === "running") active++;
    if (st === "done") {
      done++;
      if (t.visitor) participants.add(t.visitor);
      out.image = t.image;
      out.art = t.art;
      out.prompt = t.prompt;
      out.nickname = t.nickname;
      out.kind = t.kind;
    }
    tiles.push(out);
  }
  return json({
    world: publicWorld(world),
    tiles, done, total: world.total, participants: participants.size, active,
    archives: worlds.map((w) => ({ id: w.id, title: w.title, created: w.created_at, archived: w.archived })),
    mode: world.mode,
    worker_online: !!current && current.worker_seen_at != null && now - current.worker_seen_at < WORKER_ONLINE_MS,
    lease_seconds: world.lease_seconds,
    server_time: seconds(now),
  });
}

async function claim({ request, supabase }) {
  const visitor = visitorOf(request);
  const body = await readJSON(request);
  const world = await loadWorld(supabase, body.world);
  if (world.archived) throw new AppError(409, WORLD_ARCHIVED);
  const idx = tileIndex(world, body.tile);
  const tile = await loadTile(supabase, world, idx);
  const now = Date.now();
  const effective = effectiveState(tile, now);
  const mine = tile.visitor === visitor;
  if (effective === "empty" || (mine && tile.state === "reserved")) {
    const leaseUntil = now + world.lease_seconds * 1000;
    let query = supabase.from("tiles")
      .update({ state: "reserved", visitor, lease_until: leaseUntil, job: null, prompt: null, nickname: null, kind: null, image: null, art: null, updated_at: now })
      .eq("id", tile.id);
    if (effective !== "empty") query = query.eq("visitor", visitor).eq("state", "reserved");
    else if (tile.state === "empty") query = query.eq("state", "empty");
    else query = query.eq("state", tile.state).lt("lease_until", now);
    const { data } = await run(query.select("id").maybeSingle());
    if (!data) throw new AppError(409, TILE_TAKEN);
    return json({ ok: true, lease_until: seconds(leaseUntil) });
  }
  if (mine) return json({ ok: true, job: tile.job, state: tile.state });
  throw new AppError(409, TILE_TAKEN);
}

async function release({ request, supabase }) {
  const visitor = visitorOf(request);
  const body = await readJSON(request);
  const world = await loadWorld(supabase, body.world);
  const idx = tileIndex(world, body.tile);
  await run(
    supabase.from("tiles").update({ state: "empty", visitor: null, lease_until: null, updated_at: Date.now() })
      .eq("id", tileId(world.id, idx)).eq("visitor", visitor).eq("state", "reserved"),
  );
  return json({ ok: true });
}

async function submit({ request, supabase, env }) {
  const visitor = visitorOf(request);
  const maxActiveJobs = intIn(env("MAX_ACTIVE_JOBS"), 1, 16, DEFAULT_MAX_ACTIVE_JOBS) ?? DEFAULT_MAX_ACTIVE_JOBS;
  const body = await readJSON(request);
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (prompt.length < 1 || prompt.length > 1000) throw new AppError(400, "请写下 1–1000 字的创意。");
  const requestId = typeof body.request_id === "string" ? body.request_id : "";
  if (!REQUEST_ID.test(requestId)) throw new AppError(400, "缺少请求编号，请刷新后重试。");
  const nickname = (typeof body.nickname === "string" ? body.nickname.trim().slice(0, 24) : "") || "一位造梦者";
  const requestKey = `${visitor}:${requestId}`;
  const existing = await run(supabase.from("jobs").select("id,state").eq("request_key", requestKey).maybeSingle());
  if (existing.data) return json({ ok: true, job: existing.data.id, state: existing.data.state });
  const world = await loadWorld(supabase, body.world);
  if (world.archived) throw new AppError(409, WORLD_ARCHIVED);
  const idx = tileIndex(world, body.tile);
  const tile = await loadTile(supabase, world, idx);
  if (tile.visitor !== visitor || !["reserved", "failed"].includes(tile.state)) throw new AppError(409, TILE_NOT_OWNED);
  const activeJobs = await run(
    supabase.from("jobs").select("id", { count: "exact" }).eq("visitor", visitor).in("state", ["queued", "running"]).limit(1),
  );
  if (!Number.isSafeInteger(activeJobs.count) || activeJobs.count < 0) throw new AppError(503, DB_ERROR);
  if (activeJobs.count >= maxActiveJobs) throw new AppError(429, `同时创作的作品已达上限（${maxActiveJobs} 个），等一块完成后再来吧。`);
  const now = Date.now();
  const id = hex(12);
  const inserted = await supabase.from("jobs").insert({
    id, world: world.id, tile: idx, visitor, request_key: requestKey, prompt, nickname,
    state: "queued", stage: "等待创作", error: null, mode: world.mode, image: null, art: null,
    claimed_by: null, claimed_at: null, created_at: now, updated_at: now,
  }).select("id").single();
  if (inserted.error) {
    if (inserted.error.code !== "23505") throw new AppError(503, DB_ERROR);
    const winner = await run(supabase.from("jobs").select("id,state").eq("request_key", requestKey).maybeSingle());
    if (!winner.data) throw new AppError(503, DB_ERROR);
    return json({ ok: true, job: winner.data.id, state: winner.data.state });
  }
  const { data: taken } = await run(
    supabase.from("tiles").update({ state: "queued", job: id, prompt, nickname, kind: world.mode, image: null, art: null, lease_until: null, updated_at: now })
      .eq("id", tile.id).eq("visitor", visitor).in("state", ["reserved", "failed"]).select("id").maybeSingle(),
  );
  if (!taken) {
    await run(
      supabase.from("jobs").update({ state: "failed", stage: FAIL_STAGE, error: TILE_NOT_OWNED, updated_at: Date.now() })
        .eq("id", id).eq("state", "queued"),
    );
    throw new AppError(409, TILE_NOT_OWNED);
  }
  return json({ ok: true, job: id, state: "queued" });
}

async function expectedSeconds(supabase, job) {
  const fallback = EXPECTED_SECONDS[job.mode] ?? EXPECTED_SECONDS.ai;
  const { data } = await run(
    supabase.from("jobs").select("claimed_at,updated_at").eq("world", job.world).eq("mode", job.mode).eq("state", "done")
      .order("updated_at", { ascending: false }).limit(RECENT_DONE_SAMPLE),
  );
  const durations = (data ?? [])
    .map((j) => (j.claimed_at == null ? NaN : (j.updated_at - j.claimed_at) / 1000))
    .filter((s) => s > 0 && s <= 900)
    .sort((a, b) => a - b);
  if (!durations.length) return fallback;
  const mid = Math.floor(durations.length / 2);
  const median = durations.length % 2 ? durations[mid] : (durations[mid - 1] + durations[mid]) / 2;
  return Math.max(1, Math.round(median));
}

async function jobStatus({ request, url, supabase }) {
  const visitor = visitorOf(request);
  const id = url.searchParams.get("id") || "";
  if (!JOB_ID.test(id)) throw new AppError(404, "任务不存在");
  const { data: job } = await run(supabase.from("jobs").select("*").eq("id", id).eq("visitor", visitor).maybeSingle());
  if (!job) throw new AppError(404, "任务不存在");
  let queuePosition = 0;
  if (job.state === "queued") {
    // Running jobs count too: with one lane, "next in queue" can still mean a full render away.
    const ahead = await run(
      supabase.from("jobs").select("id", { count: "exact" }).in("state", ["queued", "running"]).lte("created_at", job.created_at).limit(1),
    );
    queuePosition = Number.isSafeInteger(ahead.count) && ahead.count > 0 ? ahead.count : 0;
  }
  const active = job.state === "queued" || job.state === "running";
  return json({
    id: job.id, world: job.world, tile: job.tile, prompt: job.prompt, nickname: job.nickname, state: job.state,
    stage: job.stage, error: job.error, mode: job.mode, image: job.image, art: job.art, queue_position: queuePosition,
    created_at: job.created_at, claimed_at: job.claimed_at, now: Date.now(),
    expected_seconds: active ? await expectedSeconds(supabase, job) : null,
  });
}

async function myJobs({ request, supabase }) {
  const visitor = visitorOf(request);
  const { data } = await run(
    supabase.from("jobs").select("id,world,tile,prompt,nickname,state,mode,image,art").eq("visitor", visitor)
      .order("created_at", { ascending: false }).limit(50),
  );
  return json({ jobs: data ?? [] });
}

async function image({ url, supabase, storage }) {
  const id = url.searchParams.get("job") || "";
  const kind = url.searchParams.get("kind") || "image";
  if (!JOB_ID.test(id) || !IMAGE_KINDS.includes(kind)) throw new AppError(404, "not_found");
  const { data: job } = await run(supabase.from("jobs").select("id,world,state").eq("id", id).maybeSingle());
  if (!job || job.state !== "done") throw new AppError(404, "not_found");
  let file;
  try {
    file = await storage.download(objectPath(job.world, job.id, kind));
  } catch {
    throw new AppError(404, "not_found");
  }
  return new Response(file.body, {
    status: 200,
    headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" },
  });
}

function shareLink(body, now) {
  let url = null;
  try {
    if (typeof body.url === "string" && body.url.length <= SHARE_MAX_URL) url = new URL(body.url);
  } catch {}
  if (!url || url.protocol !== "https:" || !url.hostname.endsWith(".aliyuncs.com") || url.username || url.password || url.port) {
    throw new AppError(400, "invalid_share_url");
  }
  const expires = body.expires_at;
  if (!Number.isSafeInteger(expires) || expires <= now || expires > now + SHARE_MAX_TTL_MS) throw new AppError(400, "invalid_share_expiry");
  return { url: url.href, expires_at: expires };
}

async function readShare(storage, world, job) {
  try {
    const file = await storage.download(sharePath(world, job));
    const share = JSON.parse(new TextDecoder().decode(await readBytes(file, MAX_JSON_BYTES, "not_found")));
    return typeof share.url === "string" && Number.isSafeInteger(share.expires_at) ? share : null;
  } catch {
    return null;
  }
}

async function share({ request, url, supabase, storage }) {
  visitorOf(request);
  const world = await loadWorld(supabase, url.searchParams.get("world"));
  const tile = await loadTile(supabase, world, tileIndex(world, url.searchParams.get("tile")));
  const now = Date.now();
  if (tile.state !== "done" || !tile.job) return json({ available: false, server_time: seconds(now) });
  const link = await readShare(storage, world.id, tile.job);
  if (!link) return json({ available: false, server_time: seconds(now) });
  if (link.expires_at <= now) return json({ available: false, expired: true, server_time: seconds(now) });
  return json({ available: true, url: link.url, expires_at: seconds(link.expires_at), server_time: seconds(now) });
}

async function workerShare({ request, supabase, storage, env }) {
  requireWorker(request, env);
  const body = await readJSON(request);
  const id = typeof body.job === "string" ? body.job : "";
  if (!JOB_ID.test(id)) throw new AppError(404, "job_not_found");
  const now = Date.now();
  const link = shareLink(body, now);
  const { data: job } = await run(supabase.from("jobs").select("id,world,state").eq("id", id).maybeSingle());
  if (!job) throw new AppError(404, "job_not_found");
  if (job.state !== "running") throw new AppError(409, "job_not_running");
  const path = sharePath(job.world, job.id);
  try {
    await storage.upload(path, new TextEncoder().encode(JSON.stringify(link)), { contentType: "application/json", upsert: false });
  } catch {
    // A retry after an unknown outcome keeps the first recorded link; it is never overwritten or extended.
    if (!(await readShare(storage, job.world, job.id))) throw new AppError(503, "storage_unavailable");
  }
  return json({ ok: true });
}

async function workerPull({ request, supabase, env }) {
  requireWorker(request, env);
  const body = await readJSON(request);
  const workerId = typeof body.worker_id === "string" && WORKER_ID.test(body.worker_id) ? body.worker_id : "worker";
  const now = Date.now();
  await run(supabase.from("worlds").update({ worker_seen_at: now }).eq("archived", false));
  await recoverStale(supabase, now);
  const { data: candidates } = await run(
    supabase.from("jobs").select("id").eq("state", "queued").order("created_at", { ascending: true }).limit(1),
  );
  const candidate = candidates?.[0];
  if (!candidate) return json({ job: null, server_time: seconds(now) });
  const { data: job } = await run(
    supabase.from("jobs").update({ state: "running", stage: "正在创作", claimed_by: workerId, claimed_at: now, updated_at: now })
      .eq("id", candidate.id).eq("state", "queued").select("*").maybeSingle(),
  );
  if (!job) return json({ job: null, retry: true, server_time: seconds(now) });
  const { data: tile } = await run(
    supabase.from("tiles").update({ state: "running", updated_at: now }).eq("id", tileId(job.world, job.tile)).eq("job", job.id).select("label").maybeSingle(),
  );
  const world = await loadWorld(supabase, job.world);
  return json({
    job: {
      id: job.id, world: job.world, tile: job.tile, prompt: job.prompt, nickname: job.nickname, mode: job.mode,
      label: tile?.label ?? String(job.tile), layout: world.layout, total: world.total, world_title: world.title,
    },
    server_time: seconds(now),
  });
}

async function workerComplete({ request, url, supabase, storage, env }) {
  requireWorker(request, env);
  const id = url.searchParams.get("job") || "";
  const kind = url.searchParams.get("kind") || "image";
  if (!JOB_ID.test(id)) throw new AppError(404, "job_not_found");
  if (!IMAGE_KINDS.includes(kind)) throw new AppError(400, "invalid_kind");
  if (!/^image\/png\b/i.test(request.headers.get("content-type") || "")) throw new AppError(415, "png_required");
  const { data: job } = await run(supabase.from("jobs").select("id,world,tile,state,image,art").eq("id", id).maybeSingle());
  if (!job) throw new AppError(404, "job_not_found");
  if (job.state === "done") return json({ ok: true, image: job.image, art: job.art });
  if (job.state !== "running") throw new AppError(409, "job_not_running");
  const bytes = await readBytes(request, MAX_IMAGE_BYTES, "image_too_large");
  const size = pngSize(bytes);
  if (!size || size.width < 64 || size.height < 64 || size.width > 8192 || size.height > 8192) throw new AppError(400, "invalid_png");
  const path = objectPath(job.world, job.id, kind);
  try {
    await storage.upload(path, bytes, { contentType: "image/png", upsert: false });
  } catch {
    let exists = false;
    try {
      const probe = await storage.download(path);
      await probe.body?.cancel();
      exists = true;
    } catch {}
    if (!exists) throw new AppError(503, "storage_unavailable");
  }
  const now = Date.now();
  const fileUrl = IMAGE_ROUTE + job.id + (kind === "art" ? "&kind=art" : "");
  if (kind === "art") {
    // The square render lands first; the job stays running until the board cut-out arrives.
    const { data: updated } = await run(
      supabase.from("jobs").update({ art: fileUrl, updated_at: now }).eq("id", job.id).eq("state", "running").select("id").maybeSingle(),
    );
    if (!updated) throw new AppError(409, "job_not_running");
    return json({ ok: true, art: fileUrl });
  }
  const { data: done } = await run(
    supabase.from("jobs").update({ state: "done", stage: "作品已上墙", image: fileUrl, error: null, updated_at: now })
      .eq("id", job.id).eq("state", "running").select("id,art").maybeSingle(),
  );
  if (!done) {
    const { data: current } = await run(supabase.from("jobs").select("state,image,art").eq("id", job.id).maybeSingle());
    if (current?.state === "done") return json({ ok: true, image: current.image, art: current.art });
    throw new AppError(409, "job_not_running");
  }
  await run(
    supabase.from("tiles").update({ state: "done", image: fileUrl, art: done.art, lease_until: null, updated_at: now })
      .eq("id", tileId(job.world, job.tile)).eq("job", job.id),
  );
  return json({ ok: true, image: fileUrl, art: done.art });
}

async function workerProgress({ request, supabase, env }) {
  requireWorker(request, env);
  const body = await readJSON(request);
  const id = typeof body.job === "string" ? body.job : "";
  if (!JOB_ID.test(id)) throw new AppError(404, "job_not_found");
  if (!PROGRESS_STAGES.includes(body.stage)) throw new AppError(400, "invalid_stage");
  let query = supabase.from("jobs").update({ stage: body.stage, updated_at: Date.now() }).eq("id", id).eq("state", "running");
  if (typeof body.worker_id === "string" && WORKER_ID.test(body.worker_id)) query = query.eq("claimed_by", body.worker_id);
  const { data } = await run(query.select("id").maybeSingle());
  return json({ ok: true, applied: !!data });
}

async function workerFail({ request, supabase, env }) {
  requireWorker(request, env);
  const body = await readJSON(request);
  const id = typeof body.job === "string" ? body.job : "";
  if (!JOB_ID.test(id)) throw new AppError(404, "job_not_found");
  const { data: job } = await run(supabase.from("jobs").select("id,state").eq("id", id).maybeSingle());
  if (!job) throw new AppError(404, "job_not_found");
  if (job.state === "failed") return json({ ok: true });
  if (job.state !== "running") throw new AppError(409, "job_not_running");
  const now = Date.now();
  const { data: failed } = await run(
    supabase.from("jobs").update({ state: "failed", stage: FAIL_STAGE, error: FAIL_ERROR, updated_at: now })
      .eq("id", id).eq("state", "running").select("id,world,tile").maybeSingle(),
  );
  if (failed) await failTile(supabase, failed, now);
  return json({ ok: true });
}

async function workerWorld({ request, supabase, env }) {
  requireWorker(request, env);
  const body = await readJSON(request);
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (title.length < 1 || title.length > 40) throw new AppError(400, "invalid_title");
  const layout = typeof body.layout === "string" ? body.layout : "";
  if (!LAYOUT_ID.test(layout)) throw new AppError(400, "invalid_layout");
  const labels = Array.isArray(body.labels) ? body.labels : [];
  if (labels.length < 1 || labels.length > 500 || labels.some((l) => typeof l !== "string" || l.length < 1 || l.length > 8)) throw new AppError(400, "invalid_labels");
  const lease = intIn(body.lease_seconds, 60, 1800, 300);
  if (lease === null) throw new AppError(400, "invalid_lease");
  const mode = body.mode === undefined ? "ai" : body.mode;
  if (mode !== "ai" && mode !== "demo") throw new AppError(400, "invalid_mode");
  const now = Date.now();
  const id = hex(5);
  const tiles = labels.map((label, idx) => ({ id: tileId(id, idx), world: id, idx, label, state: "empty", updated_at: now }));
  await run(supabase.from("tiles").insert(tiles));
  const { data: world } = await run(
    supabase.from("worlds").insert({
      id, title, layout, total: labels.length, mode, lease_seconds: lease,
      // Legacy grid columns stay NOT NULL in the cloud schema (restricted DDL cannot drop them).
      grid_cols: 0, grid_rows: 0, tile_size: 0,
      archived: false, created_at: now, worker_seen_at: now,
    }).select("*").single(),
  );
  await run(supabase.from("worlds").update({ archived: true }).eq("archived", false).neq("id", id));
  return json({ ok: true, world: publicWorld(world) });
}

const ROUTES = {
  state: { method: "GET", run: state },
  claim: { method: "POST", run: claim },
  release: { method: "POST", run: release },
  submit: { method: "POST", run: submit },
  job: { method: "GET", run: jobStatus },
  "my-jobs": { method: "GET", run: myJobs },
  image: { method: "GET", run: image },
  share: { method: "GET", run: share },
  "worker/pull": { method: "POST", run: workerPull },
  "worker/complete": { method: "POST", run: workerComplete },
  "worker/share": { method: "POST", run: workerShare },
  "worker/progress": { method: "POST", run: workerProgress },
  "worker/fail": { method: "POST", run: workerFail },
  "worker/world": { method: "POST", run: workerWorld },
};

export async function handleApp({ request, supabase, storage, env }) {
  const url = new URL(request.url);
  const segments = url.pathname.split("/").filter(Boolean);
  let route = segments.at(-1) ?? "";
  if (segments.at(-2) === "worker") route = `worker/${route}`;
  try {
    if (!Object.hasOwn(ROUTES, route)) throw new AppError(404, "not_found");
    const entry = ROUTES[route];
    if (request.method !== entry.method) return json({ error: "method_not_allowed" }, 405, { allow: entry.method });
    return await entry.run({ request, url, supabase, storage, env });
  } catch (error) {
    if (error instanceof AppError) return json({ error: error.message }, error.status);
    return json({ error: DB_ERROR }, 503);
  }
}

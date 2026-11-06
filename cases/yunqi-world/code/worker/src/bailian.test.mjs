import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { loadBailianConfig, buildEditRequest, editImage } from "./bailian.mjs";

const config = {
  apiKey: "fake-unit-test-key",
  endpoint: "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation",
  model: "qwen-image-2.0-pro",
};
const instruction = "原有屋顶改为青灰瓦，墙面浅米色，空地放两棵小树。";
const makePng = (width = 1024, height = 1024) => sharp({ create: { width, height, channels: 3, background: "#eeeeee" } }).png().toBuffer();
const imageResponse = (url = "https://unit-test.oss-cn-beijing.aliyuncs.com/render.png?signature=fake") => Response.json({
  output: { choices: [{ message: { content: [{ image: url }] } }] },
  request_id: "unit-test-request",
  usage: { image_count: 1 },
});

test("private configuration loads without modifying process environment", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yunqi-bailian-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "bailian.env");
  fs.writeFileSync(file, "DASHSCOPE_API_KEY=fake-local-key\nDASHSCOPE_IMAGE_MODEL=qwen-image-edit-plus\n", { mode: 0o600 });
  const before = process.env.DASHSCOPE_API_KEY;
  const loaded = loadBailianConfig({}, file);
  assert.equal(loaded.apiKey, "fake-local-key");
  assert.equal(loaded.model, "qwen-image-edit-plus");
  assert.equal(process.env.DASHSCOPE_API_KEY, before);
  assert.equal(loadBailianConfig({ DASHSCOPE_API_KEY: "fake-env-key" }, file).apiKey, "fake-env-key");
  fs.chmodSync(file, 0o644);
  assert.throws(() => loadBailianConfig({}, file), /权限 600/);
});

test("missing credentials and nonofficial API origins fail locally", () => {
  const missing = path.join(os.tmpdir(), `yunqi-no-config-${crypto.randomUUID()}`);
  assert.throws(() => loadBailianConfig({}, missing), /尚未配置/);
  for (const host of ["http://dashscope.aliyuncs.com", "https://example.com", "https://dashscope.aliyuncs.com@evil.test", "https://dashscope.aliyuncs.com/path"]) {
    assert.throws(() => loadBailianConfig({ DASHSCOPE_API_KEY: "fake-key", DASHSCOPE_API_HOST: host }, missing), /官方 HTTPS/);
  }
});

test("edit request includes actual image bytes and fixed composition constraints", async () => {
  const source = await makePng();
  const request = buildEditRequest(config.model, source, instruction);
  assert.equal(request.input.messages[0].content[0].image, `data:image/png;base64,${source.toString("base64")}`);
  assert.match(request.input.messages[0].content[1].text, /保持原图相机角度/);
  assert.equal(request.parameters.n, 1);
  assert.equal(request.parameters.prompt_extend, false);
  assert.equal(request.parameters.size, "1024*1024");
  assert.throws(() => buildEditRequest(config.model, source, " "), /1–1200/);
  assert.throws(() => buildEditRequest(config.model, source, "a".repeat(1201)), /1–1200/);
});

test("isolated edits keep a plain backdrop instead of asking for a surrounding city", async () => {
  const source = await makePng();
  let body;
  await editImage({ config, source, instruction, isolated: true, fetchImpl: async (url, options) => {
    if (String(url) === config.endpoint) {
      body = JSON.parse(options.body);
      return imageResponse();
    }
    return new Response(source);
  } });
  const text = body.input.messages[0].content[1].text;
  assert.match(text, /纯灰色背景/);
  assert.ok(!text.includes("外围淡化的邻居建筑"));
  assert.match(body.parameters.negative_prompt, /周边建筑/);
});

test("successful edit sends credentials only to the API, never the image host", async () => {
  const source = await makePng();
  const calls = [];
  const result = await editImage({ config, source, instruction, fetchImpl: async (url, options) => {
    calls.push({ url: String(url), options });
    return calls.length === 1 ? imageResponse() : new Response(source, { headers: { "Content-Type": "image/png" } });
  } });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.headers.Authorization, `Bearer ${config.apiKey}`);
  assert.equal(calls[1].options.headers, undefined);
  assert.equal(calls[0].options.redirect, "error");
  assert.equal(calls[1].options.redirect, "error");
  assert.equal(result.metadata.image_count, 1);
  assert.equal(result.metadata.request_id, "unit-test-request");
  assert.deepEqual(result.png, source);
  assert.ok(!JSON.stringify(result.metadata).includes(config.apiKey));
  assert.ok(!JSON.stringify(result.metadata).includes("signature"));
});

test("provider errors never expose raw credentials or automatically retry", async () => {
  let calls = 0;
  await assert.rejects(editImage({ config, source: await makePng(), instruction, fetchImpl: async () => {
    calls++;
    return Response.json({ code: "InvalidApiKey", message: config.apiKey }, { status: 401 });
  } }), (error) => {
    assert.match(error.message, /HTTP 401 \(InvalidApiKey\)/);
    assert.ok(!error.message.includes(config.apiKey));
    return true;
  });
  assert.equal(calls, 1);
});

test("HTTP 429 is retried after the advertised delay and reported in metadata", async () => {
  const source = await makePng();
  const calls = [];
  const throttles = [];
  const result = await editImage({ config, source, instruction, onThrottle: (info) => throttles.push(info), fetchImpl: async (url, options) => {
    calls.push({ url: String(url), options });
    if (calls.length === 1) return Response.json({ code: "Throttling.RateQuota" }, { status: 429, headers: { "Retry-After": "0.05" } });
    return calls.length === 2 ? imageResponse() : new Response(source, { headers: { "Content-Type": "image/png" } });
  } });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].url, config.endpoint);
  assert.equal(calls[1].url, config.endpoint);
  assert.equal(calls[1].options.headers.Authorization, `Bearer ${config.apiKey}`);
  assert.equal(calls[1].options.body, calls[0].options.body);
  assert.deepEqual(throttles, [{ retry: 1, waitMs: 50 }]);
  assert.equal(result.metadata.throttle_retries, 1);
  assert.deepEqual(result.png, source);
});

test("persistent throttling gives up after a bounded number of retries", async () => {
  let calls = 0;
  await assert.rejects(editImage({ config, source: await makePng(), instruction, fetchImpl: async () => {
    calls++;
    return Response.json({ code: "Throttling.RateQuota" }, { status: 429, headers: { "Retry-After": "0.01" } });
  } }), /HTTP 429 \(Throttling\.RateQuota\)/);
  assert.equal(calls, 3);
});

test("aborting during the throttle backoff stops without another request", async () => {
  let calls = 0;
  const controller = new AbortController();
  const reason = new Error("job cancelled");
  setTimeout(() => controller.abort(reason), 20);
  await assert.rejects(editImage({ config, source: await makePng(), instruction, signal: controller.signal, fetchImpl: async () => {
    calls++;
    return Response.json({ code: "Throttling" }, { status: 429, headers: { "Retry-After": "5" } });
  } }), (error) => error === reason);
  assert.equal(calls, 1);
});

test("nonofficial image download URL is rejected before any download", async () => {
  let calls = 0;
  await assert.rejects(editImage({ config, source: await makePng(), instruction, fetchImpl: async () => {
    calls++;
    return imageResponse("https://127.0.0.1/private");
  } }), /非预期/);
  assert.equal(calls, 1);
});

test("invalid JSON errors omit the raw response", async () => {
  await assert.rejects(editImage({ config, source: await makePng(), instruction, fetchImpl: async () => new Response(config.apiKey, { status: 502 }) }), (error) => {
    assert.match(error.message, /HTTP 502/);
    assert.ok(!error.message.includes(config.apiKey));
    return true;
  });
});

test("wrong output dimensions are rejected instead of stretched", async () => {
  let calls = 0;
  await assert.rejects(editImage({ config, source: await makePng(), instruction, fetchImpl: async () => ++calls === 1 ? imageResponse() : new Response(await makePng(1024, 768)) }), /输出尺寸或格式/);
});

test("non-PNG, truncated and malformed PNG envelopes are rejected", async () => {
  const source = await makePng();
  const badSignature = Buffer.from(source);
  badSignature[0] = 0;
  const badHeaderLength = Buffer.from(source);
  badHeaderLength.writeUInt32BE(12, 8);
  const badHeaderType = Buffer.from(source);
  badHeaderType.write("IDAT", 12, "ascii");
  for (const png of [Buffer.alloc(0), Buffer.from("not an image"), source.subarray(0, 24), source.subarray(0, -12), badSignature, badHeaderLength, badHeaderType]) {
    let calls = 0;
    await assert.rejects(editImage({ config, source, instruction, fetchImpl: async () => ++calls === 1 ? imageResponse() : new Response(png) }), /输出尺寸或格式/);
    assert.equal(calls, 2);
  }
});

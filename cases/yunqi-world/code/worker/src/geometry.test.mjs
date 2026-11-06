import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { loadLayout, blockGeometry, cropContext, composeCutout, demoCutout } from "./cli.mjs";
import * as geometryModule from "./cli.mjs";

const WIDTH = 240;
const HEIGHT = 192;
const edges = [
  ["left", 2, 80],
  ["right", 198, 80],
  ["top", 100, 2],
  ["bottom", 100, 158],
  ["top-left", 2, 2],
  ["top-right", 198, 2],
  ["bottom-left", 2, 158],
  ["bottom-right", 198, 158],
];
let directory, layout;

before(async () => {
  directory = fs.mkdtempSync("/tmp/yunqi-geometry-");
  const image = path.join(directory, "master.png");
  const data = Buffer.alloc(WIDTH * HEIGHT * 3);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const i = (y * WIDTH + x) * 3;
      data[i] = x;
      data[i + 1] = y;
      data[i + 2] = 220;
    }
  }
  await sharp(data, { raw: { width: WIDTH, height: HEIGHT, channels: 3 } }).png().toFile(image);
  layout = { master: { path: image, width: WIDTH, height: HEIGHT } };
});

after(() => {
  if (directory) fs.rmSync(directory, { recursive: true, force: true });
});

function geometry(left, top, width = 40, height = 32) {
  const cx = left + width / 2, cy = top + height / 2;
  const normalize = (poly) => poly.map(([x, y]) => [x / WIDTH, y / HEIGHT]);
  return blockGeometry(layout, {
    box: [left / WIDTH, top / HEIGHT, width / WIDTH, height / HEIGHT],
    core: normalize([[cx, top], [left + width, cy], [cx, top + height], [left, cy]]),
    poly: normalize([[cx, top - 6], [left + width + 6, cy], [cx, top + height + 6], [left - 6, cy]]),
  });
}

const decode = (image) => sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const pixel = ({ data, info }, x, y) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x + 1) * 4)];
const isRed = ([r, g, b]) => r > 170 && g < 100 && b < 100;

function closePixel(actual, expected, tolerance = 0) {
  for (let i = 0; i < expected.length; i++) {
    assert.ok(Math.abs(actual[i] - expected[i]) <= tolerance, `${actual} != ${expected} (tolerance ${tolerance})`);
  }
}

function frameFits(geo, crop) {
  for (const value of Object.values(crop)) assert.ok(Number.isInteger(value));
  assert.ok(crop.side > 0);
  assert.ok(geo.frame.left >= crop.left);
  assert.ok(geo.frame.top >= crop.top);
  assert.ok(geo.frame.left + geo.frame.width <= crop.left + crop.side);
  assert.ok(geo.frame.top + geo.frame.height <= crop.top + crop.side);
}

test("square context preserves crop offsets and pads every image edge and corner", async (t) => {
  for (const [name, left, top] of edges) {
    await t.test(name, async () => {
      const geo = geometry(left, top);
      const context = await cropContext(layout, geo, 88);
      assert.deepEqual(context.crop, { left: left - 24, top: top - 28, side: 88 });
      frameFits(geo, context.crop);
      const source = await decode(context.source);
      assert.equal(source.info.width, 88);
      assert.equal(source.info.height, 88);
      let padded = 0;
      for (let y = 0; y < 88; y++) {
        for (let x = 0; x < 88; x++) {
          const gx = context.crop.left + x, gy = context.crop.top + y;
          if (gx >= 0 && gx < WIDTH && gy >= 0 && gy < HEIGHT) continue;
          closePixel(pixel(source, x, y), [241.8, 241.8, 239.6, 255], 1);
          padded++;
        }
      }
      assert.ok(padded > 0);
      closePixel(pixel(source, 44, 44), [left + 20, top + 16, 220, 255]);
    });
  }
});

test("crop metadata retains integer rounding for odd block dimensions", async () => {
  const geo = geometry(80, 70, 41, 31);
  const context = await cropContext(layout, geo, 1024);
  assert.deepEqual(context.crop, { left: 56, top: 41, side: 90 });
  frameFits(geo, context.crop);
});

test("source is clean and veiled outside the core; only reference contains the red outline", async () => {
  const geo = geometry(94, 72);
  const context = await cropContext(layout, geo, 1024);
  for (const image of [context.source, context.reference]) {
    const meta = await sharp(image).metadata();
    assert.equal(meta.format, "png");
    assert.equal(meta.width, 1024);
    assert.equal(meta.height, 1024);
  }
  const source = await decode(context.source);
  const reference = await decode(context.reference);
  let sourceRed = 0, referenceRed = 0;
  for (let i = 0; i < source.data.length; i += 4) {
    if (isRed(source.data.subarray(i, i + 4))) sourceRed++;
    if (isRed(reference.data.subarray(i, i + 4))) referenceRed++;
  }
  assert.equal(sourceRed, 0);
  assert.ok(referenceRed > 100);
  assert.deepEqual(pixel(source, 512, 512), pixel(reference, 512, 512));
  assert.deepEqual(pixel(source, 32, 32), pixel(reference, 32, 32));
  const native = await cropContext(layout, geo, 88);
  const clean = await decode(native.source);
  closePixel(pixel(clean, 44, 44), [114, 88, 220, 255]);
  closePixel(pixel(clean, 0, 0), [70 * 0.55 + 255 * 0.45, 44 * 0.55 + 255 * 0.45, 220 * 0.55 + 255 * 0.45, 255], 1);
});

test("identity edits retain original coordinates, frame dimensions, and feathered transparency", async (t) => {
  for (const [name, left, top] of [["interior", 94, 72], ...edges]) {
    for (const size of [88, 1024]) {
      await t.test(`${name}, ${size}px`, async () => {
        const geo = geometry(left, top);
        const context = await cropContext(layout, geo, size);
        const result = await composeCutout(context.source, geo, context.crop);
        assert.deepEqual(Object.keys(result), ["png"]);
        const restored = await decode(result.png);
        const { frame } = geo;
        assert.equal(restored.info.width, frame.width);
        assert.equal(restored.info.height, frame.height);
        assert.equal(restored.info.channels, 4);
        assert.equal(pixel(restored, 0, 0)[3], 0);
        assert.equal(pixel(restored, frame.width - 1, frame.height - 1)[3], 0);
        assert.ok(restored.data.some((alpha, i) => i % 4 === 3 && alpha > 0 && alpha < 255));
        let checked = 0;
        for (let y = top; y < top + 32; y++) {
          for (let x = left; x < left + 40; x++) {
            if (Math.abs(x + 0.5 - left - 20) / 20 + Math.abs(y + 0.5 - top - 16) / 16 >= 0.65) continue;
            const actual = pixel(restored, x - frame.left, y - frame.top);
            closePixel(actual, [x, y, 220], size === 88 ? 0 : 2);
            assert.equal(actual[3], 255);
            checked++;
          }
        }
        assert.ok(checked > 100);
        if (name === "interior" && size === 88) {
          const demo = await decode(await demoCutout(layout, geo));
          for (let i = 3; i < restored.data.length; i += 4) assert.equal(restored.data[i], demo.data[i]);
        }
      });
    }
  }
});

test("isolated repair input excludes neighboring pixels and preserves the whole block frame", async () => {
  assert.equal(typeof geometryModule.cropIsolatedBlock, "function");
  for (const [name, left, top] of [["interior", 94, 72], ...edges]) {
    const geo = geometry(left, top);
    const context = await geometryModule.cropIsolatedBlock(layout, geo, 256);
    frameFits(geo, context.crop);
    const source = await decode(context.source);
    closePixel(pixel(source, 0, 0), [231, 231, 227, 255]);
    closePixel(pixel(source, 255, 255), [231, 231, 227, 255]);
    const { png } = await composeCutout(context.source, geo, context.crop);
    const restored = await decode(png);
    closePixel(pixel(restored, left + 20 - geo.frame.left, top + 16 - geo.frame.top), [left + 20, top + 16, 220, 255], 2);
    assert.equal(restored.info.width, geo.frame.width, name);
    assert.equal(restored.info.height, geo.frame.height, name);
    assert.ok(context.crop.side < Math.max(geo.box.width, geo.box.height) * 2, name);
  }
});

test("restoration rejects non-square, empty, and invalid edited images", async () => {
  const geo = geometry(94, 72);
  const { crop } = await cropContext(layout, geo, 88);
  for (const [width, height] of [[16, 8], [8, 16], [1024, 1023]]) {
    const image = await sharp({ create: { width, height, channels: 3, background: "white" } }).png().toBuffer();
    await assert.rejects(composeCutout(image, geo, crop), /nonempty square/);
  }
  await assert.rejects(composeCutout(Buffer.alloc(0), geo, crop), /nonempty square/);
  await assert.rejects(composeCutout(Buffer.from("not an image"), geo, crop));
});

test("all 49 real layout crops fit and restore to their frames offline", async () => {
  const real = await loadLayout({ blocks: fileURLToPath(new URL("../../web/assets/world-blocks.json", import.meta.url)) });
  assert.equal(real.blocks.length, 49);
  for (const block of real.blocks) {
    const geo = blockGeometry(real, block);
    const context = await cropContext(real, geo, 1024);
    frameFits(geo, context.crop);
    for (const image of [context.source, context.reference]) {
      const meta = await sharp(image).metadata();
      assert.equal(meta.width, 1024, block.label);
      assert.equal(meta.height, 1024, block.label);
    }
    const { png } = await composeCutout(context.source, geo, context.crop);
    const meta = await sharp(png).metadata();
    assert.equal(meta.width, geo.frame.width, block.label);
    assert.equal(meta.height, geo.frame.height, block.label);
    assert.ok(meta.hasAlpha, block.label);
  }
});

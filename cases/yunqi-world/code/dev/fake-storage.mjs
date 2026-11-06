// Local-only stand-in for the Sites Storage helper injected as functions/_qoder/storage.mjs.
// Every operation throws on failure, matching the deployed helper.
export function createFakeStorage() {
  const objects = new Map();
  const toBytes = async (data) => {
    if (data instanceof Uint8Array) return new Uint8Array(data);
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (typeof Blob !== "undefined" && data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
    throw new Error("storage_invalid_body");
  };
  return {
    async upload(path, data, { contentType = "application/octet-stream", upsert = false } = {}) {
      if (objects.has(path) && !upsert) throw new Error("storage_conflict");
      const bytes = await toBytes(data);
      objects.set(path, { bytes, contentType, updatedAt: new Date().toISOString() });
      return { path, fullPath: path };
    },
    async download(path) {
      const object = objects.get(path);
      if (!object) throw new Error("storage_not_found");
      return new Response(new Uint8Array(object.bytes), { headers: { "content-type": object.contentType } });
    },
    async list(prefix = "", { limit = 100, offset = 0 } = {}) {
      return [...objects.entries()].filter(([path]) => path.startsWith(prefix)).slice(offset, offset + limit)
        .map(([path, object]) => ({ name: path.slice(prefix.length), size: object.bytes.byteLength, updated_at: object.updatedAt }));
    },
    async remove(paths) {
      for (const path of paths) objects.delete(path);
      return paths.map((path) => ({ name: path }));
    },
    objects,
  };
}

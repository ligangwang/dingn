// The sandbox has an opaque origin. Only the website owns persistent storage.
// A game can read public files of its own selected release, never arbitrary URLs.
const assets =
  /^(?:main\.js|cover\.webp|(?:road|city)\.bin|(?:terrain|coast)\.webp|facades\.png|ground-(?:rock|grass)\.jpg|ferrari-f40\.glb|world\/(?:walker|runner|cyclist|tree|summer|sf-skyline)\.glb)$/;
// These exports have their own immutable content hashes and version pointers.
const shared =
  /^https:\/\/assets\.dingn\.com\/sdk\/world\/(?:models|vehicles)\/([a-f0-9]{64})\.glb$/;
const modelLimit = 4 * 1024 * 1024;
const prefix = "dingndrive-files-v1-";

export function driveFiles(version: string, pinned: boolean) {
  const name = prefix + version;
  let opened: Promise<Cache | null> | undefined;
  const pending = new Map<string, Promise<ArrayBuffer>>();
  async function open() {
    try {
      const cache = await caches.open(name);
      if (!pinned) {
        const keys = await caches.keys();
        for (const k of keys)
          if (k.startsWith(prefix) && k !== name) await caches.delete(k);
      }
      return cache;
    } catch {
      return null; // Private browsing and storage policies may prevent caching.
    }
  }
  async function read(file: string) {
    const hash = shared.exec(file)?.[1];
    const url = hash ? file : "/g/dingndrive/" + version + "/" + file;
    const cache = await (opened ??= open());
    const saved = await cache?.match(url).catch(() => undefined);
    if (saved) {
      try {
        return await saved.arrayBuffer();
      } catch {
        await cache?.delete(url).catch(() => false);
      }
    }
    const response = await fetch(url, {
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(hash ? 6500 : 40000),
    });
    if (response.status !== 200) throw Error("Drive asset unavailable");
    if (hash && Number(response.headers.get("content-length")) > modelLimit) {
      await response.body?.cancel();
      throw Error("Drive model too large");
    }
    const data = await response.arrayBuffer();
    if (hash) {
      if (data.byteLength > modelLimit) throw Error("Drive model too large");
      const digest = await crypto.subtle.digest("SHA-256", data);
      const actual = Array.from(new Uint8Array(digest), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      if (hash !== actual) throw Error("Unexpected drive model");
    }
    // Store only a completed body. The browser already decoded HTTP gzip.
    if (cache) void cache.put(url, new Response(data.slice(0))).catch(() => {});
    return data;
  }
  return (file: unknown) => {
    if (
      typeof file !== "string" ||
      (!assets.test(file) && !shared.test(file)) ||
      !/^\d+\.\d+\.\d+$/.test(version)
    )
      return Promise.reject(Error("Unknown drive asset"));
    if (!pending.has(file))
      pending.set(
        file,
        read(file).finally(() => pending.delete(file)),
      );
    return pending.get(file)!;
  };
}

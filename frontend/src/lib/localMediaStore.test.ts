import { describe, expect, it, vi } from "vitest";
import { syncLocalMediaPathsToServer } from "./api";
import { remapProjectMediaPaths, sanitizeProject } from "./studioPersistence";
import { parseLutCubeText } from "./studioWebglRenderer";
import { mediaCrossOrigin } from "./tauriWindow";
import type { StudioProject } from "../types/studio";
import {
  BlobUrlCache,
  checkStorageQuota,
  createLocalMediaStore,
  findMatchingMeta,
  inferLocalMediaKind,
  inferMimeType,
  normalizeLocalKey,
  resolveUploadFileName,
  type LocalMediaBlobAdapter,
  type LocalMediaMeta,
  type LocalMediaMetaAdapter,
  type LocalMediaOpfsAdapter,
} from "./localMediaStore";

function makeInMemoryAdapters(opts?: {
  opfsAvailable?: boolean;
  opfsFailWrite?: boolean;
  quota?: number;
  usage?: number;
}) {
  const opfsFiles = new Map<string, Blob>();
  const metaMap = new Map<string, LocalMediaMeta>();
  const idbBlobs = new Map<string, Blob>();
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  let seq = 1;

  const opfs: LocalMediaOpfsAdapter | null = opts?.opfsAvailable === false
    ? null
    : {
        write: async (name, blob) => {
          if (opts?.opfsFailWrite) throw new Error("OPFS createWritable unavailable");
          opfsFiles.set(name, blob);
        },
        read: async (name) => {
          const b = opfsFiles.get(name);
          if (!b) return null;
          // Mirror real browser OPFS FileSystemFileHandle.getFile(): filename ends in .bin and type is empty.
          return new File([b], name, { type: "" });
        },
        remove: async (name) => {
          opfsFiles.delete(name);
        },
        clear: async () => {
          opfsFiles.clear();
        },
      };

  const meta: LocalMediaMetaAdapter = {
    list: async () => Array.from(metaMap.values()),
    get: async (key) => metaMap.get(key) ?? null,
    put: async (m) => {
      metaMap.set(m.key, m);
    },
    remove: async (key) => {
      metaMap.delete(key);
    },
    clear: async () => {
      metaMap.clear();
    },
  };

  const blobAdapter: LocalMediaBlobAdapter = {
    put: async (key, blob) => {
      idbBlobs.set(key, blob);
    },
    get: async (key) => idbBlobs.get(key) ?? null,
    remove: async (key) => {
      idbBlobs.delete(key);
    },
    clear: async () => {
      idbBlobs.clear();
    },
  };

  const store = createLocalMediaStore({
    opfs,
    meta,
    idbBlobs: blobAdapter,
    estimateQuota: async () =>
      opts?.quota !== undefined
        ? { quota: opts.quota, usage: opts.usage ?? 0 }
        : null,
    createObjectURL: () => {
      const u = `blob:dory-test/${seq++}`;
      createdUrls.push(u);
      return u;
    },
    revokeObjectURL: (u) => {
      revokedUrls.push(u);
    },
  });

  return { store, opfsFiles, metaMap, idbBlobs, createdUrls, revokedUrls };
}

describe("localMediaStore pure helpers", () => {
  it("normalizes keys deterministically and safely for OPFS", () => {
    const k1 = normalizeLocalKey("uploads/IMG_3639.mov");
    const k2 = normalizeLocalKey("./uploads\\IMG_3639.MOV");
    expect(k1).toBe(k2);
    expect(k1).toMatch(/^lm_[0-9a-f]{8}_[a-z0-9._-]+$/);

    const kOther = normalizeLocalKey("uploads/Versión 1.mov");
    expect(kOther).not.toBe(k1);
    expect(kOther).not.toMatch(/[\\/:*?"<>|\s]/);
  });

  it("checks storage quota with headroom and degrades gracefully when estimate is missing", () => {
    expect(checkStorageQuota(null, 500_000_000)).toEqual({ allowed: true });
    expect(checkStorageQuota({}, 500_000_000)).toEqual({ allowed: true });
    expect(
      checkStorageQuota({ quota: 1_000_000_000, usage: 200_000_000 }, 500_000_000)
    ).toEqual({ allowed: true });
    expect(
      checkStorageQuota({ quota: 1_000_000_000, usage: 850_000_000 }, 100_000_000)
    ).toEqual({ allowed: false, reason: "insufficient_space" });
    // Small quota (<300MB) uses 10% reserve instead of 100MB fixed
    expect(
      checkStorageQuota({ quota: 100_000_000, usage: 50_000_000 }, 30_000_000)
    ).toEqual({ allowed: true });
    expect(
      checkStorageQuota({ quota: 100_000_000, usage: 70_000_000 }, 25_000_000)
    ).toEqual({ allowed: false, reason: "insufficient_space" });
  });

  it("matches by exact relPath/alias, then size+name, then size>=1KB, and never mismatches sizeBytes", () => {
    const index: LocalMediaMeta[] = [
      {
        key: "k1",
        relPath: "uploads/IMG_3639.mov",
        aliases: ["uploads/old_img.mov"],
        originalName: "IMG_3639.mov",
        sizeBytes: 50_000,
        mimeType: "video/quicktime",
        kind: "video",
        storedAt: 100,
        backend: "opfs",
        opfsName: "k1.bin",
      },
      {
        key: "k2",
        relPath: "uploads/tiny.txt",
        originalName: "tiny.txt",
        sizeBytes: 120,
        mimeType: "image/png",
        kind: "image",
        storedAt: 200,
        backend: "indexeddb",
      },
    ];

    // Exact path
    expect(findMatchingMeta(index, "uploads/IMG_3639.mov")?.key).toBe("k1");
    // Alias match
    expect(findMatchingMeta(index, "uploads/old_img.mov")?.key).toBe("k1");
    // Exact path but conflicting sizeBytes must NOT match stale blob
    expect(
      findMatchingMeta(index, "uploads/IMG_3639.mov", { sizeBytes: 99_999 })
    ).toBeNull();
    // Renamed server path matched by size + normalized dedup name
    expect(
      findMatchingMeta(index, "uploads/IMG_3639_1.mov", {
        originalName: "IMG_3639_1.mov",
        sizeBytes: 50_000,
        kind: "video",
      })?.key
    ).toBe("k1");
    // Renamed completely matched by size >= 1KB and compatible kind
    expect(
      findMatchingMeta(index, "uploads/renamed_copy.mov", {
        originalName: "renamed_copy.mov",
        sizeBytes: 50_000,
        kind: "video",
      })?.key
    ).toBe("k1");
    // Wrong kind must NOT match even with identical size
    expect(
      findMatchingMeta(index, "uploads/renamed.mp3", {
        sizeBytes: 50_000,
        kind: "audio",
      })
    ).toBeNull();
    // Tiny file (<1KB) must NOT match by size alone when name differs
    expect(
      findMatchingMeta(index, "uploads/other.png", {
        originalName: "other.png",
        sizeBytes: 120,
        kind: "image",
      })
    ).toBeNull();
  });

  it("infers media kinds from extension and mime type", () => {
    expect(inferLocalMediaKind("look.cube")).toBe("lut");
    expect(inferLocalMediaKind("photo.heic", "")).toBe("image");
    expect(inferLocalMediaKind("voice.m4a", "")).toBe("audio");
    expect(inferLocalMediaKind("clip.mov", "video/quicktime")).toBe("video");
  });
});

describe("BlobUrlCache ref counting and safe revocation", () => {
  it("deduplicates URLs and refuses to revoke while mounted (refs > 0)", () => {
    let n = 1;
    const create = vi.fn(() => `blob:u${n++}`);
    const revoke = vi.fn();
    const cache = new BlobUrlCache(create, revoke);
    const blob = new Blob(["abc"], { type: "video/mp4" });

    const u1 = cache.acquire("k1", blob);
    const u2 = cache.acquire("k1", blob);
    expect(u1).toBe("blob:u1");
    expect(u2).toBe("blob:u1");
    expect(create).toHaveBeenCalledTimes(1);
    expect(cache.getRefCount("k1")).toBe(2);

    // Release one consumer: still active, must NOT revoke
    cache.release("k1");
    expect(cache.invalidate("k1")).toBe(false);
    expect(cache.revokeUnused()).toBe(0);
    expect(revoke).not.toHaveBeenCalled();

    // Release second consumer: now eligible for safe revocation
    cache.release("k1");
    expect(cache.revokeUnused(new Set(["k1"]))).toBe(0);
    expect(cache.revokeUnused()).toBe(1);
    expect(revoke).toHaveBeenCalledWith("blob:u1");
    expect(cache.size).toBe(0);
  });

  it("supports force invalidation and revokeAll on explicit clear", () => {
    let n = 1;
    const revoke = vi.fn();
    const cache = new BlobUrlCache(() => `blob:f${n++}`, revoke);
    cache.acquire("a", new Blob(["1"]));
    cache.acquire("b", new Blob(["2"]));
    expect(cache.revokeAll()).toBe(2);
    expect(revoke).toHaveBeenCalledWith("blob:f1");
    expect(revoke).toHaveBeenCalledWith("blob:f2");
  });

  it("revokes retired URLs automatically once their remaining refcount reaches zero", () => {
    let n = 1;
    const revoke = vi.fn();
    const cache = new BlobUrlCache(() => `blob:r${n++}`, revoke);
    const oldUrl = cache.acquire("k", new Blob(["old"]));
    cache.acquire("k", new Blob(["old"])); // refs === 2
    expect(cache.detach("k")).toBe(false);
    expect(revoke).not.toHaveBeenCalled();
    expect(cache.retiredCount).toBe(1);

    // Acquiring a fresh URL at the same key while oldUrl is still retired
    const newUrl = cache.acquire("k", new Blob(["new"]));
    expect(newUrl).not.toBe(oldUrl);

    // Releasing by specific oldUrl must decrement retired oldUrl (NOT active newUrl!)
    cache.release("k", oldUrl); // retired 2 -> 1
    expect(cache.getRefCount("k")).toBe(1);
    expect(revoke).not.toHaveBeenCalledWith(oldUrl);
    cache.release("k", oldUrl); // retired 1 -> 0 -> revoked immediately!
    expect(revoke).toHaveBeenCalledWith(oldUrl);
    expect(cache.retiredCount).toBe(0);
    expect(cache.getRefCount("k")).toBe(1);

    // Releasing active replacement by its URL drops it to 0 and revokeUnused frees it
    cache.release("k", newUrl);
    expect(cache.getRefCount("k")).toBe(0);
    cache.revokeUnused();
    expect(revoke).toHaveBeenCalledWith(newUrl);
  });
});

describe("localMediaStore fast-path cache hit & LRU eviction", () => {
  it("serves cached URLs immediately without scanning meta.list()", async () => {
    const opfsFiles = new Map<string, File>();
    const metaMap = new Map<string, LocalMediaMeta>();
    const listMock = vi.fn(async () => Array.from(metaMap.values()));
    const store = createLocalMediaStore({
      opfs: {
        write: async (name, blob) => { opfsFiles.set(name, new File([blob], name)); },
        read: async (name) => opfsFiles.get(name) ?? null,
        remove: async (name) => { opfsFiles.delete(name); },
        clear: async () => { opfsFiles.clear(); },
      },
      meta: {
        list: listMock,
        get: async (k) => metaMap.get(k) ?? null,
        put: async (m) => { metaMap.set(m.key, m); },
        remove: async (k) => { metaMap.delete(k); },
        clear: async () => { metaMap.clear(); },
      },
      idbBlobs: null,
      estimateQuota: async () => ({ quota: 2_000_000_000, usage: 0 }),
      createObjectURL: () => "blob:dory-fast/1",
      revokeObjectURL: () => {},
    });
    await store.putMedia("uploads/fast.mp4", new Blob([new Uint8Array(2048)], { type: "video/mp4" }), {
      originalName: "fast.mp4",
      kind: "video",
    });

    const first = await store.acquireLocalUrl("uploads/fast.mp4");
    expect(first?.url).toBe("blob:dory-fast/1");
    listMock.mockClear();

    // Second acquire must hit the in-memory urlCache + metaByKey without calling meta.list()
    const second = await store.acquireLocalUrl("uploads/fast.mp4");
    expect(second?.url).toBe("blob:dory-fast/1");
    expect(listMock).not.toHaveBeenCalled();
  });

  it("evicts oldest unreferenced entry via LRU when quota is tight", async () => {
    let usage = 0;
    const quota = 20_000_000;
    const opfsFiles = new Map<string, File>();
    const metaMap = new Map<string, LocalMediaMeta>();
    const store = createLocalMediaStore({
      opfs: {
        write: async (name, blob) => {
          opfsFiles.set(name, new File([blob], name));
          usage += blob.size;
        },
        read: async (name) => opfsFiles.get(name) ?? null,
        remove: async (name) => {
          const f = opfsFiles.get(name);
          if (f) usage = Math.max(0, usage - f.size);
          opfsFiles.delete(name);
        },
        clear: async () => {
          opfsFiles.clear();
          usage = 0;
        },
      },
      meta: {
        list: async () => Array.from(metaMap.values()),
        get: async (k) => metaMap.get(k) ?? null,
        put: async (m) => { metaMap.set(m.key, m); },
        remove: async (k) => { metaMap.delete(k); },
        clear: async () => { metaMap.clear(); },
      },
      idbBlobs: null,
      estimateQuota: async () => ({ quota, usage }),
      createObjectURL: () => "blob:mock/1",
      revokeObjectURL: () => {},
    });

    // Reserve for 20MB quota is 10% (2MB), so effective cap is 18MB.
    await store.putMedia("uploads/old.mp4", new Blob([new Uint8Array(10_000_000)]), {
      originalName: "old.mp4",
      kind: "video",
    });
    // Ensure strictly newer timestamp for incoming file
    const oldMeta = Array.from(metaMap.values())[0];
    metaMap.set(oldMeta.key, { ...oldMeta, storedAt: oldMeta.storedAt - 5000 });

    // Writing a 10MB file exceeds 18MB cap -> must evict unreferenced old.mp4 and succeed!
    const savedNew = await store.putMedia("uploads/new.mp4", new Blob([new Uint8Array(10_000_000)]), {
      originalName: "new.mp4",
      kind: "video",
    });
    expect(savedNew).not.toBeNull();
    expect(metaMap.size).toBe(1);
    expect(Array.from(metaMap.values())[0].originalName).toBe("new.mp4");
  });
});

describe("createLocalMediaStore lifecycle & fallback", () => {
  it("prefers OPFS, serves cached blob URL, relinks aliases, and clears cleanly", async () => {
    const env = makeInMemoryAdapters({ opfsAvailable: true, quota: 2_000_000_000, usage: 0 });
    const onChange = vi.fn();
    const unsub = env.store.subscribe(onChange);

    const file = new Blob([new Uint8Array(2048)], { type: "video/mp4" });
    const stored = await env.store.putMedia("uploads/IMG_3639.mov", file, {
      originalName: "IMG_3639.mov",
      kind: "video",
    });
    expect(stored?.backend).toBe("opfs");
    expect(env.opfsFiles.size).toBe(1);
    expect(env.idbBlobs.size).toBe(0);
    expect(onChange).toHaveBeenCalledTimes(1);

    const urlRes = await env.store.acquireLocalUrl("uploads/IMG_3639.mov");
    expect(urlRes?.url).toBe("blob:dory-test/1");

    // Relink to a new server path (e.g. after on-demand upload in a new session)
    const relinked = await env.store.relinkKey("uploads/IMG_3639.mov", "uploads/IMG_3639_new.mov");
    expect(relinked?.relPath).toBe("uploads/IMG_3639_new.mov");
    expect(relinked?.aliases).toContain("uploads/IMG_3639.mov");

    // Both old and new paths resolve to the exact same cached URL without recreating blob URL
    const hitNew = await env.store.acquireLocalUrl("uploads/IMG_3639_new.mov");
    expect(hitNew?.url).toBe("blob:dory-test/1");
    expect(env.createdUrls).toHaveLength(1);

    const stats = await env.store.getStats();
    expect(stats.count).toBe(1);
    expect(stats.totalBytes).toBe(2048);
    expect(stats.backend).toBe("opfs");

    const freed = await env.store.clearAll();
    expect(freed).toBe(2048);
    expect(env.opfsFiles.size).toBe(0);
    expect(env.metaMap.size).toBe(0);
    expect(env.revokedUrls).toEqual(["blob:dory-test/1"]);
    unsub();
  });

  it("falls back automatically to IndexedDB when OPFS write fails (e.g. Safari main thread)", async () => {
    const env = makeInMemoryAdapters({ opfsAvailable: true, opfsFailWrite: true });
    const file = new Blob([new Uint8Array(1024)], { type: "audio/mpeg" });
    const stored = await env.store.putMedia("uploads/song.mp3", file, {
      originalName: "song.mp3",
      kind: "audio",
    });
    expect(stored?.backend).toBe("indexeddb");
    expect(env.opfsFiles.size).toBe(0);
    expect(env.idbBlobs.size).toBe(1);

    const read = await env.store.getMediaFile("uploads/song.mp3");
    expect(read?.file.size).toBe(1024);
    expect(read?.meta.originalName).toBe("song.mp3");
  });

  it("degrades silently without error when quota is insufficient", async () => {
    const env = makeInMemoryAdapters({ quota: 50_000_000, usage: 48_000_000 });
    const stored = await env.store.putMedia("uploads/huge.mov", new Blob([new Uint8Array(10_000_000)]), {
      originalName: "huge.mov",
      kind: "video",
    });
    expect(stored).toBeNull();
    expect(env.opfsFiles.size).toBe(0);
    expect(env.idbBlobs.size).toBe(0);
  });

  it("cleans up stale metadata if browser evicted the OPFS file underneath", async () => {
    const env = makeInMemoryAdapters({ opfsAvailable: true });
    const stored = await env.store.putMedia("uploads/clip.mp4", new Blob([new Uint8Array(1500)]), {
      originalName: "clip.mp4",
      kind: "video",
    });
    expect(stored).not.toBeNull();
    env.opfsFiles.clear(); // simulate OS/browser eviction

    const hit = await env.store.getMediaFile("uploads/clip.mp4");
    expect(hit).toBeNull();
    expect(env.metaMap.size).toBe(0);
  });
});

describe("remapProjectMediaPaths & mediaCrossOrigin", () => {
  it("remaps clips, mediaBin, watermark and lutPath without mutating edits or leaking blob URLs", () => {
    const proj = sanitizeProject({
      name: "Test Local First",
      tracks: [{ id: "v1", label: "V1", kind: "video", muted: false, hidden: false, locked: false }],
      mediaBin: [
        { src: "uploads/old.mov", name: "old.mov", kind: "video", duration: 10 },
        { src: "uploads/keep.mov", name: "keep.mov", kind: "video", duration: 5 },
      ],
      clips: [
        {
          id: "c1",
          trackId: "v1",
          kind: "video",
          name: "old.mov",
          src: "uploads/old.mov",
          timelineStart: 0,
          duration: 4,
          sourceStart: 2,
          sourceDuration: 10,
          speed: 1,
          volume: 0.8,
          muted: false,
          hasEmbeddedAudio: true,
        },
      ],
      watermark: { path: "uploads/old_logo.png", corner: "tr", sizePct: 12, opacity: 0.8, marginPct: 3, enabled: true },
      lutPath: "uploads/old.cube",
    } as Partial<StudioProject>);

    const map = new Map<string, string>([
      ["uploads/old.mov", "uploads/new_abc.mov"],
      ["uploads/old_logo.png", "uploads/new_logo.png"],
      ["uploads/old.cube", "uploads/new.cube"],
    ]);
    const remapped = remapProjectMediaPaths(proj, map);
    expect(remapped.clips[0].src).toBe("uploads/new_abc.mov");
    expect(remapped.clips[0].sourceStart).toBe(2);
    expect(remapped.clips[0].duration).toBe(4);
    expect(remapped.clips[0].volume).toBe(0.8);
    expect(remapped.mediaBin?.map((a) => a.src)).toEqual(["uploads/new_abc.mov", "uploads/keep.mov"]);
    expect(remapped.watermark?.path).toBe("uploads/new_logo.png");
    expect(remapped.lutPath).toBe("uploads/new.cube");
    // Unchanged map returns exact same reference
    expect(remapProjectMediaPaths(remapped, new Map([["uploads/none.mov", "uploads/x.mov"]]))).toBe(remapped);
  });

  it("omits crossOrigin for same-origin blob:/data: URLs and keeps anonymous for server URLs", () => {
    expect(mediaCrossOrigin("blob:https://example.com/123")).toBeUndefined();
    expect(mediaCrossOrigin("data:image/png;base64,abc")).toBeUndefined();
    expect(mediaCrossOrigin("/dory/api/media/file?path=uploads/a.mp4")).toBe("anonymous");
    expect(mediaCrossOrigin(undefined)).toBe("anonymous");
  });
});

describe("Fase C regression fixes (OPFS .bin upload, quota error, overwrite URL, LUT)", () => {
  it("reconstructs OPFS .bin files with original filename extension and inferred MIME type", async () => {
    expect(resolveUploadFileName("IMG_3639.mov", "uploads/IMG_3639.mov")).toBe("IMG_3639.mov");
    expect(resolveUploadFileName("Mi clip sin ext", "uploads/clip_final.mov")).toBe("Mi clip sin ext.mov");
    expect(resolveUploadFileName("lm_abc_clip.bin", "uploads/clip.webm")).toBe("lm_abc_clip.bin.webm");
    expect(inferMimeType("IMG_3639.mov", "", "video")).toBe("video/quicktime");
    expect(inferMimeType("song.m4a", "application/octet-stream", "audio")).toBe("audio/mp4");
    expect(inferMimeType("look.cube", "", "lut")).toBe("text/plain");

    const env = makeInMemoryAdapters({ opfsAvailable: true });
    await env.store.putMedia("uploads/IMG_3639.mov", new Blob([new Uint8Array(2048)]), {
      originalName: "IMG_3639.mov",
      kind: "video",
      mimeType: "",
    });
    const loaded = await env.store.getMediaFile("uploads/IMG_3639.mov");
    expect(loaded?.file.name).toBe("IMG_3639.mov");
    expect(loaded?.file.name.endsWith(".bin")).toBe(false);
    expect(loaded?.file.type).toBe("video/quicktime");
  });

  it("does not permanently disable OPFS or fall back to IndexedDB on QuotaExceededError", async () => {
    let shouldFail = true;
    const opfsFiles = new Map<string, Blob>();
    const metaMap = new Map<string, LocalMediaMeta>();
    const idbBlobs = new Map<string, Blob>();
    const store = createLocalMediaStore({
      opfs: {
        write: async (name, blob) => {
          if (shouldFail) {
            const e = new Error("No space");
            e.name = "QuotaExceededError";
            throw e;
          }
          opfsFiles.set(name, blob);
        },
        read: async (name) => {
          const b = opfsFiles.get(name);
          return b ? new File([b], name, { type: "" }) : null;
        },
        remove: async (name) => { opfsFiles.delete(name); },
        clear: async () => { opfsFiles.clear(); },
      },
      meta: {
        list: async () => Array.from(metaMap.values()),
        get: async (k) => metaMap.get(k) ?? null,
        put: async (m) => { metaMap.set(m.key, m); },
        remove: async (k) => { metaMap.delete(k); },
        clear: async () => { metaMap.clear(); },
      },
      idbBlobs: {
        put: async (k, b) => { idbBlobs.set(k, b); },
        get: async (k) => idbBlobs.get(k) ?? null,
        remove: async (k) => { idbBlobs.delete(k); },
        clear: async () => { idbBlobs.clear(); },
      },
      estimateQuota: async () => null,
      createObjectURL: () => "blob:q/1",
      revokeObjectURL: () => {},
    });

    const first = await store.putMedia("uploads/big.mov", new Blob([new Uint8Array(1024)]), {
      originalName: "big.mov",
      kind: "video",
    });
    expect(first).toBeNull();
    expect(idbBlobs.size).toBe(0);

    // Once space is freed, OPFS must still be enabled and succeed.
    shouldFail = false;
    const second = await store.putMedia("uploads/ok.mov", new Blob([new Uint8Array(1024)]), {
      originalName: "ok.mov",
      kind: "video",
    });
    expect(second?.backend).toBe("opfs");
    expect(opfsFiles.size).toBe(1);
    expect(idbBlobs.size).toBe(0);
  });

  it("issues a fresh blob URL when overwriting the same relPath while old URL is still mounted", async () => {
    const env = makeInMemoryAdapters({ opfsAvailable: true });
    await env.store.putMedia("uploads/same.mov", new Blob([new Uint8Array(1024)]), {
      originalName: "same.mov",
      kind: "video",
    });
    const first = await env.store.acquireLocalUrl("uploads/same.mov");
    expect(first?.url).toBe("blob:dory-test/1");

    // Overwrite while refs > 0
    await env.store.putMedia("uploads/same.mov", new Blob([new Uint8Array(2048)]), {
      originalName: "same.mov",
      kind: "video",
    });
    // Old mounted URL must NOT have been revoked prematurely
    expect(env.revokedUrls).toHaveLength(0);

    const second = await env.store.acquireLocalUrl("uploads/same.mov");
    expect(second?.url).toBe("blob:dory-test/2");
    expect(second?.url).not.toBe(first?.url);

    // clearAll revokes BOTH live and retired URLs cleanly
    await env.store.clearAll();
    expect(env.revokedUrls).toEqual(expect.arrayContaining(["blob:dory-test/1", "blob:dory-test/2"]));
  });

  it("syncLocalMediaPathsToServer uploads real filename extension from OPFS and separates failedUploads from missingOnBoth", async () => {
    const env = makeInMemoryAdapters({ opfsAvailable: true });
    await env.store.putMedia("uploads/IMG_3639.mov", new Blob([new Uint8Array(2048)]), {
      originalName: "IMG_3639.mov",
      kind: "video",
    });
    await env.store.putMedia("uploads/flaky.mp4", new Blob([new Uint8Array(2048)]), {
      originalName: "flaky.mp4",
      kind: "video",
    });

    const uploadedNames: string[] = [];
    const uploadedTypes: string[] = [];
    const res = await syncLocalMediaPathsToServer(
      ["uploads/IMG_3639.mov", "uploads/flaky.mp4", "uploads/absent.mov"],
      undefined,
      {
        store: env.store,
        checkFilesExist: async () => [],
        uploadFile: async (file) => {
          uploadedNames.push(file.name);
          uploadedTypes.push(file.type);
          if (file.name === "flaky.mp4") throw new Error("Network offline");
          return {
            name: "IMG_3639_new.mov",
            path: "uploads/IMG_3639_new.mov",
            url: "/api/media/file?path=uploads/IMG_3639_new.mov",
            kind: "video",
            sizeBytes: file.size,
            originalName: file.name,
          };
        },
      }
    );

    expect(uploadedNames).toEqual(["IMG_3639.mov", "flaky.mp4"]);
    expect(uploadedTypes).toEqual(["video/quicktime", "video/mp4"]);
    expect(res.uploadedCount).toBe(1);
    expect(res.pathMap.get("uploads/IMG_3639.mov")).toBe("uploads/IMG_3639_new.mov");
    expect(res.failedUploads).toEqual(["uploads/flaky.mp4"]);
    expect(res.missingOnBoth).toEqual(["uploads/absent.mov"]);
  });

  it("parses valid .cube 3D LUT text locally and rejects invalid tables", () => {
    const valid = [
      "# DORY test LUT",
      'TITLE "Test"',
      "LUT_3D_SIZE 2",
      "DOMAIN_MIN 0 0 0",
      "DOMAIN_MAX 1 1 1",
      "0 0 0",
      "1 0 0",
      "0 1 0",
      "1 1 0",
      "0 0 1",
      "1 0 1",
      "0 1 1",
      "1 1 1",
    ].join("\n");
    const parsed = parseLutCubeText(valid);
    expect(parsed?.size).toBe(2);
    expect(parsed?.data).toHaveLength(24);
    expect(parseLutCubeText("LUT_3D_SIZE 2\n0 0 0\n")).toBeNull();
    expect(parseLutCubeText("LUT_3D_SIZE 99\n")).toBeNull();
  });
});

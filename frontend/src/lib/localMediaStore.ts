import { normalizeMediaFilename } from "./studioRelink";
import { fileBaseName } from "../types/studio";

export type LocalMediaKind = "video" | "image" | "audio" | "lut";
export type LocalMediaBackend = "opfs" | "indexeddb";

export interface LocalMediaMeta {
  /** Safe deterministic key derived from the initial normalized relPath */
  key: string;
  /** Latest known portable server relative path (e.g. "uploads/IMG_3639.mov") */
  relPath: string;
  /** Additional known server paths pointing to the exact same local binary (e.g. undo/relink/dedup) */
  aliases?: string[];
  originalName: string;
  sizeBytes: number;
  mimeType: string;
  kind: LocalMediaKind;
  storedAt: number;
  backend: LocalMediaBackend;
  /** Safe filename inside the OPFS directory when backend === "opfs" */
  opfsName?: string;
}

export interface LocalMediaFingerprint {
  originalName?: string;
  sizeBytes?: number;
  kind?: LocalMediaKind;
}

export interface LocalMediaStats {
  totalBytes: number;
  count: number;
  backend: "opfs" | "indexeddb" | "mixed" | "none";
  quotaBytes: number | null;
  usageBytes: number | null;
  items: LocalMediaMeta[];
}

export interface StorageEstimateLike {
  usage?: number;
  quota?: number;
}

export interface QuotaCheckResult {
  allowed: boolean;
  reason?: "insufficient_space";
}

export interface LocalMediaOpfsAdapter {
  write: (opfsName: string, blob: Blob) => Promise<void>;
  read: (opfsName: string) => Promise<File | null>;
  remove: (opfsName: string) => Promise<void>;
  clear: () => Promise<void>;
}

export interface LocalMediaMetaAdapter {
  list: () => Promise<LocalMediaMeta[]>;
  get: (key: string) => Promise<LocalMediaMeta | null>;
  put: (meta: LocalMediaMeta) => Promise<void>;
  remove: (key: string) => Promise<void>;
  clear: () => Promise<void>;
}

export interface LocalMediaBlobAdapter {
  put: (key: string, blob: Blob) => Promise<void>;
  get: (key: string) => Promise<Blob | null>;
  remove: (key: string) => Promise<void>;
  clear: () => Promise<void>;
}

export interface LocalMediaStoreAdapters {
  opfs: LocalMediaOpfsAdapter | null;
  meta: LocalMediaMetaAdapter | null;
  idbBlobs: LocalMediaBlobAdapter | null;
  estimateQuota: () => Promise<StorageEstimateLike | null>;
  createObjectURL: (blob: Blob) => string;
  revokeObjectURL: (url: string) => void;
}

const DB_NAME = "dory-local-media-v1";
const DB_VERSION = 1;
const META_STORE = "meta";
const BLOB_STORE = "blobs";
const OPFS_DIR = "dory-local-media";
const MIN_SIZE_ONLY_MATCH_BYTES = 1024;

function normalizeRelPath(raw: string): string {
  return raw.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

function fnv1aHex(str: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Deterministic, OPFS-safe storage key derived from a portable relative media path. */
export function normalizeLocalKey(relPath: string): string {
  const norm = normalizeRelPath(relPath).toLowerCase();
  const base = fileBaseName(norm)
    .replace(/[^a-z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "media";
  return `lm_${fnv1aHex(norm)}_${base}`;
}

export function buildOpfsFileName(key: string): string {
  return `${key.replace(/[^a-z0-9._-]+/gi, "_")}.bin`;
}

/** Verifies browser origin storage estimate before caching a potentially large media file. */
export function checkStorageQuota(
  estimate: StorageEstimateLike | null | undefined,
  fileSizeBytes: number
): QuotaCheckResult {
  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
    return { allowed: true };
  }
  if (!estimate || typeof estimate.quota !== "number" || !Number.isFinite(estimate.quota) || estimate.quota <= 0) {
    // Unknown quota (older Safari / restricted context): allow attempt and catch QuotaExceededError.
    return { allowed: true };
  }
  const quota = estimate.quota;
  const usage = typeof estimate.usage === "number" && Number.isFinite(estimate.usage) && estimate.usage > 0
    ? estimate.usage
    : 0;
  // Keep headroom so localStorage, IndexedDB metadata and project autosaves never break.
  const reserve = quota >= 300 * 1024 * 1024
    ? Math.max(100 * 1024 * 1024, Math.round(quota * 0.05))
    : Math.round(quota * 0.1);
  if (usage + fileSizeBytes + reserve > quota) {
    return { allowed: false, reason: "insufficient_space" };
  }
  return { allowed: true };
}

function sizesCompatible(expected: number | undefined, actual: number | undefined): boolean {
  if (typeof expected !== "number" || expected <= 0) return true;
  if (typeof actual !== "number" || actual <= 0) return true;
  return expected === actual;
}

function kindsCompatible(expected: LocalMediaKind | undefined, actual: LocalMediaKind): boolean {
  if (!expected) return true;
  return expected === actual;
}

/**
 * Resolves the best local cache entry for a portable `relPath` and optional media fingerprint.
 * Priority: exact `relPath`/alias match (newest) > same size + normalized name > same size (>= 1KB) & kind.
 * Never returns a mismatched `sizeBytes` entry to prevent playing the wrong video silently.
 */
export function findMatchingMeta(
  index: LocalMediaMeta[],
  relPath: string,
  fingerprint?: LocalMediaFingerprint
): LocalMediaMeta | null {
  if (index.length === 0) return null;
  const normTarget = normalizeRelPath(relPath).toLowerCase();
  const fpSize = typeof fingerprint?.sizeBytes === "number" && fingerprint.sizeBytes > 0
    ? fingerprint.sizeBytes
    : undefined;
  const fpName = fingerprint?.originalName ? normalizeMediaFilename(fingerprint.originalName) : "";
  const pathName = normTarget ? normalizeMediaFilename(normTarget) : "";
  const targetNames = Array.from(new Set([fpName, pathName].filter(Boolean)));

  let best: LocalMediaMeta | null = null;
  let bestScore = 0;

  for (const meta of index) {
    if (!kindsCompatible(fingerprint?.kind, meta.kind)) continue;
    if (!sizesCompatible(fpSize, meta.sizeBytes)) continue;

    const metaPaths = [meta.relPath, ...(meta.aliases ?? [])]
      .filter(Boolean)
      .map((p) => normalizeRelPath(p).toLowerCase());

    let score = 0;
    if (normTarget && metaPaths.includes(normTarget)) {
      score = 120;
    } else if (fpSize !== undefined && meta.sizeBytes === fpSize) {
      const metaNames = [meta.originalName, fileBaseName(meta.relPath)]
        .filter(Boolean)
        .map((n) => normalizeMediaFilename(n));
      const nameHit = targetNames.some((tn) => metaNames.includes(tn));
      if (nameHit) {
        score = 100;
      } else if (fpSize >= MIN_SIZE_ONLY_MATCH_BYTES) {
        score = 70;
      }
    }

    if (score === 0) continue;
    if (score > bestScore || (score === bestScore && best && meta.storedAt > best.storedAt)) {
      bestScore = score;
      best = meta;
    }
  }

  return best;
}

export function inferLocalMediaKind(
  nameOrPath: string,
  mimeType?: string
): LocalMediaKind {
  const lower = nameOrPath.toLowerCase();
  if (lower.endsWith(".cube")) return "lut";
  if (mimeType?.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|heic|heif)$/.test(lower)) return "image";
  if (mimeType?.startsWith("audio/") || /\.(mp3|wav|m4a|aac|flac|ogg|opus)$/.test(lower)) return "audio";
  return "video";
}

const MIME_BY_EXT: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  "3gp": "video/3gpp",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  ogg: "audio/ogg",
  opus: "audio/opus",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  heic: "image/heic",
  heif: "image/heif",
  cube: "text/plain",
};

function getFileExtension(nameOrPath: string): string {
  const base = fileBaseName(nameOrPath);
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

/** Ensures a File reconstructed from OPFS/IDB keeps a valid media extension for backend multipart uploads. */
export function resolveUploadFileName(originalName: string, relPath: string): string {
  const cleanOrig = fileBaseName((originalName || "").trim());
  const origExt = getFileExtension(cleanOrig);
  if (origExt && origExt !== "bin") return cleanOrig;
  const cleanRel = fileBaseName((relPath || "").trim());
  const relExt = getFileExtension(cleanRel);
  if (relExt && relExt !== "bin") {
    return cleanOrig ? `${cleanOrig}.${relExt}` : cleanRel;
  }
  return cleanOrig || cleanRel || "media.mp4";
}

/** Infers a safe MIME type for reconstructed OPFS/IDB File objects and blob: URLs. */
export function inferMimeType(
  nameOrPath: string,
  fallbackMime?: string,
  kind?: LocalMediaKind
): string {
  const cleanMime = (fallbackMime || "").trim();
  if (cleanMime && cleanMime !== "application/octet-stream") return cleanMime;
  const ext = getFileExtension(nameOrPath);
  if (ext && MIME_BY_EXT[ext]) return MIME_BY_EXT[ext];
  if (kind === "video") return "video/mp4";
  if (kind === "audio") return "audio/mpeg";
  if (kind === "image") return "image/png";
  if (kind === "lut") return "text/plain";
  return "application/octet-stream";
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; message?: string };
  return (
    e.name === "QuotaExceededError" ||
    e.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    Boolean(e.message && /quota/i.test(e.message))
  );
}

function isPermanentOpfsError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; message?: string };
  return (
    e.name === "NotSupportedError" ||
    e.name === "SecurityError" ||
    e.name === "TypeError" ||
    Boolean(e.message && /createWritable unavailable|not supported|security/i.test(e.message))
  );
}

/** Reference-counted cache of `blob:` object URLs so active `<video>`/`<img>` tags never lose their URL early. */
export class BlobUrlCache {
  private entries = new Map<string, { url: string; refs: number; lastUsed: number }>();
  private retired: { key: string; url: string; refs: number }[] = [];
  private createUrl: (blob: Blob) => string;
  private revokeUrl: (url: string) => void;

  constructor(
    createUrl: (blob: Blob) => string = (b) => URL.createObjectURL(b),
    revokeUrl: (url: string) => void = (u) => URL.revokeObjectURL(u)
  ) {
    this.createUrl = createUrl;
    this.revokeUrl = revokeUrl;
  }

  get size(): number {
    return this.entries.size;
  }

  get retiredCount(): number {
    return this.retired.length;
  }

  getRefCount(key: string): number {
    return this.entries.get(key)?.refs ?? 0;
  }

  peek(key: string): string | null {
    return this.entries.get(key)?.url ?? null;
  }

  acquire(key: string, blob: Blob): string {
    const existing = this.entries.get(key);
    if (existing) {
      existing.refs += 1;
      existing.lastUsed = Date.now();
      return existing.url;
    }
    const url = this.createUrl(blob);
    this.entries.set(key, { url, refs: 1, lastUsed: Date.now() });
    return url;
  }

  acquireExisting(key: string): string | null {
    const existing = this.entries.get(key);
    if (!existing) return null;
    existing.refs += 1;
    existing.lastUsed = Date.now();
    return existing.url;
  }

  release(key: string, url?: string): void {
    if (url) {
      const existing = this.entries.get(key);
      if (existing && existing.url === url) {
        existing.refs = Math.max(0, existing.refs - 1);
        existing.lastUsed = Date.now();
        return;
      }
      for (let i = this.retired.length - 1; i >= 0; i--) {
        const r = this.retired[i];
        if (r.key !== key || r.url !== url) continue;
        r.refs = Math.max(0, r.refs - 1);
        if (r.refs === 0) {
          this.retired.splice(i, 1);
          try {
            this.revokeUrl(r.url);
          } catch {
            // Ignore
          }
        }
        return;
      }
    }
    const existing = this.entries.get(key);
    if (existing) {
      existing.refs = Math.max(0, existing.refs - 1);
      existing.lastUsed = Date.now();
      return;
    }
    // Also decrement refcount on any retired entry for this key and revoke once unused
    for (let i = this.retired.length - 1; i >= 0; i--) {
      const r = this.retired[i];
      if (r.key !== key) continue;
      r.refs = Math.max(0, r.refs - 1);
      if (r.refs === 0) {
        this.retired.splice(i, 1);
        try {
          this.revokeUrl(r.url);
        } catch {
          // Ignore
        }
      }
      break;
    }
  }

  /**
   * Detaches a live entry when its backing file is overwritten at the same key.
   * If no element holds it (refs === 0), revokes immediately; otherwise defers
   * revocation until its remaining refs drop to 0 (or explicit revokeAll/force invalidate).
   */
  detach(key: string): boolean {
    const existing = this.entries.get(key);
    if (!existing) return false;
    this.entries.delete(key);
    if (existing.refs <= 0) {
      try {
        this.revokeUrl(existing.url);
      } catch {
        // Ignore
      }
      return true;
    }
    this.retired.push({ key, url: existing.url, refs: existing.refs });
    return false;
  }

  invalidate(key: string, force = false): boolean {
    let didSomething = false;
    const existing = this.entries.get(key);
    if (existing && (force || existing.refs === 0)) {
      this.entries.delete(key);
      try {
        this.revokeUrl(existing.url);
      } catch {
        // Ignore double-revoke or torn-down window errors
      }
      didSomething = true;
    }
    if (force) {
      for (let i = this.retired.length - 1; i >= 0; i--) {
        if (this.retired[i].key === key) {
          const [r] = this.retired.splice(i, 1);
          try {
            this.revokeUrl(r.url);
          } catch {
            // Ignore
          }
          didSomething = true;
        }
      }
    }
    return didSomething;
  }

  revokeUnused(keepKeys?: Set<string>): number {
    let revoked = 0;
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (entry.refs > 0) continue;
      if (keepKeys?.has(key)) continue;
      this.entries.delete(key);
      try {
        this.revokeUrl(entry.url);
      } catch {
        // Ignore
      }
      revoked += 1;
    }
    for (let i = this.retired.length - 1; i >= 0; i--) {
      if (this.retired[i].refs <= 0) {
        const [r] = this.retired.splice(i, 1);
        try {
          this.revokeUrl(r.url);
        } catch {
          // Ignore
        }
        revoked += 1;
      }
    }
    return revoked;
  }

  revokeAll(): number {
    let count = this.entries.size + this.retired.length;
    for (const entry of this.entries.values()) {
      try {
        this.revokeUrl(entry.url);
      } catch {
        // Ignore
      }
    }
    this.entries.clear();
    for (const r of this.retired) {
      try {
        this.revokeUrl(r.url);
      } catch {
        // Ignore
      }
    }
    this.retired = [];
    return count;
  }
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

function idbTxDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;
function openBrowserDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(BLOB_STORE)) {
        db.createObjectStore(BLOB_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error("Failed to open IndexedDB"));
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error("IndexedDB blocked"));
    };
  });
  return dbPromise;
}

function createBrowserOpfsAdapter(): LocalMediaOpfsAdapter | null {
  if (
    typeof navigator === "undefined" ||
    !navigator.storage ||
    typeof navigator.storage.getDirectory !== "function"
  ) {
    return null;
  }

  let dirPromise: Promise<FileSystemDirectoryHandle> | null = null;
  const getDir = async (): Promise<FileSystemDirectoryHandle> => {
    if (!dirPromise) {
      dirPromise = navigator.storage
        .getDirectory()
        .then((root) => root.getDirectoryHandle(OPFS_DIR, { create: true }))
        .catch((err) => {
          dirPromise = null;
          throw err;
        });
    }
    return dirPromise;
  };

  return {
    write: async (opfsName: string, blob: Blob) => {
      const dir = await getDir();
      const handle = await dir.getFileHandle(opfsName, { create: true });
      if (typeof handle.createWritable !== "function") {
        // Older Safari / iOS WebKit exposes createSyncAccessHandle only in Workers.
        throw new Error("OPFS createWritable unavailable on main thread");
      }
      const writable = await handle.createWritable();
      try {
        if (typeof blob.stream === "function") {
          await blob.stream().pipeTo(writable);
        } else {
          await writable.write(blob);
          await writable.close();
        }
      } catch (err) {
        try {
          await writable.abort();
        } catch {
          // Ignore abort failure
        }
        throw err;
      }
    },
    read: async (opfsName: string) => {
      try {
        const dir = await getDir();
        const handle = await dir.getFileHandle(opfsName, { create: false });
        return await handle.getFile();
      } catch {
        return null;
      }
    },
    remove: async (opfsName: string) => {
      try {
        const dir = await getDir();
        await dir.removeEntry(opfsName);
      } catch {
        // Already absent
      }
    },
    clear: async () => {
      try {
        const root = await navigator.storage.getDirectory();
        await root.removeEntry(OPFS_DIR, { recursive: true });
        dirPromise = null;
      } catch {
        // Directory may not exist yet
      }
    },
  };
}

function createBrowserMetaAdapter(): LocalMediaMetaAdapter | null {
  if (typeof indexedDB === "undefined") return null;
  return {
    list: async () => {
      const db = await openBrowserDb();
      const tx = db.transaction(META_STORE, "readonly");
      const rows = await idbReq<LocalMediaMeta[]>(tx.objectStore(META_STORE).getAll());
      return Array.isArray(rows) ? rows : [];
    },
    get: async (key: string) => {
      const db = await openBrowserDb();
      const tx = db.transaction(META_STORE, "readonly");
      return (await idbReq<LocalMediaMeta | undefined>(tx.objectStore(META_STORE).get(key))) ?? null;
    },
    put: async (meta: LocalMediaMeta) => {
      const db = await openBrowserDb();
      const tx = db.transaction(META_STORE, "readwrite");
      tx.objectStore(META_STORE).put(meta);
      await idbTxDone(tx);
    },
    remove: async (key: string) => {
      const db = await openBrowserDb();
      const tx = db.transaction(META_STORE, "readwrite");
      tx.objectStore(META_STORE).delete(key);
      await idbTxDone(tx);
    },
    clear: async () => {
      const db = await openBrowserDb();
      const tx = db.transaction(META_STORE, "readwrite");
      tx.objectStore(META_STORE).clear();
      await idbTxDone(tx);
    },
  };
}

function createBrowserBlobAdapter(): LocalMediaBlobAdapter | null {
  if (typeof indexedDB === "undefined") return null;
  return {
    put: async (key: string, blob: Blob) => {
      const db = await openBrowserDb();
      const tx = db.transaction(BLOB_STORE, "readwrite");
      tx.objectStore(BLOB_STORE).put(blob, key);
      await idbTxDone(tx);
    },
    get: async (key: string) => {
      const db = await openBrowserDb();
      const tx = db.transaction(BLOB_STORE, "readonly");
      const res = await idbReq<Blob | undefined>(tx.objectStore(BLOB_STORE).get(key));
      return res instanceof Blob ? res : null;
    },
    remove: async (key: string) => {
      const db = await openBrowserDb();
      const tx = db.transaction(BLOB_STORE, "readwrite");
      tx.objectStore(BLOB_STORE).delete(key);
      await idbTxDone(tx);
    },
    clear: async () => {
      const db = await openBrowserDb();
      const tx = db.transaction(BLOB_STORE, "readwrite");
      tx.objectStore(BLOB_STORE).clear();
      await idbTxDone(tx);
    },
  };
}

export interface LocalMediaStore {
  isSupported: () => boolean;
  subscribe: (listener: () => void) => () => void;
  putMedia: (
    relPath: string,
    file: Blob,
    meta: {
      originalName: string;
      kind?: LocalMediaKind;
      mimeType?: string;
      sizeBytes?: number;
    }
  ) => Promise<LocalMediaMeta | null>;
  getMediaFile: (
    relPath: string,
    fingerprint?: LocalMediaFingerprint
  ) => Promise<{ meta: LocalMediaMeta; file: File } | null>;
  acquireLocalUrl: (
    relPath: string,
    fingerprint?: LocalMediaFingerprint
  ) => Promise<{ key: string; url: string; meta: LocalMediaMeta } | null>;
  peekLocalUrl: (key: string) => string | null;
  releaseLocalUrl: (key: string, url?: string) => void;
  invalidateLocalUrl: (key: string, force?: boolean) => boolean;
  revokeUnusedUrls: (keepKeys?: Set<string>) => number;
  relinkKey: (
    oldRelPath: string,
    newRelPath: string,
    fingerprint?: LocalMediaFingerprint
  ) => Promise<LocalMediaMeta | null>;
  listMedia: () => Promise<LocalMediaMeta[]>;
  getStats: () => Promise<LocalMediaStats>;
  removeMedia: (key: string) => Promise<boolean>;
  clearAll: () => Promise<number>;
}

function defaultAdapters(): LocalMediaStoreAdapters {
  const hasUrl = typeof URL !== "undefined" && typeof URL.createObjectURL === "function";
  return {
    opfs: createBrowserOpfsAdapter(),
    meta: createBrowserMetaAdapter(),
    idbBlobs: createBrowserBlobAdapter(),
    estimateQuota: async () => {
      try {
        if (typeof navigator === "undefined" || !navigator.storage?.estimate) return null;
        return await navigator.storage.estimate();
      } catch {
        return null;
      }
    },
    createObjectURL: hasUrl ? (b) => URL.createObjectURL(b) : () => "",
    revokeObjectURL: hasUrl ? (u) => URL.revokeObjectURL(u) : () => {},
  };
}

export function createLocalMediaStore(
  adapters?: Partial<LocalMediaStoreAdapters>
): LocalMediaStore {
  const resolved: LocalMediaStoreAdapters = {
    ...defaultAdapters(),
    ...(adapters ?? {}),
  };
  const urlCache = new BlobUrlCache(resolved.createObjectURL, resolved.revokeObjectURL);
  const metaByKey = new Map<string, LocalMediaMeta>();
  const listeners = new Set<() => void>();
  let opfsWriteDisabled = false;

  const emit = () => {
    listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore subscriber errors
      }
    });
  };

  const isSupported = () =>
    Boolean(resolved.meta && (resolved.opfs || resolved.idbBlobs));

  const safeList = async (): Promise<LocalMediaMeta[]> => {
    if (!resolved.meta) return [];
    try {
      const items = await resolved.meta.list();
      return [...items].sort((a, b) => b.storedAt - a.storedAt);
    } catch {
      return [];
    }
  };

  const removeBackingOnly = async (meta: LocalMediaMeta) => {
    if (meta.backend === "opfs" && resolved.opfs && meta.opfsName) {
      await resolved.opfs.remove(meta.opfsName).catch(() => {});
    } else if (meta.backend === "indexeddb" && resolved.idbBlobs) {
      await resolved.idbBlobs.remove(meta.key).catch(() => {});
    }
  };

  const evictUnreferencedForSpace = async (neededBytes: number, keepKey: string): Promise<number> => {
    const items = await safeList();
    // Oldest storedAt first (LRU eviction of unreferenced local copies)
    const candidates = items
      .filter((it) => it.key !== keepKey && urlCache.getRefCount(it.key) === 0)
      .sort((a, b) => a.storedAt - b.storedAt);
    let freed = 0;
    for (const it of candidates) {
      if (freed >= neededBytes) break;
      await removeBackingOnly(it);
      await resolved.meta?.remove(it.key).catch(() => {});
      metaByKey.delete(it.key);
      urlCache.invalidate(it.key, true);
      freed += Math.max(0, it.sizeBytes || 0);
    }
    return freed;
  };

  const putMedia: LocalMediaStore["putMedia"] = async (relPath, file, input) => {
    if (!isSupported() || !resolved.meta) return null;
    const cleanPath = normalizeRelPath(relPath);
    if (!cleanPath) return null;
    const sizeBytes = input.sizeBytes && input.sizeBytes > 0 ? input.sizeBytes : file.size;
    if (sizeBytes <= 0) return null;

    const key = normalizeLocalKey(cleanPath);
    const estimate = await resolved.estimateQuota().catch(() => null);
    if (!checkStorageQuota(estimate, sizeBytes).allowed) {
      // Attempt LRU eviction of unreferenced entries to make room before giving up
      const freed = await evictUnreferencedForSpace(sizeBytes, key);
      if (freed > 0) emit();
      const recheck = await resolved.estimateQuota().catch(() => null);
      if (!checkStorageQuota(recheck, sizeBytes).allowed) {
        return null;
      }
    }
    const resolvedName = resolveUploadFileName(input.originalName || "", cleanPath);
    const kind = input.kind ?? inferLocalMediaKind(resolvedName, input.mimeType || file.type);
    const mimeType = inferMimeType(resolvedName, input.mimeType || file.type, kind);
    const opfsName = buildOpfsFileName(key);

    // Avoid losing existing aliases when overwriting the same logical path.
    const existing = await resolved.meta.get(key).catch(() => null);

    let backend: LocalMediaBackend | null = null;
    if (resolved.opfs && !opfsWriteDisabled) {
      try {
        await resolved.opfs.write(opfsName, file);
        backend = "opfs";
      } catch (err) {
        await resolved.opfs.remove(opfsName).catch(() => {});
        // Never shove the same huge file into IndexedDB on QuotaExceededError (risks Safari/WebKit OOM).
        if (isQuotaError(err)) {
          return null;
        }
        // Only disable OPFS permanently when main-thread OPFS writes are genuinely unsupported.
        if (isPermanentOpfsError(err)) {
          opfsWriteDisabled = true;
        }
      }
    }
    if (!backend && resolved.idbBlobs) {
      try {
        await resolved.idbBlobs.put(key, file);
        backend = "indexeddb";
      } catch {
        return null;
      }
    }
    if (!backend) return null;

    const aliases = Array.from(new Set([...(existing?.aliases ?? []), existing?.relPath ?? ""]))
      .filter((p) => p && normalizeRelPath(p).toLowerCase() !== cleanPath.toLowerCase());

    const record: LocalMediaMeta = {
      key,
      relPath: cleanPath,
      aliases: aliases.length > 0 ? aliases : undefined,
      originalName: resolvedName,
      sizeBytes,
      mimeType,
      kind,
      storedAt: Date.now(),
      backend,
      opfsName: backend === "opfs" ? opfsName : undefined,
    };

    try {
      await resolved.meta.put(record);
      metaByKey.set(record.key, record);
    } catch {
      await removeBackingOnly(record);
      return null;
    }

    // If backing bytes or metadata changed at this exact key, detach any old URL so new callers
    // receive a fresh blob: URL while active mounted elements keep playing safely until unmounted.
    if (
      existing &&
      (existing.sizeBytes !== record.sizeBytes ||
        existing.mimeType !== record.mimeType ||
        existing.originalName !== record.originalName ||
        existing.backend !== record.backend ||
        existing.storedAt !== record.storedAt)
    ) {
      urlCache.detach(key);
    }
    if (existing && existing.backend !== record.backend) {
      await removeBackingOnly(existing);
    }
    emit();
    return record;
  };

  const toTypedFile = (raw: Blob, meta: LocalMediaMeta): File => {
    const safeName = resolveUploadFileName(meta.originalName, meta.relPath);
    const safeMime = inferMimeType(safeName, meta.mimeType || raw.type, meta.kind);
    if (raw instanceof File && raw.name === safeName && raw.type === safeMime) {
      return raw;
    }
    return new File([raw], safeName, {
      type: safeMime,
      lastModified: meta.storedAt,
    });
  };

  const readFileForMeta = async (meta: LocalMediaMeta): Promise<{ meta: LocalMediaMeta; file: File } | null> => {
    try {
      if (meta.backend === "opfs" && resolved.opfs && meta.opfsName) {
        const raw = await resolved.opfs.read(meta.opfsName);
        if (raw) return { meta, file: toTypedFile(raw, meta) };
      } else if (meta.backend === "indexeddb" && resolved.idbBlobs) {
        const blob = await resolved.idbBlobs.get(meta.key);
        if (blob) return { meta, file: toTypedFile(blob, meta) };
      }
    } catch {
      return null;
    }

    // Backing file was evicted by the browser: clean up stale metadata silently.
    await resolved.meta?.remove(meta.key).catch(() => {});
    urlCache.invalidate(meta.key, false);
    emit();
    return null;
  };

  const getMediaFile: LocalMediaStore["getMediaFile"] = async (relPath, fingerprint) => {
    if (!isSupported() || !resolved.meta) return null;
    const index = await safeList();
    const meta = findMatchingMeta(index, relPath, fingerprint);
    if (!meta) return null;
    return readFileForMeta(meta);
  };

  const acquireLocalUrl: LocalMediaStore["acquireLocalUrl"] = async (relPath, fingerprint) => {
    if (!isSupported()) return null;
    const cleanPath = normalizeRelPath(relPath);
    if (!cleanPath) return null;
    // True fast path: hit in-memory URL + metadata cache directly without scanning IndexedDB getAll()
    const exactKey = normalizeLocalKey(cleanPath);
    const cachedMeta = metaByKey.get(exactKey);
    if (
      cachedMeta &&
      sizesCompatible(fingerprint?.sizeBytes, cachedMeta.sizeBytes) &&
      kindsCompatible(fingerprint?.kind, cachedMeta.kind)
    ) {
      const hitUrl = urlCache.acquireExisting(exactKey);
      if (hitUrl) {
        return { key: exactKey, url: hitUrl, meta: cachedMeta };
      }
    }
    const index = await safeList();
    const meta = findMatchingMeta(index, cleanPath, fingerprint);
    if (!meta) return null;
    metaByKey.set(meta.key, meta);
    const cachedUrl = urlCache.acquireExisting(meta.key);
    if (cachedUrl) {
      return { key: meta.key, url: cachedUrl, meta };
    }
    const loaded = await readFileForMeta(meta);
    if (!loaded) return null;
    const url = urlCache.acquire(loaded.meta.key, loaded.file);
    if (!url) return null;
    return { key: loaded.meta.key, url, meta: loaded.meta };
  };

  const relinkKey: LocalMediaStore["relinkKey"] = async (oldRelPath, newRelPath, fingerprint) => {
    if (!isSupported() || !resolved.meta) return null;
    const normOld = normalizeRelPath(oldRelPath);
    const normNew = normalizeRelPath(newRelPath);
    if (!normNew) return null;
    const index = await safeList();
    const match = findMatchingMeta(index, normOld, fingerprint);
    if (!match) return null;
    const aliasSet = new Set([
      ...(match.aliases ?? []),
      match.relPath,
      normOld,
    ].map((p) => normalizeRelPath(p)).filter(Boolean));
    aliasSet.delete(normNew);
    const updated: LocalMediaMeta = {
      ...match,
      relPath: normNew,
      aliases: aliasSet.size > 0 ? Array.from(aliasSet) : undefined,
      storedAt: Date.now(),
    };
    try {
      await resolved.meta.put(updated);
      metaByKey.set(updated.key, updated);
      emit();
      return updated;
    } catch {
      return null;
    }
  };

  const getStats: LocalMediaStore["getStats"] = async () => {
    const items = await safeList();
    const estimate = await resolved.estimateQuota().catch(() => null);
    let totalBytes = 0;
    let hasOpfs = false;
    let hasIdb = false;
    for (const it of items) {
      totalBytes += Math.max(0, it.sizeBytes || 0);
      if (it.backend === "opfs") hasOpfs = true;
      if (it.backend === "indexeddb") hasIdb = true;
    }
    const backend: LocalMediaStats["backend"] =
      hasOpfs && hasIdb ? "mixed" : hasOpfs ? "opfs" : hasIdb ? "indexeddb" : "none";
    return {
      totalBytes,
      count: items.length,
      backend,
      quotaBytes: typeof estimate?.quota === "number" ? estimate.quota : null,
      usageBytes: typeof estimate?.usage === "number" ? estimate.usage : null,
      items,
    };
  };

  const removeMedia: LocalMediaStore["removeMedia"] = async (key) => {
    if (!resolved.meta) return false;
    const meta = await resolved.meta.get(key).catch(() => null);
    if (!meta) return false;
    await removeBackingOnly(meta);
    await resolved.meta.remove(key).catch(() => {});
    metaByKey.delete(key);
    urlCache.invalidate(key, true);
    emit();
    return true;
  };

  const clearAll: LocalMediaStore["clearAll"] = async () => {
    const items = await safeList();
    const freed = items.reduce((acc, it) => acc + Math.max(0, it.sizeBytes || 0), 0);
    await Promise.all([
      resolved.opfs?.clear().catch(() => {}),
      resolved.idbBlobs?.clear().catch(() => {}),
      resolved.meta?.clear().catch(() => {}),
    ]);
    metaByKey.clear();
    urlCache.revokeAll();
    emit();
    return freed;
  };

  return {
    isSupported,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    putMedia,
    getMediaFile,
    acquireLocalUrl,
    peekLocalUrl: (k) => urlCache.peek(k),
    releaseLocalUrl: (k, url) => urlCache.release(k, url),
    invalidateLocalUrl: (k, force) => urlCache.invalidate(k, force),
    revokeUnusedUrls: (keepKeys) => urlCache.revokeUnused(keepKeys),
    relinkKey,
    listMedia: safeList,
    getStats,
    removeMedia,
    clearAll,
  };
}

export const localMediaStore = createLocalMediaStore();

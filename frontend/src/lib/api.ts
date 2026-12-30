import type {
  ActionResult,
  EditSegment,
  SubtitleCue,
  VideoInfo,
} from "../types/system";
import type {
  ExportEncoderInfo,
  StudioExportResult,
  StudioProject,
} from "../types/studio";
import { getApiBase, registerSessionInitializer, triggerBrowserDownload } from "./tauriWindow";
import {
  inferLocalMediaKind,
  inferMimeType,
  localMediaStore,
  resolveUploadFileName,
  type LocalMediaFingerprint,
  type LocalMediaKind,
  type LocalMediaStore,
} from "./localMediaStore";

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const fullUrl = url.startsWith("/api/") ? `${getApiBase()}${url}` : url;
  const res = await fetch(fullUrl, {
    credentials: "same-origin",
    ...init,
    headers: {
      ...(init?.body instanceof FormData || init?.body instanceof Uint8Array
        ? {}
        : { "Content-Type": "application/json" }),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(text || `Error HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

const ACCEPT_MAP: Record<"video" | "audio" | "image" | "srt" | "lut", string> = {
  video: "video/*,.mp4,.mov,.mkv,.webm,.avi,.m4v,.3gp",
  audio: "audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus",
  image: "image/*,.png,.jpg,.jpeg,.webp,.gif,.bmp,.heic,.heif",
  srt: ".srt,.vtt,text/plain",
  lut: ".cube",
};

export interface UploadedMediaItem {
  path: string;
  url: string;
  name: string;
  originalName?: string;
  sizeBytes: number;
  kind: string;
  deduplicated?: boolean;
}

export interface HealthInfo {
  status: string;
  service: string;
  version: string;
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  ffmpegVersion: string | null;
  activeJob: string | null;
}

export interface SubtitleProgressPayload {
  stage: "extract" | "loading" | "vocal_sep" | "vad" | "asr" | "done" | string;
  label: string;
  detail?: string;
  percent: number;
  clipIndex: number;
  clipCount: number;
  stepCurrent?: number;
  stepTotal?: number;
  cuesFound?: number;
  etaSeconds?: number;
}

export interface SessionInfo {
  sessionId: string;
  usedBytes: number;
  maxSessionBytes: number;
  globalUsedBytes: number;
  maxGlobalBytes: number;
  freeDiskBytes: number | null;
  maxUploadBytes: number;
  ttlDays: number;
}

export interface ExportListItem {
  name: string;
  path: string;
  url: string;
  sizeBytes: number;
  modifiedAt: number;
}

let pendingUploadHandler: ((msg: string | null) => void) | null = null;
export function setUploadStatusHandler(fn: ((msg: string | null) => void) | null) {
  pendingUploadHandler = fn;
}

const syncInFlightByPath = new Map<string, Promise<UploadedMediaItem>>();

/** Persists a local copy into OPFS/IndexedDB asynchronously without ever blocking or breaking editor flows. */
export function cacheLocalMediaCopy(
  relPath: string,
  file: Blob,
  meta: { originalName: string; kind?: LocalMediaKind; mimeType?: string; sizeBytes?: number }
): Promise<boolean> {
  if (!relPath || relPath.startsWith("blob:") || relPath.startsWith("data:")) {
    return Promise.resolve(false);
  }
  return localMediaStore
    .putMedia(relPath, file, {
      originalName: meta.originalName,
      kind: meta.kind ?? inferLocalMediaKind(meta.originalName || relPath, meta.mimeType || file.type),
      mimeType: meta.mimeType || file.type,
      sizeBytes: meta.sizeBytes || file.size,
    })
    .then((saved) => Boolean(saved))
    .catch(() => false);
}

/**
 * Ensures a list of portable media paths exist on the server.
 * Any path missing on the server but present in localMediaStore (OPFS/IDB) is uploaded transparently
 * using the existing XHR upload progress banner and Phase B dedup.
 */
export async function syncLocalMediaPathsToServer(
  paths: string[],
  fingerprints?: Map<string, LocalMediaFingerprint>,
  deps?: {
    store?: Pick<LocalMediaStore, "getMediaFile" | "relinkKey">;
    checkFilesExist?: (paths: string[]) => Promise<string[]>;
    uploadFile?: (file: File) => Promise<UploadedMediaItem>;
  }
): Promise<{
  missingOnBoth: string[];
  failedUploads: string[];
  pathMap: Map<string, string>;
  uploadedCount: number;
}> {
  const uniquePaths = Array.from(new Set(paths.filter((p) => p && p.trim() && !p.startsWith("blob:"))));
  const pathMap = new Map<string, string>();
  const missingOnBoth: string[] = [];
  const failedUploads: string[] = [];
  if (uniquePaths.length === 0) {
    return { missingOnBoth, failedUploads, pathMap, uploadedCount: 0 };
  }

  const store = deps?.store ?? localMediaStore;
  const checkExists = deps?.checkFilesExist ?? api.checkFilesExist;
  const uploadFn = deps?.uploadFile ?? uploadFileToServer;

  const existing = await checkExists(uniquePaths).catch(() => null);
  if (!existing) {
    // If server check itself failed, let caller handle the network error downstream.
    return { missingOnBoth, failedUploads, pathMap, uploadedCount: 0 };
  }
  const existingSet = new Set(existing);
  const missingOnServer = uniquePaths.filter((p) => !existingSet.has(p));
  if (missingOnServer.length === 0) {
    return { missingOnBoth, failedUploads, pathMap, uploadedCount: 0 };
  }

  let uploadedCount = 0;
  for (const relPath of missingOnServer) {
    const fp = fingerprints?.get(relPath);
    const localHit = await store.getMediaFile(relPath, fp).catch(() => null);
    if (!localHit) {
      missingOnBoth.push(relPath);
      continue;
    }

    const safeName = resolveUploadFileName(localHit.file.name || localHit.meta.originalName, relPath);
    const safeMime = inferMimeType(safeName, localHit.file.type || localHit.meta.mimeType, localHit.meta.kind);
    const uploadFile =
      localHit.file.name === safeName && localHit.file.type === safeMime
        ? localHit.file
        : new File([localHit.file], safeName, {
            type: safeMime,
            lastModified: localHit.meta.storedAt,
          });

    let req = deps?.uploadFile ? undefined : syncInFlightByPath.get(relPath);
    if (!req) {
      req = uploadFn(uploadFile).finally(() => {
        if (!deps?.uploadFile) syncInFlightByPath.delete(relPath);
      });
      if (!deps?.uploadFile) syncInFlightByPath.set(relPath, req);
    }
    try {
      const uploaded = await req;
      uploadedCount += 1;
      if (uploaded.path && uploaded.path !== relPath) {
        pathMap.set(relPath, uploaded.path);
        await store.relinkKey(relPath, uploaded.path, fp).catch(() => {});
      }
    } catch {
      failedUploads.push(relPath);
    }
  }

  return { missingOnBoth, failedUploads, pathMap, uploadedCount };
}

export async function uploadFileToServer(file: File): Promise<UploadedMediaItem> {
  pendingUploadHandler?.(`Subiendo ${file.name}… 0%`);
  try {
    const res = await new Promise<UploadedMediaItem>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const form = new FormData();
      form.append("file", file, file.name);
      xhr.open("POST", `${getApiBase()}/api/media/upload`);
      xhr.withCredentials = true;
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
          pendingUploadHandler?.(`Subiendo ${file.name}… ${pct}%`);
        }
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText) as UploadedMediaItem);
          } catch {
            reject(new Error("Respuesta inválida del servidor al subir el archivo."));
          }
        } else {
          reject(new Error(xhr.responseText || `Error HTTP ${xhr.status}`));
        }
      };
      xhr.onerror = () => reject(new Error("Error de red al subir el archivo."));
      xhr.onabort = () => reject(new Error("Subida cancelada."));
      xhr.send(form);
    });
    return {
      ...res,
      originalName: res.originalName || file.name,
      sizeBytes: res.sizeBytes || file.size,
    };
  } finally {
    pendingUploadHandler?.(null);
  }
}

export function pickLocalMediaFile(
  kind: "video" | "audio" | "image" | "srt" | "lut"
): Promise<File | null> {
  return pickLocalFile(ACCEPT_MAP[kind]);
}

function pickLocalFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.style.display = "none";
    let settled = false;
    const finish = (file: File | null) => {
      if (settled) return;
      settled = true;
      input.removeEventListener("cancel", onCancel);
      input.removeEventListener("change", onChange);
      if (input.parentNode) input.parentNode.removeChild(input);
      resolve(file);
    };
    const onCancel = () => finish(null);
    const onChange = () => finish(input.files?.[0] ?? null);
    input.addEventListener("cancel", onCancel);
    input.addEventListener("change", onChange);
    document.body.appendChild(input);
    input.click();
  });
}

let lastExportsListCache: ExportListItem[] = [];
export function getCachedExports(): ExportListItem[] {
  return lastExportsListCache;
}

let sessionInitPromise: Promise<SessionInfo> | null = null;

export const api = {
  // System / DORY backend
  getHealth: () => reqJson<HealthInfo>("/api/health"),
  getSessionInfo: () => reqJson<SessionInfo>("/api/session"),
  ensureSession: () => {
    if (!sessionInitPromise) {
      sessionInitPromise = reqJson<SessionInfo>("/api/session").catch((err) => {
        sessionInitPromise = null;
        throw err;
      });
    }
    return sessionInitPromise;
  },
  listUploadedMedia: () => reqJson<UploadedMediaItem[]>("/api/media/list"),
  deleteUploadedMedia: (path: string) =>
    reqJson<{ ok: boolean }>("/api/media/delete", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  listExports: async () => {
    const list = await reqJson<ExportListItem[]>("/api/exports");
    const base = getApiBase();
    const mapped = base ? list.map((it) => ({ ...it, url: `${base}${it.url}` })) : list;
    lastExportsListCache = mapped;
    return mapped;
  },
  deleteExport: (path: string) =>
    reqJson<{ ok: boolean }>("/api/exports/delete", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),

  // Studio Core APIs (wired 1:1 to DORY Rust Axum backend)
  listSystemFonts: () => reqJson<string[]>("/api/fonts"),
  pickMediaFile: async (kind: "video" | "audio" | "image" | "srt" | "lut"): Promise<string | null> => {
    const file = await pickLocalFile(ACCEPT_MAP[kind]);
    if (!file) return null;
    const uploaded = await uploadFileToServer(file);
    return uploaded.path;
  },
  probeVideoInfo: (path: string) =>
    reqJson<VideoInfo>("/api/media/probe", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  checkWhisperAvailable: async () => {
    const st = await reqJson<{ hasWhisper: boolean }>("/api/studio/ai/status");
    return Boolean(st.hasWhisper);
  },
  checkOpencvAvailable: async () => {
    const st = await reqJson<{ hasOpencv: boolean }>("/api/studio/ai/status");
    return Boolean(st.hasOpencv);
  },
  importSrtFile: (path: string) =>
    reqJson<SubtitleCue[]>("/api/studio/srt/import", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  exportSrtFile: async (
    cues: SubtitleCue[],
    _askPath = true,
    suggestedName?: string | null,
    _outputDir?: string | null
  ): Promise<ActionResult> => {
    const res = await reqJson<{ ok: boolean; message: string; path: string }>(
      "/api/studio/srt/export",
      {
        method: "POST",
        body: JSON.stringify({ cues, suggestedName: suggestedName ?? null }),
      }
    );
    if (res.path) {
      triggerBrowserDownload(res.path, `${suggestedName || "Dory_Subtitulos"}.srt`);
    }
    return { ok: res.ok, message: res.message };
  },
  exportTranscriptTxt: async (
    text: string,
    suggestedName?: string | null
  ): Promise<ActionResult> => {
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${suggestedName || "Dory_Guion"}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return { ok: true, message: "Guion descargado correctamente." };
  },
  detectSilenceSmart: (opts: {
    path: string;
    trimStart: number;
    trimEnd: number;
    noiseDb?: number;
    minSilence?: number;
    leadPad?: number;
    tailPad?: number;
    minKeep?: number;
    autoThreshold?: boolean;
    fps?: number;
  }) =>
    reqJson<{
      segments: EditSegment[];
      detectedDb: number;
      dynamicRangeDb: number;
      flatAudioWarning: string | null;
    }>("/api/studio/silence-smart", {
      method: "POST",
      body: JSON.stringify(opts),
    }),
  openEditorWindow: async () => {},
  openRecorderWindow: async () => {},
  openPath: async (path: string) => {
    if (path) triggerBrowserDownload(path);
  },
  openExportsFolder: async () => {
    // Use cached URL synchronously when available to avoid iOS/Android popup blockers after await
    const cached = lastExportsListCache[0];
    if (cached) {
      triggerBrowserDownload(cached.path, cached.name);
      return;
    }
    const list = await api.listExports();
    if (list[0]) {
      triggerBrowserDownload(list[0].path, list[0].name);
    }
  },
  exportStudioProject: async (project: StudioProject): Promise<StudioExportResult> => {
    const res = await reqJson<StudioExportResult>("/api/studio/export/video", {
      method: "POST",
      body: JSON.stringify({ project }),
    });
    if (res.path) {
      triggerBrowserDownload(res.path, res.name);
    }
    return res;
  },
  exportStudioGif: async (project: StudioProject): Promise<StudioExportResult> => {
    const res = await reqJson<StudioExportResult>("/api/studio/export/gif", {
      method: "POST",
      body: JSON.stringify({ project }),
    });
    if (res.path) {
      triggerBrowserDownload(res.path, res.name);
    }
    return res;
  },
  exportStudioAudio: async (
    project: StudioProject,
    format: "mp3" | "m4a" | "wav" | "flac"
  ): Promise<StudioExportResult> => {
    const res = await reqJson<StudioExportResult>("/api/studio/export/audio", {
      method: "POST",
      body: JSON.stringify({ project, format }),
    });
    if (res.path) {
      triggerBrowserDownload(res.path, res.name);
    }
    return res;
  },
  exportStudioThumbnail: async (
    project: StudioProject,
    timeSec: number
  ): Promise<StudioExportResult> => {
    const res = await reqJson<StudioExportResult>("/api/studio/export/thumbnail", {
      method: "POST",
      body: JSON.stringify({ project, timeSec }),
    });
    if (res.path) {
      triggerBrowserDownload(res.path, res.name);
    }
    return res;
  },
  loadLutCube: (path: string) =>
    reqJson<{
      size: number;
      data: number[];
      domainMin: [number, number, number];
      domainMax: [number, number, number];
    }>("/api/studio/lut", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  extractReversedAudio: (path: string, sourceStart: number, sourceDuration: number) =>
    reqJson<string>("/api/studio/reverse-audio", {
      method: "POST",
      body: JSON.stringify({ path, sourceStart, sourceDuration }),
    }),
  getExportEncoderInfo: () => reqJson<ExportEncoderInfo>("/api/studio/encoder-info"),
  saveStudioProjectFile: (
    json: string,
    currentPath?: string | null,
    suggestedName?: string | null
  ) =>
    reqJson<string>("/api/studio/projects/save", {
      method: "POST",
      body: JSON.stringify({
        json,
        currentPath: currentPath ?? null,
        suggestedName: suggestedName ?? null,
      }),
    }),
  openStudioProjectFile: async (): Promise<{ path: string; json: string } | null> => {
    const file = await pickLocalFile(".json,.dory.json");
    if (!file) return null;
    const json = await file.text();
    const savedPath = await api.saveStudioProjectFile(
      json,
      null,
      file.name.replace(/\.dory\.json$|\.json$/i, "")
    );
    return { path: savedPath, json };
  },
  openStudioProjectPath: (path: string) =>
    reqJson<string>("/api/studio/projects/open", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  writeStudioAutosave: async (json: string) => {
    await reqJson("/api/studio/projects/autosave", {
      method: "POST",
      body: JSON.stringify({ json }),
    });
  },
  readStudioAutosave: () => reqJson<string | null>("/api/studio/projects/autosave"),
  clearStudioAutosave: async () => {
    await reqJson("/api/studio/projects/autosave", { method: "DELETE" });
  },
  listRecentStudioProjects: () =>
    reqJson<{ path: string; name: string; updatedAt: number }[]>(
      "/api/studio/projects/recents"
    ),
  recordRecentStudioProject: (path: string, name: string) =>
    reqJson<{ path: string; name: string; updatedAt: number }[]>(
      "/api/studio/projects/recents",
      {
        method: "POST",
        body: JSON.stringify({ path, name }),
      }
    ),
  checkFilesExist: (paths: string[]) =>
    reqJson<string[]>("/api/media/exists", {
      method: "POST",
      body: JSON.stringify({ paths }),
    }),
  cancelHeavyJob: async () => {
    const res = await reqJson<{ cancelled: boolean; message: string | null }>(
      "/api/job/cancel",
      { method: "POST" }
    );
    return res.message;
  },
  takePendingOpenProject: async () => null,
  openWindowsPrivacySettings: async (_page?: "microphone" | "webcam" | "sound") => {},
  openLogsFolder: async () => {},
  getAuraCacheStats: () =>
    reqJson<{
      totalBytes: number;
      buckets: { id: string; label: string; bytes: number; files: number; path: string }[];
    }>("/api/cache"),
  clearAuraCache: async (ids: string[]) => {
    const res = await reqJson<{ freedBytes: number }>("/api/cache/clear", {
      method: "POST",
      body: JSON.stringify({ ids }),
    });
    return res.freedBytes;
  },
  getPythonRuntimeInfo: async () => {
    const st = await reqJson<{
      venvReady: boolean;
      venvPath: string;
      hasWhisper: boolean;
      hasOpencv: boolean;
      hasOnnxruntime: boolean;
      usingIsolatedVenv: boolean;
    }>("/api/studio/ai/status");
    return {
      venvReady: Boolean(st.venvReady),
      venvPath: st.venvPath || "",
      pythonVersion: "Python 3 (Docker)",
      hasWhisper: Boolean(st.hasWhisper),
      hasOpencv: Boolean(st.hasOpencv),
      hasOnnxruntime: Boolean(st.hasOnnxruntime),
      usingIsolatedVenv: Boolean(st.usingIsolatedVenv),
    };
  },
  getFileMtime: (path: string) =>
    reqJson<number>("/api/media/mtime", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  generatePreviewProxy: (path: string) =>
    reqJson<string>("/api/studio/proxy", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  lookupPreviewProxies: (paths: string[]) =>
    reqJson<Record<string, string>>("/api/studio/proxies/lookup", {
      method: "POST",
      body: JSON.stringify({ paths }),
    }),
  detectSceneCuts: (
    path: string,
    sourceStart?: number,
    sourceDuration?: number,
    threshold?: number
  ) =>
    reqJson<number[]>("/api/studio/scene-cuts", {
      method: "POST",
      body: JSON.stringify({ path, sourceStart, sourceDuration, threshold }),
    }),
  extractWaveform: (path: string, samples?: number) =>
    reqJson<number[]>("/api/studio/waveform", {
      method: "POST",
      body: JSON.stringify({ path, samples }),
    }),
  extractFilmstrip: (path: string, duration: number, count?: number) =>
    reqJson<string[]>("/api/studio/filmstrip", {
      method: "POST",
      body: JSON.stringify({ path, duration, count }),
    }),
  extractFreezeFrame: (path: string, timeSec: number) =>
    reqJson<string>("/api/studio/freeze-frame", {
      method: "POST",
      body: JSON.stringify({ path, timeSec }),
    }),
  saveVoiceoverFile: async (bytes: Uint8Array, mimeType?: string): Promise<string> => {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const ext = mimeType?.includes("mp4") || mimeType?.includes("aac")
      ? "m4a"
      : mimeType?.includes("ogg")
        ? "ogg"
        : mimeType?.includes("wav")
          ? "wav"
          : "webm";
    const res = await fetch(`${getApiBase()}/api/media/voiceover`, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": mimeType || "application/octet-stream",
        "X-File-Ext": ext,
      },
      body: copy,
    });
    if (!res.ok) throw new Error(await res.text());
    const data = (await res.json()) as { path: string };
    return data.path;
  },
  detectBeats: (path: string, sourceStart?: number, sourceDuration?: number) =>
    reqJson<number[]>("/api/studio/beats", {
      method: "POST",
      body: JSON.stringify({ path, sourceStart, sourceDuration }),
    }),
  detectHookWindow: (
    path: string,
    sourceStart: number,
    sourceDuration: number,
    windowSec?: number
  ) =>
    reqJson<{ startOffset: number; endOffset: number; score: number }>(
      "/api/studio/hook-window",
      {
        method: "POST",
        body: JSON.stringify({ path, sourceStart, sourceDuration, windowSec }),
      }
    ),
  generateSfxAsset: (
    kind: "whoosh" | "pop" | "click" | "bass-hit" | "riser" | "bleep"
  ) =>
    reqJson<{ path: string; duration: number; label: string }>("/api/studio/sfx", {
      method: "POST",
      body: JSON.stringify({ kind }),
    }),
  generateAutoSubtitlesBatch: (
    clips: { id: string; path: string; sourceStart: number; sourceDuration: number }[],
    language = "es",
    maxWords?: number
  ) =>
    reqJson<{ id: string; cues: SubtitleCue[]; error: string | null }[]>(
      "/api/studio/subtitles/auto",
      {
        method: "POST",
        body: JSON.stringify({ clips, language, maxWords }),
      }
    ),
  autoReframeFaces: (
    path: string,
    sourceStart: number,
    sourceDuration: number,
    speed: number,
    opts?: {
      cropX?: number;
      cropY?: number;
      cropW?: number;
      cropH?: number;
      rotation?: number;
      flipH?: boolean;
    }
  ) =>
    reqJson<{ time: number; posX: number; posY: number; faceX: number; faceY: number }[]>(
      "/api/studio/reframe/faces",
      {
        method: "POST",
        body: JSON.stringify({
          path,
          sourceStart,
          sourceDuration,
          speed,
          cropX: opts?.cropX,
          cropY: opts?.cropY,
          cropW: opts?.cropW,
          cropH: opts?.cropH,
          rotation: opts?.rotation,
          flipH: opts?.flipH,
        }),
      }
    ),
  checkBgModelAvailable: async () => {
    const st = await reqJson<{ hasBgModel: boolean }>("/api/studio/ai/status");
    return Boolean(st.hasBgModel);
  },
  installOpencv: async (): Promise<ActionResult> => ({
    ok: true,
    message: "OpenCV ya está preinstalado en el servidor DORY.",
  }),
  installBgModel: async (): Promise<ActionResult> => ({
    ok: true,
    message: "El modelo U2Net ya está preinstalado en el servidor DORY.",
  }),
  removeClipBackground: (
    path: string,
    isImage: boolean,
    sourceStart: number,
    sourceDuration: number
  ) =>
    reqJson<{ maskPath: string; modeUsed: string; isImage: boolean }>(
      "/api/studio/bg/remove",
      {
        method: "POST",
        body: JSON.stringify({ path, isImage, sourceStart, sourceDuration }),
      }
    ),
};

registerSessionInitializer(() => api.ensureSession());

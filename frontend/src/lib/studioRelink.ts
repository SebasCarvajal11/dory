import type { UploadedMediaItem } from "./api";
import {
  fileBaseName,
  type StudioMediaFingerprint,
  type StudioProject,
} from "../types/studio";

export type RelinkAssetKind = "video" | "image" | "audio" | "lut";

export interface MissingMediaEntry {
  path: string;
  kind: RelinkAssetKind;
  name: string;
  clipCount: number;
  usages: string[];
  fingerprint?: StudioMediaFingerprint;
}

export interface RelinkCandidateMatch {
  item: UploadedMediaItem;
  score: number;
  reason: "exact" | "size" | "name" | null;
}

/** Normalizes a media filename by stripping directory, lowercasing, and removing a short trailing `_N` dedup suffix (1-3 digits). */
export function normalizeMediaFilename(raw: string): string {
  const base = fileBaseName(raw).trim().toLowerCase();
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return base;
  const stem = base.slice(0, dot).replace(/_\d{1,3}$/, "");
  const ext = base.slice(dot);
  return `${stem}${ext}`;
}

function filenamesMatch(a: string, b: string): boolean {
  const exactA = fileBaseName(a).trim().toLowerCase();
  const exactB = fileBaseName(b).trim().toLowerCase();
  if (!exactA || !exactB) return false;
  if (exactA === exactB) return true;
  // Allow one side to be a server-generated dedup copy (`foo_1.mp4` matching `foo.mp4`)
  // without treating camera sequences (`DSC_001.jpg` vs `DSC_002.jpg`) as identical.
  return (
    normalizeMediaFilename(exactA) === exactB ||
    normalizeMediaFilename(exactB) === exactA
  );
}

export function inferRelinkKindFromPath(path: string): RelinkAssetKind {
  const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
  if (ext === ".cube") return "lut";
  if ([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".heic", ".heif"].includes(ext)) return "image";
  if ([".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg", ".opus"].includes(ext)) return "audio";
  return "video";
}

function mergeBestFingerprint(
  prev: StudioMediaFingerprint | undefined,
  incoming: StudioMediaFingerprint | undefined
): StudioMediaFingerprint | undefined {
  if (!prev && !incoming) return undefined;
  const merged: StudioMediaFingerprint = {
    originalName: prev?.originalName || incoming?.originalName || undefined,
    sizeBytes:
      typeof prev?.sizeBytes === "number" && prev.sizeBytes > 0
        ? prev.sizeBytes
        : typeof incoming?.sizeBytes === "number" && incoming.sizeBytes > 0
          ? incoming.sizeBytes
          : undefined,
    durationSec:
      typeof prev?.durationSec === "number" && prev.durationSec > 0
        ? prev.durationSec
        : typeof incoming?.durationSec === "number" && incoming.durationSec > 0
          ? incoming.durationSec
          : undefined,
    width:
      typeof prev?.width === "number" && prev.width > 0
        ? prev.width
        : typeof incoming?.width === "number" && incoming.width > 0
          ? incoming.width
          : undefined,
    height:
      typeof prev?.height === "number" && prev.height > 0
        ? prev.height
        : typeof incoming?.height === "number" && incoming.height > 0
          ? incoming.height
          : undefined,
  };
  if (
    !merged.originalName &&
    merged.sizeBytes === undefined &&
    merged.durationSec === undefined &&
    merged.width === undefined &&
    merged.height === undefined
  ) {
    return undefined;
  }
  return merged;
}

export function buildMissingMediaEntries(
  project: StudioProject,
  missingPaths: Set<string>
): MissingMediaEntry[] {
  const map = new Map<string, MissingMediaEntry>();
  const ensure = (path: string, kind: RelinkAssetKind, name: string, fp?: StudioMediaFingerprint) => {
    const existing = map.get(path);
    if (existing) {
      existing.fingerprint = mergeBestFingerprint(existing.fingerprint, fp);
      if (!existing.name && name) existing.name = name;
      return existing;
    }
    const created: MissingMediaEntry = {
      path,
      kind,
      name: name || fileBaseName(path),
      clipCount: 0,
      usages: [],
      fingerprint: mergeBestFingerprint(undefined, fp),
    };
    map.set(path, created);
    return created;
  };

  for (const a of project.mediaBin ?? []) {
    if (!a.src || !missingPaths.has(a.src)) continue;
    ensure(a.src, a.kind, a.name, {
      originalName: a.fingerprint?.originalName ?? a.name,
      sizeBytes: a.fingerprint?.sizeBytes,
      durationSec: a.fingerprint?.durationSec ?? (a.kind !== "image" && a.duration > 0 ? a.duration : undefined),
      width: a.fingerprint?.width ?? a.width,
      height: a.fingerprint?.height ?? a.height,
    });
  }

  for (const c of project.clips) {
    if (!c.src || !missingPaths.has(c.src)) continue;
    const kind: RelinkAssetKind =
      c.kind === "audio" ? "audio" : c.kind === "image" ? "image" : "video";
    const entry = ensure(c.src, kind, c.name, {
      originalName: c.fingerprint?.originalName ?? c.name,
      sizeBytes: c.fingerprint?.sizeBytes,
      durationSec: c.fingerprint?.durationSec ?? (kind !== "image" && c.sourceDuration > 0 ? c.sourceDuration : undefined),
      width: c.fingerprint?.width ?? c.sourceWidth,
      height: c.fingerprint?.height ?? c.sourceHeight,
    });
    entry.clipCount += 1;
  }

  if (project.watermark?.enabled && project.watermark.path && missingPaths.has(project.watermark.path)) {
    const entry = ensure(project.watermark.path, "image", fileBaseName(project.watermark.path));
    if (!entry.usages.includes("Marca de agua")) entry.usages.push("Marca de agua");
  }

  if (project.lutPath && missingPaths.has(project.lutPath)) {
    const entry = ensure(project.lutPath, "lut", fileBaseName(project.lutPath));
    if (!entry.usages.includes("Filtro LUT")) entry.usages.push("Filtro LUT");
  }

  // Fallback for any other missing path (e.g., orphan mask path)
  for (const p of missingPaths) {
    if (!map.has(p)) {
      const isMask = project.clips.some((c) => c.bgMaskPath === p);
      if (isMask) continue; // Masks are regenerated or linked via their parent clip
      ensure(p, inferRelinkKindFromPath(p), fileBaseName(p));
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (b.clipCount !== a.clipCount) return b.clipCount - a.clipCount;
    return a.name.localeCompare(b.name);
  });
}

function isCandidateKindCompatible(entryKind: RelinkAssetKind, itemKind: string): boolean {
  return entryKind === itemKind;
}

export function scoreRelinkCandidate(
  entry: MissingMediaEntry,
  candidate: UploadedMediaItem
): RelinkCandidateMatch {
  if (!isCandidateKindCompatible(entry.kind, candidate.kind)) {
    return { item: candidate, score: 0, reason: null };
  }
  const fpSize = entry.fingerprint?.sizeBytes;
  const candSize = candidate.sizeBytes;
  const sizeMatches =
    typeof fpSize === "number" && fpSize > 0 && typeof candSize === "number" && candSize > 0 && fpSize === candSize;

  const entryNames = [
    entry.fingerprint?.originalName,
    entry.name,
    fileBaseName(entry.path),
  ].filter((s): s is string => Boolean(s && s.trim()));
  const candNames = [candidate.originalName, candidate.name].filter(
    (s): s is string => Boolean(s && s.trim())
  );

  const nameMatches = entryNames.some((en) =>
    candNames.some((cn) => filenamesMatch(en, cn))
  );

  if (sizeMatches && nameMatches) return { item: candidate, score: 100, reason: "exact" };
  if (sizeMatches) return { item: candidate, score: 80, reason: "size" };
  if (nameMatches) return { item: candidate, score: 60, reason: "name" };
  return { item: candidate, score: 0, reason: null };
}

export function rankRelinkCandidates(
  entry: MissingMediaEntry,
  sessionMedia: UploadedMediaItem[]
): RelinkCandidateMatch[] {
  return sessionMedia
    .filter((item) => isCandidateKindCompatible(entry.kind, item.kind))
    .map((item) => scoreRelinkCandidate(entry, item))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.item.name.localeCompare(b.item.name);
    });
}

export function findMatchingMissingEntry(
  fileName: string,
  sizeBytes: number,
  kind: RelinkAssetKind,
  missingEntries: MissingMediaEntry[]
): MissingMediaEntry | null {
  let best: MissingMediaEntry | null = null;
  let bestScore = 0;
  const fakeCandidate: UploadedMediaItem = {
    path: "",
    url: "",
    name: fileName,
    originalName: fileName,
    sizeBytes,
    kind,
  };
  for (const entry of missingEntries) {
    const match = scoreRelinkCandidate(entry, fakeCandidate);
    if (match.score >= 60 && match.score > bestScore) {
      bestScore = match.score;
      best = entry;
    }
  }
  return best;
}

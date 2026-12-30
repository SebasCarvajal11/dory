import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AUTOSAVE_KEY,
  AUTOSAVE_SID_KEY,
  doesMediaFingerprintMatch,
  loadAutosavedProject,
  readRecoverableLocalDraft,
  relinkMediaPath,
  sanitizeClip,
  sanitizeFingerprint,
  sanitizeProject,
} from "./studioPersistence";
import {
  buildMissingMediaEntries,
  findMatchingMissingEntry,
  normalizeMediaFilename,
  rankRelinkCandidates,
} from "./studioRelink";
import type { UploadedMediaItem } from "./api";
import type { StudioClip, StudioProject } from "../types/studio";

function makeClip(overrides: Partial<StudioClip> = {}): StudioClip {
  return sanitizeClip({
    id: "c1",
    trackId: "v1",
    kind: "video",
    name: "IMG_3639.mov",
    src: "uploads/IMG_3639.mov",
    timelineStart: 0,
    duration: 8,
    sourceStart: 2,
    sourceDuration: 20,
    sourceWidth: 1920,
    sourceHeight: 1080,
    speed: 1,
    hasEmbeddedAudio: true,
    ...overrides,
  });
}

describe("media fingerprint & relinkMediaPath", () => {
  it("sanitizes fingerprints and stays retrocompatible with legacy drafts without fingerprint", () => {
    expect(sanitizeFingerprint({ originalName: "  clip.mov ", sizeBytes: -5, width: 1920, height: 0 })).toEqual({
      originalName: "clip.mov",
      width: 1920,
    });
    expect(sanitizeFingerprint({ sizeBytes: NaN, durationSec: -1 })).toBeUndefined();

    const legacy = sanitizeClip({
      id: "legacy",
      kind: "video",
      name: "Versión 1.mov",
      src: "uploads/Version_1.mov",
      sourceDuration: 12.5,
      sourceWidth: 1080,
      sourceHeight: 1920,
    });
    expect(legacy.fingerprint).toEqual({
      originalName: "Versión 1.mov",
      durationSec: 12.5,
      width: 1080,
      height: 1920,
    });
  });

  it("preserves cuts, trims, keyframes, transitions, crop, audio and bgMask when fingerprint matches", () => {
    const proj = sanitizeProject({
      name: "Mi Video",
      tracks: [
        { id: "v1", label: "V1", kind: "video", muted: false, hidden: false, locked: false },
        { id: "s1", label: "S1", kind: "subtitle", muted: false, hidden: false, locked: false },
      ],
      mediaBin: [
        {
          src: "uploads/IMG_3639.mov",
          name: "IMG_3639.mov",
          kind: "video",
          duration: 20,
          width: 1920,
          height: 1080,
          hasAudio: true,
          fingerprint: {
            originalName: "IMG_3639.mov",
            sizeBytes: 50_000_000,
            durationSec: 20,
            width: 1920,
            height: 1080,
          },
        },
      ],
      clips: [
        makeClip({
          id: "v1-a",
          sourceStart: 3.5,
          duration: 6,
          cropX: 0.1,
          cropW: 0.8,
          transitionIn: "dissolve",
          volume: 0.75,
          keyframes: [{ id: "k1", time: 1, prop: "scale", value: 1.2, easing: "linear" }],
          bgMaskPath: "assets/bg/mask_1.webm",
          bgMaskSourceStart: 3.5,
          bgMaskSourceDuration: 6,
          fingerprint: {
            originalName: "IMG_3639.mov",
            sizeBytes: 50_000_000,
            durationSec: 20,
            width: 1920,
            height: 1080,
          },
        }),
        makeClip({ id: "sub1", trackId: "s1", kind: "subtitle", src: "", text: "Hola mundo", timelineStart: 1, duration: 2 }),
      ],
    } as Partial<StudioProject>);

    const updated = relinkMediaPath(proj, "uploads/IMG_3639.mov", {
      src: "uploads/IMG_3639_relinked.mov",
      name: "IMG_3639_relinked.mov",
      kind: "video",
      duration: 20,
      width: 1920,
      height: 1080,
      hasAudio: true,
      fingerprint: {
        originalName: "IMG_3639.mov",
        sizeBytes: 50_000_000,
        durationSec: 20,
        width: 1920,
        height: 1080,
      },
    });

    const relinked = updated.clips.find((c) => c.id === "v1-a")!;
    expect(relinked.src).toBe("uploads/IMG_3639_relinked.mov");
    expect(relinked.sourceStart).toBe(3.5);
    expect(relinked.duration).toBe(6);
    expect(relinked.cropX).toBe(0.1);
    expect(relinked.cropW).toBe(0.8);
    expect(relinked.transitionIn).toBe("dissolve");
    expect(relinked.volume).toBe(0.75);
    expect(relinked.keyframes).toHaveLength(1);
    expect(relinked.bgMaskPath).toBe("assets/bg/mask_1.webm");
    expect(relinked.bgMaskSourceStart).toBe(3.5);
    expect(relinked.bgMaskSourceDuration).toBe(6);
    expect(updated.clips.find((c) => c.id === "sub1")?.text).toBe("Hola mundo");
    expect(updated.mediaBin?.[0].src).toBe("uploads/IMG_3639_relinked.mov");
    expect(updated.mediaBin?.[0].fingerprint?.sizeBytes).toBe(50_000_000);
  });

  it("clears bgMask fields when relinking with a different file fingerprint", () => {
    const clip = makeClip({
      bgMaskPath: "assets/bg/mask_1.webm",
      bgMaskSourceStart: 0,
      bgMaskSourceDuration: 8,
      fingerprint: {
        originalName: "IMG_3639.mov",
        sizeBytes: 50_000_000,
        durationSec: 20,
        width: 1920,
        height: 1080,
      },
    });
    const proj = sanitizeProject({
      tracks: [{ id: "v1", label: "V1", kind: "video", muted: false, hidden: false, locked: false }],
      clips: [clip],
    } as Partial<StudioProject>);

    const updated = relinkMediaPath(proj, clip.src, {
      src: "uploads/other.mp4",
      name: "other.mp4",
      kind: "video",
      duration: 20,
      width: 1920,
      height: 1080,
      hasAudio: true,
      fingerprint: {
        originalName: "other.mp4",
        sizeBytes: 12_345_678, // different size!
        durationSec: 20,
        width: 1920,
        height: 1080,
      },
    });

    const relinked = updated.clips[0];
    expect(relinked.bgMaskPath).toBeNull();
    expect(relinked.bgMaskSourceStart).toBeNull();
    expect(relinked.bgMaskSourceDuration).toBeNull();
  });

  it("clears bgMask when existingMaskPaths reports the mask is missing on disk even if fingerprint matches", () => {
    const clip = makeClip({
      bgMaskPath: "assets/bg/mask_missing.webm",
      bgMaskSourceStart: 1,
      bgMaskSourceDuration: 5,
      fingerprint: {
        originalName: "IMG_3639.mov",
        sizeBytes: 50_000_000,
        durationSec: 20,
        width: 1920,
        height: 1080,
      },
    });
    const proj = sanitizeProject({
      tracks: [{ id: "v1", label: "V1", kind: "video", muted: false, hidden: false, locked: false }],
      clips: [clip],
    } as Partial<StudioProject>);
    const nextAsset = {
      src: "uploads/IMG_3639.mov",
      name: "IMG_3639.mov",
      kind: "video" as const,
      duration: 20,
      width: 1920,
      height: 1080,
      hasAudio: true,
      fingerprint: {
        originalName: "IMG_3639.mov",
        sizeBytes: 50_000_000,
        durationSec: 20,
        width: 1920,
        height: 1080,
      },
    };

    const withMissingMask = relinkMediaPath(proj, clip.src, nextAsset, {
      existingMaskPaths: new Set(),
    });
    expect(withMissingMask.clips[0].bgMaskPath).toBeNull();
    expect(withMissingMask.clips[0].bgMaskSourceStart).toBeNull();
    expect(withMissingMask.clips[0].bgMaskSourceDuration).toBeNull();

    const withPresentMask = relinkMediaPath(proj, clip.src, nextAsset, {
      existingMaskPaths: new Set(["assets/bg/mask_missing.webm"]),
    });
    expect(withPresentMask.clips[0].bgMaskPath).toBe("assets/bg/mask_missing.webm");
    expect(withPresentMask.clips[0].bgMaskSourceStart).toBe(1);
    expect(withPresentMask.clips[0].bgMaskSourceDuration).toBe(5);
  });

  it("updates watermark and lutPath on relinkMediaPath", () => {
    const proj = sanitizeProject({
      tracks: [{ id: "v1", label: "V1", kind: "video", muted: false, hidden: false, locked: false }],
      clips: [],
      watermark: { path: "uploads/old_logo.png", corner: "tr", sizePct: 10, opacity: 1, marginPct: 3, enabled: true },
      lutPath: "uploads/old.cube",
    } as Partial<StudioProject>);

    const wmUpdated = relinkMediaPath(proj, "uploads/old_logo.png", {
      src: "uploads/new_logo.png",
      name: "new_logo.png",
      kind: "image",
      duration: 4,
    });
    expect(wmUpdated.watermark?.path).toBe("uploads/new_logo.png");
    expect(wmUpdated.lutPath).toBe("uploads/old.cube");
  });

  it("doesMediaFingerprintMatch requires strong agreement when sizeBytes is absent", () => {
    const clip = makeClip({
      sourceDuration: 15,
      sourceWidth: 1920,
      sourceHeight: 1080,
      fingerprint: { originalName: "a.mp4", durationSec: 15, width: 1920, height: 1080 },
    });
    expect(
      doesMediaFingerprintMatch(clip, {
        src: "uploads/a.mp4",
        name: "a.mp4",
        kind: "video",
        duration: 15.05,
        width: 1920,
        height: 1080,
      })
    ).toBe(true);
    expect(
      doesMediaFingerprintMatch(clip, {
        src: "uploads/a.mp4",
        name: "a.mp4",
        kind: "video",
        duration: 15,
        width: 1280,
        height: 720,
      })
    ).toBe(false);
  });
});

describe("studioRelink helpers", () => {
  it("normalizes dedup suffixes and ranks exact > size > name candidates", () => {
    expect(normalizeMediaFilename("uploads/IMG_3639_1.MOV")).toBe("img_3639.mov");
    expect(normalizeMediaFilename("uploads/IMG_3639.MOV")).toBe("img_3639.mov");
    expect(normalizeMediaFilename("Versión 1_2.mov")).toBe("versión 1.mov");

    const proj = sanitizeProject({
      tracks: [{ id: "v1", label: "V1", kind: "video", muted: false, hidden: false, locked: false }],
      clips: [
        makeClip({
          id: "c1",
          src: "uploads/IMG_3639.mov",
          fingerprint: { originalName: "IMG_3639.mov", sizeBytes: 5000, durationSec: 10, width: 1920, height: 1080 },
        }),
        makeClip({
          id: "c2",
          src: "uploads/IMG_3639.mov",
          timelineStart: 8,
          fingerprint: { originalName: "IMG_3639.mov", sizeBytes: 5000, durationSec: 10, width: 1920, height: 1080 },
        }),
      ],
      watermark: { path: "uploads/logo.png", corner: "tr", sizePct: 10, opacity: 1, marginPct: 3, enabled: true },
    } as Partial<StudioProject>);

    const missing = new Set(["uploads/IMG_3639.mov", "uploads/logo.png"]);
    const entries = buildMissingMediaEntries(proj, missing);
    expect(entries).toHaveLength(2);
    expect(entries[0].path).toBe("uploads/IMG_3639.mov");
    expect(entries[0].clipCount).toBe(2);
    expect(entries[1].usages).toContain("Marca de agua");

    const candidates: UploadedMediaItem[] = [
      { path: "uploads/wrong_kind.mp3", url: "", name: "IMG_3639.mp3", sizeBytes: 5000, kind: "audio" },
      { path: "uploads/same_name.mov", url: "", name: "IMG_3639_1.mov", sizeBytes: 9999, kind: "video" },
      { path: "uploads/same_size.mov", url: "", name: "renamed.mov", sizeBytes: 5000, kind: "video" },
      { path: "uploads/exact.mov", url: "", name: "IMG_3639.mov", sizeBytes: 5000, kind: "video" },
    ];
    const ranked = rankRelinkCandidates(entries[0], candidates);
    expect(ranked.map((r) => r.item.path)).toEqual([
      "uploads/exact.mov",
      "uploads/same_size.mov",
      "uploads/same_name.mov",
    ]);
    expect(ranked[0].reason).toBe("exact");
    expect(ranked[1].reason).toBe("size");
    expect(ranked[2].reason).toBe("name");

    const matched = findMatchingMissingEntry("IMG_3639.mov", 5000, "video", entries);
    expect(matched?.path).toBe("uploads/IMG_3639.mov");
    expect(findMatchingMissingEntry("totalmente_otro.mov", 1234, "video", entries)).toBeNull();

    // Camera sequence names (DSC_001 vs DSC_002) must NOT falsely match
    const seqProj = sanitizeProject({
      tracks: [{ id: "v1", label: "V1", kind: "video", muted: false, hidden: false, locked: false }],
      clips: [makeClip({ id: "s1", kind: "image", name: "DSC_001.jpg", src: "uploads/DSC_001.jpg" })],
    } as Partial<StudioProject>);
    const seqMissing = buildMissingMediaEntries(seqProj, new Set(["uploads/DSC_001.jpg"]));
    expect(findMatchingMissingEntry("DSC_002.jpg", 9999, "image", seqMissing)).toBeNull();
  });
});

describe("local draft protection when AUTOSAVE_SID_KEY is missing", () => {
  const store = new Map<string, string>();
  const origLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    store.clear();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
        clear: () => { store.clear(); },
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: origLocalStorage,
    });
  });

  it("never silently wipes a draft lacking AUTOSAVE_SID_KEY and exposes it via readRecoverableLocalDraft", () => {
    const draft = sanitizeProject({
      name: "Borrador Valioso",
      tracks: [{ id: "v1", label: "V1", kind: "video", muted: false, hidden: false, locked: false }],
      clips: [makeClip()],
    } as Partial<StudioProject>);
    store.set(AUTOSAVE_KEY, JSON.stringify(draft));
    // Intentionally omit AUTOSAVE_SID_KEY (simulating legacy draft or rotated session)
    const loaded = loadAutosavedProject();
    expect(loaded.clips).toHaveLength(0);
    // Draft MUST STILL be in localStorage!
    expect(store.get(AUTOSAVE_KEY)).toBeTruthy();

    const recoverable = readRecoverableLocalDraft();
    expect(recoverable).not.toBeNull();
    expect(recoverable?.storedSid).toBeNull();
    expect(recoverable?.project.name).toBe("Borrador Valioso");
    expect(recoverable?.project.clips).toHaveLength(1);

    // If AUTOSAVE_SID_KEY is present, readRecoverableLocalDraft returns it
    store.set(AUTOSAVE_SID_KEY, "old-session-id");
    expect(readRecoverableLocalDraft()?.storedSid).toBe("old-session-id");
  });
});

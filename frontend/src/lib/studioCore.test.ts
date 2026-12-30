import { describe, expect, it } from "vitest";
import { sanitizeClip, sanitizeProject } from "./studioPersistence";
import {
  applyContextualEmojis,
  buildTranscriptText,
  getOverlappingSubtitles,
  nextSubtitleTrackLabel,
  replaceTextInSubtitles,
} from "./studioCaptions";
import { analyzeImageDataForAutoEnhance } from "./studioColor";
import {
  applyRangesToProject,
  closeGapOnTrack,
  compactTrackGaps,
  resolvePrimaryVideoTrackId,
  rippleCutRanges,
  rippleDeleteClipsDetailed,
  sliceSubtitleContent,
  splitClipAtTime,
} from "./studioHelpers";
import { sliceKeyframes } from "./studioKeyframes";
import { computeContainBoxSize, effectiveClipDims, resolveCanvasAspect } from "./studioReframe";
import type { StudioClip, StudioProject } from "../types/studio";

function makeClip(overrides: Partial<StudioClip> = {}): StudioClip {
  return sanitizeClip({
    id: "c1",
    trackId: "v1",
    kind: "video",
    name: "clip.mp4",
    src: "C:/videos/clip.mp4",
    timelineStart: 0,
    duration: 10,
    sourceStart: 0,
    sourceDuration: 20,
    speed: 1,
    hasEmbeddedAudio: true,
    ...overrides,
  });
}

describe("studioPersistence", () => {
  it("clamps invalid clip bounds, rotation, and crop safely", () => {
    const clip = sanitizeClip({
      duration: -5,
      speed: 99,
      volume: -2,
      cropX: 0.8,
      cropW: 0.9,
      rotation: -90,
      posX: 999,
      opacity: 3,
      fontSize: 4,
    });
    expect(clip.duration).toBeGreaterThanOrEqual(0.1);
    expect(clip.speed).toBe(2);
    expect(clip.volume).toBe(0);
    expect(clip.cropX).toBe(0.8);
    expect(clip.cropW).toBeCloseTo(0.2, 5);
    expect(clip.rotation).toBe(270);
    expect(clip.posX).toBe(250);
    expect(clip.opacity).toBe(1);
    expect(clip.fontSize).toBe(14);
  });

  it("recovers orphan clips onto a valid matching track", () => {
    const proj = sanitizeProject({
      name: "Demo",
      tracks: [
        { id: "v1", label: "V1", kind: "video", muted: false, hidden: false, locked: false },
        { id: "s1", label: "S1", kind: "subtitle", muted: false, hidden: false, locked: false },
      ],
      clips: [makeClip({ id: "sub1", kind: "subtitle", trackId: "missing-track", text: "Hola" })],
    } as Partial<StudioProject>);
    expect(proj.clips[0].trackId).toBe("s1");
  });
});

describe("studioHelpers.splitClipAtTime", () => {
  it("splits video clip preserving continuous sourceStart", () => {
    const clip = makeClip({ timelineStart: 2, duration: 10, sourceStart: 5, speed: 1 });
    const res = splitClipAtTime(clip, 6);
    expect(res).not.toBeNull();
    const [left, right] = res!;
    expect(left.timelineStart).toBe(2);
    expect(left.duration).toBe(4);
    expect(left.sourceStart).toBe(5);
    expect(right.timelineStart).toBe(6);
    expect(right.duration).toBe(6);
    expect(right.sourceStart).toBe(9);
  });

  it("refuses splits too close to clip edges", () => {
    const clip = makeClip({ timelineStart: 0, duration: 1 });
    expect(splitClipAtTime(clip, 0.1)).toBeNull();
    expect(splitClipAtTime(clip, 0.95)).toBeNull();
  });
});

describe("studioCaptions", () => {
  it("generates unique subtitle track labels", () => {
    const label = nextSubtitleTrackLabel([
      { id: "s1", label: "S1", kind: "subtitle", muted: false, hidden: false, locked: false },
      { id: "s2", label: "S2", kind: "subtitle", muted: false, hidden: false, locked: false },
    ]);
    expect(label).toBe("S3");
  });

  it("detects overlapping subtitles strictly on target track", () => {
    const clips = [
      makeClip({ id: "a", kind: "subtitle", trackId: "s1", timelineStart: 1, duration: 3 }),
      makeClip({ id: "b", kind: "subtitle", trackId: "s2", timelineStart: 1, duration: 3 }),
      makeClip({ id: "c", kind: "subtitle", trackId: "s1", timelineStart: 10, duration: 2 }),
    ];
    expect(getOverlappingSubtitles(clips, "s1", [[2, 4]]).map((c) => c.id)).toEqual(["a"]);
  });

  it("respects locked tracks when adding contextual emojis", () => {
    const clips = [
      makeClip({ id: "a", kind: "subtitle", trackId: "s1", text: "Esto es un secreto", words: [] }),
      makeClip({ id: "b", kind: "subtitle", trackId: "s2", text: "Esto es un secreto", words: [] }),
    ];
    const res = applyContextualEmojis(clips, new Set(["s2"]));
    expect(res.changed).toBe(1);
    expect(res.clips[0].text).toContain("💡");
    expect(res.clips[1].text).toBe("Esto es un secreto");
  });
});

describe("trim & ripple regressions", () => {
  it("T-2: closeGapOnTrack and compactTrackGaps respect locked v1", () => {
    const project = sanitizeProject({
      tracks: [
        { id: "v1", label: "V1", kind: "video", muted: false, hidden: false, locked: true },
        { id: "s1", label: "S1", kind: "subtitle", muted: false, hidden: false, locked: false },
      ],
      clips: [
        makeClip({ id: "v1a", trackId: "v1", timelineStart: 0, duration: 3 }),
        makeClip({ id: "v1b", trackId: "v1", timelineStart: 6, duration: 3 }),
        makeClip({ id: "sub1", kind: "subtitle", trackId: "s1", timelineStart: 7, duration: 2, text: "Hola" }),
      ],
    } as Partial<StudioProject>);
    const r1 = closeGapOnTrack(project, 3, 6, "v1", 7);
    expect(r1.project.clips.find((c) => c.id === "sub1")?.timelineStart).toBe(7);
    const r2 = compactTrackGaps(project, "v1", 7);
    expect(r2.gapCount).toBe(0);
    expect(r2.project.clips.find((c) => c.id === "sub1")?.timelineStart).toBe(7);
  });

  it("T-4 & T-5 & T-8: rippleCutRanges clears internal long fades and syncs non-v1 primary track", () => {
    const clips = [
      makeClip({ id: "v2a", trackId: "v2", timelineStart: 0, duration: 20, fadeIn: 3, fadeOut: 3 }),
      makeClip({ id: "sub1", kind: "subtitle", trackId: "s1", timelineStart: 8, duration: 2, text: "Hola" }),
      makeClip({ id: "txt1", kind: "text", trackId: "t1", timelineStart: 4, duration: 4, text: "Título" }),
      makeClip({ id: "vo1", kind: "audio", trackId: "a1", timelineStart: 5, duration: 1, isVoice: true }),
    ];
    const next = rippleCutRanges(clips, [[5, 6]], new Set(), "v2", 0.03);
    const left = next.find((c) => c.timelineStart === 0 && c.trackId === "v2")!;
    const right = next.find((c) => c.timelineStart === 5 && c.trackId === "v2")!;
    expect(left.fadeOut).toBeCloseTo(0.03, 3);
    expect(left.fadeIn).toBeCloseTo(2.1, 2);
    expect(right.fadeIn).toBeCloseTo(0.03, 3);
    expect(right.fadeOut).toBeCloseTo(3, 3);
    // Subtitle shifted -1s, voice fully inside [5,6] removed, text [4,8] split into [4,5] and [5,7]
    expect(next.find((c) => c.id === "sub1")?.timelineStart).toBe(7);
    expect(next.find((c) => c.id === "vo1")).toBeUndefined();
    const txts = next.filter((c) => c.kind === "text").sort((a, b) => a.timelineStart - b.timelineStart);
    expect(txts).toHaveLength(2);
    expect(txts[0].timelineStart).toBe(4);
    expect(txts[0].duration).toBe(1);
    expect(txts[1].timelineStart).toBe(5);
    expect(txts[1].duration).toBe(2);
  });

  it("T-6: applyRangesToProject clears both rangeIn and rangeOut when range collapses", () => {
    const project = sanitizeProject({
      tracks: [{ id: "v1", label: "V1", kind: "video", muted: false, hidden: false, locked: false }],
      clips: [makeClip({ id: "v1a", timelineStart: 0, duration: 15 })],
      rangeIn: 5,
      rangeOut: 7,
    } as Partial<StudioProject>);
    const res = applyRangesToProject(project, [[4, 8]]);
    expect(res.project.rangeIn).toBeNull();
    expect(res.project.rangeOut).toBeNull();
  });

  it("T-10: splitClipAtTime clamps first.fadeIn and second.fadeOut", () => {
    const clip = makeClip({ timelineStart: 0, duration: 10, fadeIn: 4, fadeOut: 4 });
    const [left, right] = splitClipAtTime(clip, 2)!;
    expect(left.fadeIn).toBeLessThanOrEqual(left.duration);
    expect(right.fadeOut).toBeLessThanOrEqual(right.duration);
  });

  it("T-12: sliceSubtitleContent keeps single word in trim mode", () => {
    const sub = makeClip({
      kind: "subtitle",
      trackId: "s1",
      duration: 2,
      text: "Hola",
      words: [{ word: "Hola", start: 0, end: 2 }],
    });
    expect(sliceSubtitleContent(sub, 1.4, 2, "trim").text).toBe("Hola");
  });

  it("T-14: sliceKeyframes preserves ease-in curve shape via linear sub-samples", () => {
    const clip = makeClip({
      duration: 4,
      keyframes: [
        { id: "k1", time: 0, prop: "scale", value: 1, easing: "ease-in" },
        { id: "k2", time: 4, prop: "scale", value: 2, easing: "linear" },
      ],
    });
    const right = sliceKeyframes(clip, 2, 4)!;
    expect(right[0].time).toBe(0);
    expect(right[0].value).toBeCloseTo(1.25, 3);
    expect(right[0].easing).toBe("linear");
    expect(right.length).toBeGreaterThan(2);
  });
});

describe("spatial & reframe helpers", () => {
  it("S-4: computeContainBoxSize fits 9:16 inside 16:9 canvas using decrease semantics", () => {
    const box = computeContainBoxSize(1920, 1080, 9 / 16, 0.5);
    expect(box.height).toBeCloseTo(540, 1);
    expect(box.width).toBeCloseTo(303.75, 1);
  });

  it("S-7 & S-13: effectiveClipDims and resolveCanvasAspect honor crop and negative rotation", () => {
    const clip = makeClip({
      sourceWidth: 1920,
      sourceHeight: 1080,
      cropW: 0.5,
      cropH: 1,
      rotation: -90,
    });
    expect(effectiveClipDims(clip)).toEqual({ width: 1080, height: 960 });
    expect(resolveCanvasAspect("original", clip)).toBeCloseTo(1080 / 960, 4);
  });

  it("sanitizeProject validates exportOptions enums", () => {
    const p = sanitizeProject({
      tracks: [{ id: "v1", label: "V1", kind: "video", muted: false, hidden: false, locked: false }],
      clips: [],
      exportOptions: {
        codec: "bogus" as unknown as "h264",
        container: "avi" as unknown as "mp4",
        bitDepth: 12 as unknown as 8,
        audioCodec: "wma" as unknown as "aac",
        gifQuality: "ultra" as unknown as "standard",
        audioExportBitrateKbps: 999 as unknown as 256,
      } as StudioProject["exportOptions"],
    });
    expect(p.exportOptions?.codec).toBe("h264");
    expect(p.exportOptions?.container).toBe("mp4");
    expect(p.exportOptions?.bitDepth).toBe(8);
    expect(p.exportOptions?.audioCodec).toBe("aac");
    expect(p.exportOptions?.gifQuality).toBe("high");
    expect(p.exportOptions?.audioExportBitrateKbps).toBe(256);
  });

  it("resolvePrimaryVideoTrackId falls back to first visible visual track and syncs gaps", () => {
    const proj = sanitizeProject({
      tracks: [
        { id: "v1", label: "V1", kind: "video", muted: false, hidden: false, locked: false },
        { id: "v2", label: "V2", kind: "video", muted: false, hidden: false, locked: false },
        { id: "s1", label: "S1", kind: "subtitle", muted: false, hidden: false, locked: false },
      ],
      clips: [
        makeClip({ id: "v2a", trackId: "v2", timelineStart: 0, duration: 2 }),
        makeClip({ id: "v2b", trackId: "v2", timelineStart: 5, duration: 2 }),
        makeClip({ id: "sub1", kind: "subtitle", trackId: "s1", timelineStart: 6, duration: 1, text: "Hola" }),
      ],
    } as Partial<StudioProject>);
    expect(resolvePrimaryVideoTrackId(proj)).toBe("v2");
    const r = compactTrackGaps(proj, undefined, 6);
    expect(r.gapCount).toBe(1);
    expect(r.project.clips.find((c) => c.id === "sub1")?.timelineStart).toBe(3);
  });

  it("buildTranscriptText excludes hidden subtitle tracks", () => {
    const clips = [
      makeClip({ id: "s1a", kind: "subtitle", trackId: "s1", timelineStart: 0, duration: 2, text: "Visible" }),
      makeClip({ id: "s2a", kind: "subtitle", trackId: "s2", timelineStart: 2, duration: 2, text: "Oculto" }),
    ];
    expect(buildTranscriptText(clips, "Demo", new Set(["s2"]))).toContain("Visible");
    expect(buildTranscriptText(clips, "Demo", new Set(["s2"]))).not.toContain("Oculto");
  });

  it("replaceTextInSubtitles drops ghost clips when replacement empties the subtitle", () => {
    const clips = [
      makeClip({ id: "s1a", kind: "subtitle", trackId: "s1", timelineStart: 0, duration: 2, text: "muletilla" }),
      makeClip({ id: "s1b", kind: "subtitle", trackId: "s1", timelineStart: 2, duration: 2, text: "Hola muletilla" }),
    ];
    const res = replaceTextInSubtitles(clips, "muletilla", "");
    expect(res.totalMatches).toBe(2);
    expect(res.changedClips).toBe(2);
    expect(res.clips.map((c) => c.id)).toEqual(["s1b"]);
    expect(res.clips[0].text.trim()).toBe("Hola");
  });

  it("analyzeImageDataForAutoEnhance keeps p05=0 on dark frames with >5% pure black pixels", () => {
    // 100 pixels: 10 pure black (luma 0), 90 bright gray (luma 180)
    // Buggy p05===0 check skipped luma 0 and falsely picked p05=180, collapsing dynRange
    // to 0.15 and cranking contrast to 1.24 instead of ~1.04 (dynRange = 180/255 = 0.706).
    const data = new Uint8ClampedArray(100 * 4);
    for (let i = 0; i < 100; i++) {
      const v = i < 10 ? 0 : 180;
      data[i * 4] = v;
      data[i * 4 + 1] = v;
      data[i * 4 + 2] = v;
      data[i * 4 + 3] = 255;
    }
    const res = analyzeImageDataForAutoEnhance(data);
    expect(res.contrast).toBeLessThanOrEqual(1.06);
    expect(res.autoEnhanced).toBe(true);
  });

  it("rippleDeleteClipsDetailed never shifts later subtitles out of sync when deleting a subtitle", () => {
    const clips = [
      makeClip({ id: "v1a", trackId: "v1", timelineStart: 0, duration: 10 }),
      makeClip({ id: "s1a", kind: "subtitle", trackId: "s1", timelineStart: 0, duration: 2, text: "Uno" }),
      makeClip({ id: "s1b", kind: "subtitle", trackId: "s1", timelineStart: 2, duration: 2, text: "Dos" }),
      makeClip({ id: "s1c", kind: "subtitle", trackId: "s1", timelineStart: 4, duration: 2, text: "Tres" }),
    ];
    const res = rippleDeleteClipsDetailed(clips, new Set(["s1a"]), new Set(), 0, "v1");
    expect(res.clips.find((c) => c.id === "v1a")?.duration).toBe(10);
    expect(res.clips.find((c) => c.id === "s1a")).toBeUndefined();
    expect(res.clips.find((c) => c.id === "s1b")?.timelineStart).toBe(2);
    expect(res.clips.find((c) => c.id === "s1c")?.timelineStart).toBe(4);
  });
});

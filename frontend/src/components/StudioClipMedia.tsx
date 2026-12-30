import { memo, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Film, ImagePlus, Music } from "lucide-react";
import { safeConvertFileSrc as convertFileSrc } from "../lib/tauriWindow";
import { api } from "../lib/api";
import type { StudioClip } from "../types/studio";

const MAX_CACHE_ENTRIES = 32;
const MTIME_TTL_MS = 30_000;
const mtimeCache = new Map<string, { mtime: number; checkedAt: number }>();
const waveCache = new Map<string, number[]>();
const wavePending = new Map<string, Promise<number[]>>();
const stripCache = new Map<string, string[]>();
const stripPending = new Map<string, Promise<string[]>>();

function getLru<T>(cache: Map<string, T>, key: string): T | undefined {
  const val = cache.get(key);
  if (val === undefined) return undefined;
  // Promote key to MRU position
  cache.delete(key);
  cache.set(key, val);
  return val;
}

function putBounded<T>(cache: Map<string, T>, key: string, value: T) {
  if (cache.has(key)) cache.delete(key);
  else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

const MAX_LOCAL_WAVEFORM_BYTES = 48 * 1024 * 1024;

/** Extracts waveform peaks locally in the browser from a `blob:` URL (no server round-trip). */
async function extractLocalWaveform(blobUrl: string, bins = 200): Promise<number[]> {
  try {
    const resp = await fetch(blobUrl);
    const blob = await resp.blob();
    if (blob.size <= 0 || blob.size > MAX_LOCAL_WAVEFORM_BYTES) return [];
    const buf = await blob.arrayBuffer();
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return [];
    const ctx = new AudioCtx();
    try {
      const decoded = await ctx.decodeAudioData(buf);
      const ch = decoded.getChannelData(0);
      const len = ch.length;
      if (len === 0) return [];
      const out: number[] = new Array(bins);
      const step = Math.max(1, Math.floor(len / bins));
      let globalMax = 0.001;
      for (let i = 0; i < bins; i++) {
        const start = i * step;
        const end = Math.min(len, start + step);
        let peak = 0;
        for (let j = start; j < end; j += Math.max(1, Math.floor(step / 64))) {
          const v = Math.abs(ch[j]);
          if (v > peak) peak = v;
        }
        if (peak > globalMax) globalMax = peak;
        out[i] = peak;
      }
      return out.map((v) => Math.round((v / globalMax) * 100) / 100);
    } finally {
      await ctx.close().catch(() => {});
    }
  } catch {
    return [];
  }
}

/** Extracts a lightweight local filmstrip using `<video>` + `<canvas>` for `localOnly` clips. */
async function extractLocalFilmstrip(blobUrl: string, duration: number, count = 8): Promise<string[]> {
  if (typeof document === "undefined") return [];
  return new Promise((resolve) => {
    const vid = document.createElement("video");
    vid.muted = true;
    vid.playsInline = true;
    vid.preload = "auto";
    vid.src = blobUrl;
    const frames: string[] = [];
    const targetCount = Math.max(3, Math.min(12, count));
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      vid.src = "";
      vid.load();
      resolve(frames);
    };
    const timer = window.setTimeout(finish, 8000);
    vid.onerror = () => {
      window.clearTimeout(timer);
      finish();
    };
    vid.onloadedmetadata = async () => {
      try {
        const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : duration;
        const vw = Math.max(1, vid.videoWidth || 160);
        const vh = Math.max(1, vid.videoHeight || 90);
        const cw = 96;
        const ch = Math.max(36, Math.round((cw * vh) / vw));
        const canvas = document.createElement("canvas");
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          window.clearTimeout(timer);
          finish();
          return;
        }
        for (let i = 0; i < targetCount; i++) {
          const t = Math.min(Math.max(0, dur - 0.05), (i / Math.max(1, targetCount - 1)) * dur);
          await new Promise<void>((res) => {
            const onSeeked = () => {
              vid.removeEventListener("seeked", onSeeked);
              res();
            };
            vid.addEventListener("seeked", onSeeked, { once: true });
            vid.currentTime = t;
          });
          ctx.drawImage(vid, 0, 0, cw, ch);
          frames.push(canvas.toDataURL("image/jpeg", 0.55));
        }
      } catch {
        // Ignore decode errors
      }
      window.clearTimeout(timer);
      finish();
    };
  });
}

async function getCacheKey(src: string): Promise<string> {
  const now = Date.now();
  const cached = getLru(mtimeCache, src);
  if (cached && now - cached.checkedAt < MTIME_TTL_MS) {
    return `${src}|${cached.mtime}`;
  }
  const mt = await api.getFileMtime(src).catch(() => cached?.mtime ?? 0);
  putBounded(mtimeCache, src, { mtime: mt, checkedAt: now });
  return `${src}|${mt}`;
}

async function loadWaveform(src: string): Promise<number[]> {
  const key = await getCacheKey(src);
  const hit = getLru(waveCache, key);
  if (hit) return hit;
  if (wavePending.has(key)) return wavePending.get(key)!;
  const req = api
    .extractWaveform(src, 240)
    .then((peaks) => {
      wavePending.delete(key);
      if (peaks.length > 0) putBounded(waveCache, key, peaks);
      return peaks;
    })
    .catch(() => {
      wavePending.delete(key);
      return [];
    });
  wavePending.set(key, req);
  return req;
}

async function loadFilmstrip(src: string, duration: number): Promise<string[]> {
  const desiredCount = Math.max(8, Math.min(36, Math.round(Math.max(4, duration) / 2.5)));
  const key = `${await getCacheKey(src)}|${desiredCount}`;
  const hit = getLru(stripCache, key);
  if (hit) return hit;
  if (stripPending.has(key)) return stripPending.get(key)!;
  const req = api
    .extractFilmstrip(src, Math.max(0.5, duration), desiredCount)
    .then((paths) => {
      stripPending.delete(key);
      const urls = paths.map((p) => convertFileSrc(p));
      if (urls.length > 0) putBounded(stripCache, key, urls);
      return urls;
    })
    .catch(() => {
      stripPending.delete(key);
      return [];
    });
  stripPending.set(key, req);
  return req;
}

export const FilmstripBackdrop = memo(function FilmstripBackdrop({
  clip,
  widthPx,
  localUrl,
  localOnly = false,
}: {
  clip: StudioClip;
  widthPx: number;
  localUrl?: string;
  localOnly?: boolean;
}) {
  const [frames, setFrames] = useState<string[]>(() => {
    if (clip.kind !== "image") return [];
    const u = localUrl || convertFileSrc(clip.src);
    return u ? [u] : [];
  });

  useEffect(() => {
    if (clip.kind === "image") {
      const u = localUrl || convertFileSrc(clip.src);
      setFrames(u ? [u] : []);
      return;
    }
    if (!clip.src || clip.sourceDuration < 0.2) {
      setFrames([]);
      return;
    }
    let alive = true;
    if (localOnly) {
      if (!localUrl) {
        setFrames([]);
        return;
      }
      const durKey = Math.round((clip.sourceDuration || clip.duration || 0) * 10);
      const lKey = `local_strip|${clip.src}|${durKey}`;
      const hit = getLru(stripCache, lKey);
      if (hit) {
        setFrames(hit);
        return;
      }
      let req = stripPending.get(lKey);
      if (!req) {
        req = extractLocalFilmstrip(localUrl, clip.sourceDuration).then((urls) => {
          stripPending.delete(lKey);
          if (urls.length > 0) putBounded(stripCache, lKey, urls);
          return urls;
        });
        stripPending.set(lKey, req);
      }
      void req.then((urls) => {
        if (alive) setFrames(urls);
      });
      return () => { alive = false; };
    }
    void loadFilmstrip(clip.src, clip.sourceDuration).then((urls) => {
      if (alive) setFrames(urls);
    });
    return () => { alive = false; };
  }, [clip.src, clip.kind, clip.sourceDuration, localUrl, localOnly]);

  const tileCount = Math.max(1, Math.min(18, Math.ceil(widthPx / 46)));
  const tiles = useMemo(() => {
    if (frames.length === 0) return [];
    if (frames.length === 1) return Array.from({ length: tileCount }, () => frames[0]);
    const total = Math.max(0.1, clip.sourceDuration);
    const startRatio = Math.max(0, Math.min(1, clip.sourceStart / total));
    const endRatio = Math.max(
      startRatio,
      Math.min(1, (clip.sourceStart + clip.duration * (clip.speed || 1)) / total)
    );
    return Array.from({ length: tileCount }, (_, i) => {
      const frac = tileCount === 1 ? 0 : i / (tileCount - 1);
      const pos = clip.reversed ? 1 - frac : frac;
      const t = startRatio + (endRatio - startRatio) * pos;
      const idx = Math.min(frames.length - 1, Math.max(0, Math.round(t * (frames.length - 1))));
      return frames[idx];
    });
  }, [frames, tileCount, clip.sourceDuration, clip.sourceStart, clip.duration, clip.speed, clip.reversed]);

  if (tiles.length === 0) return null;
  return (
    <div className="absolute inset-0 flex overflow-hidden opacity-60 pointer-events-none">
      {tiles.map((url, idx) => (
        <img
          key={idx}
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className="h-full flex-1 min-w-0 object-cover"
        />
      ))}
    </div>
  );
});

export const WaveformBackdrop = memo(function WaveformBackdrop({
  clip,
  widthPx,
  compact = false,
  localOnly = false,
  localUrl,
}: {
  clip: StudioClip;
  widthPx: number;
  compact?: boolean;
  localOnly?: boolean;
  localUrl?: string;
}) {
  const [peaks, setPeaks] = useState<number[]>([]);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!clip.src || (clip.kind === "video" && !clip.hasEmbeddedAudio)) {
      setPeaks([]);
      return;
    }
    let alive = true;
    if (localOnly) {
      if (!localUrl) {
        setPeaks([]);
        return;
      }
      const lKey = `local_wf|${clip.src}`;
      const hit = getLru(waveCache, lKey);
      if (hit) {
        setPeaks(hit);
        return;
      }
      let req = wavePending.get(lKey);
      if (!req) {
        req = extractLocalWaveform(localUrl, 200).then((data) => {
          wavePending.delete(lKey);
          if (data.length > 0) putBounded(waveCache, lKey, data);
          return data;
        });
        wavePending.set(lKey, req);
      }
      void req.then((data) => {
        if (alive) setPeaks(data);
      });
      return () => { alive = false; };
    }
    void loadWaveform(clip.src).then((data) => {
      if (alive) setPeaks(data);
    });
    return () => { alive = false; };
  }, [clip.src, clip.kind, clip.hasEmbeddedAudio, localOnly, localUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || peaks.length === 0 || clip.sourceDuration < 0.1) return;
    const h = compact ? 11 : 24;
    const w = Math.max(16, Math.min(4096, Math.round(widthPx)));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const maxCanvasW = 4096;
    const drawW = Math.min(maxCanvasW, Math.round(w * dpr));
    const scaleX = drawW / Math.max(1, w);
    canvas.width = drawW;
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(scaleX, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const total = clip.sourceDuration;
    const sIdx = Math.floor((Math.max(0, clip.sourceStart) / total) * peaks.length);
    const eIdx = Math.ceil((Math.min(total, clip.sourceStart + clip.duration * (clip.speed || 1)) / total) * peaks.length);
    const slice = peaks.slice(Math.max(0, sIdx), Math.max(sIdx + 1, eIdx));
    const barW = 2;
    const gap = 1;
    const step = barW + gap;
    const count = Math.max(4, Math.min(1024, Math.floor(w / step)));

    ctx.fillStyle = compact ? "rgba(125,224,186,0.75)" : "rgba(111,214,174,0.72)";
    for (let i = 0; i < count; i++) {
      const idx = clip.reversed ? count - 1 - i : i;
      const pos = Math.min(slice.length - 1, Math.floor((idx / count) * slice.length));
      const amp = slice[pos] ?? 0;
      const bh = Math.max(2, amp * (h - 2));
      const y = (h - bh) / 2;
      ctx.fillRect(i * step, y, barW, bh);
    }
  }, [peaks, clip.sourceDuration, clip.sourceStart, clip.duration, clip.speed, clip.reversed, widthPx, compact]);

  if (peaks.length === 0) return null;
  return (
    <canvas
      ref={canvasRef}
      style={{ width: "100%" }}
      className={`absolute inset-x-0 pointer-events-none ${compact ? "bottom-0 h-[11px] bg-black/35" : "top-1 bottom-1 h-[24px]"}`}
    />
  );
});

export const MediaAssetThumb = memo(function MediaAssetThumb({
  src,
  kind,
  duration = 4,
  missing = false,
  localUrl,
  localOnly = false,
}: {
  src: string;
  kind: "video" | "image" | "audio";
  duration?: number;
  missing?: boolean;
  localUrl?: string;
  localOnly?: boolean;
}) {
  const [thumbUrl, setThumbUrl] = useState<string>(() =>
    !missing && kind === "image" && src ? (localUrl || convertFileSrc(src)) : ""
  );
  const [broken, setBroken] = useState(false);
  const [peaks, setPeaks] = useState<number[]>([]);

  useEffect(() => {
    setBroken(false);
    if (missing || !src) {
      setThumbUrl("");
      setPeaks([]);
      return;
    }
    if (kind === "image") {
      setThumbUrl(localUrl || convertFileSrc(src));
      setPeaks([]);
      return;
    }
    if (localOnly) {
      setThumbUrl("");
      setPeaks([]);
      return;
    }
    let alive = true;
    if (kind === "video") {
      setThumbUrl("");
      void loadFilmstrip(src, Math.max(0.5, duration || 4)).then((urls) => {
        if (!alive || urls.length === 0) return;
        setThumbUrl(urls[Math.min(urls.length - 1, Math.floor(urls.length * 0.2))] || urls[0]);
      });
      return () => { alive = false; };
    }
    setThumbUrl("");
    void loadWaveform(src).then((data) => {
      if (alive) setPeaks(data);
    });
    return () => { alive = false; };
  }, [src, kind, duration, missing, localUrl, localOnly]);

  if (missing) {
    return (
      <div className="w-11 h-7 rounded-[6px] bg-[var(--warning-soft)] border border-[var(--warning)]/40 flex items-center justify-center shrink-0">
        <AlertTriangle className="w-3.5 h-3.5 text-[var(--warning)]" />
      </div>
    );
  }

  if (kind === "audio") {
    const bars = 12;
    const sampled = peaks.length > 0
      ? Array.from({ length: bars }, (_, i) => {
          const idx = Math.min(peaks.length - 1, Math.floor((i / bars) * peaks.length));
          return Math.max(0.16, peaks[idx] ?? 0.2);
        })
      : null;
    return (
      <div className="w-11 h-7 rounded-[5px] bg-[#132620] border border-[#10b981]/35 flex items-center justify-center gap-[1.5px] px-1 shrink-0 overflow-hidden">
        {sampled ? (
          sampled.map((v, i) => (
            <span
              key={i}
              style={{ height: `${Math.round(v * 18)}px` }}
              className="w-[2px] rounded-full bg-[#34d399]/85"
            />
          ))
        ) : (
          <Music className="w-3.5 h-3.5 text-[#34d399]" />
        )}
      </div>
    );
  }

  if (thumbUrl && !broken) {
    return (
      <div className="w-11 h-7 rounded-[5px] bg-black/50 border border-white/10 overflow-hidden shrink-0">
        <img
          src={thumbUrl}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setBroken(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div className="w-11 h-7 rounded-[6px] bg-[var(--studio-elevated)] border border-[var(--studio-border-strong)] flex items-center justify-center shrink-0">
      {kind === "image" ? (
        <ImagePlus className="w-3.5 h-3.5 text-[var(--accent-text)]" />
      ) : (
        <Film className="w-3.5 h-3.5 text-[var(--accent-text)]" />
      )}
    </div>
  );
});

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

function putBounded<T>(cache: Map<string, T>, key: string, value: T) {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

async function getCacheKey(src: string): Promise<string> {
  const now = Date.now();
  const cached = mtimeCache.get(src);
  if (cached && now - cached.checkedAt < MTIME_TTL_MS) {
    return `${src}|${cached.mtime}`;
  }
  const mt = await api.getFileMtime(src).catch(() => cached?.mtime ?? 0);
  putBounded(mtimeCache, src, { mtime: mt, checkedAt: now });
  return `${src}|${mt}`;
}

async function loadWaveform(src: string): Promise<number[]> {
  const key = await getCacheKey(src);
  if (waveCache.has(key)) return waveCache.get(key)!;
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
  if (stripCache.has(key)) return stripCache.get(key)!;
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
    if (!clip.src || clip.sourceDuration < 0.2 || localOnly) {
      setFrames([]);
      return;
    }
    let alive = true;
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
}: {
  clip: StudioClip;
  widthPx: number;
  compact?: boolean;
  localOnly?: boolean;
}) {
  const [peaks, setPeaks] = useState<number[]>([]);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!clip.src || localOnly || (clip.kind === "video" && !clip.hasEmbeddedAudio)) {
      setPeaks([]);
      return;
    }
    let alive = true;
    void loadWaveform(clip.src).then((data) => {
      if (alive) setPeaks(data);
    });
    return () => { alive = false; };
  }, [clip.src, clip.kind, clip.hasEmbeddedAudio, localOnly]);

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
      <div className="w-11 h-7 rounded-[5px] bg-[#ff453a]/18 border border-[#ff453a]/40 flex items-center justify-center shrink-0">
        <AlertTriangle className="w-3.5 h-3.5 text-[#ff6b6b]" />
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
    <div className="w-11 h-7 rounded-[5px] bg-white/6 border border-white/10 flex items-center justify-center shrink-0">
      {kind === "image" ? (
        <ImagePlus className="w-3.5 h-3.5 text-[#c084fc]" />
      ) : (
        <Film className="w-3.5 h-3.5 text-[#60a5fa]" />
      )}
    </div>
  );
});

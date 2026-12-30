import type { StudioClip, StudioProject, StudioSubMeta } from "../types/studio";

export const WHISPER_MODEL_ID = "large-v3-turbo";

export const SUB_MODEL_LABELS: Record<string, string> = {
  "large-v3-turbo": "Large v3 Turbo",
};

export function formatSubMetaLabel(meta?: StudioSubMeta | null): string | null {
  if (!meta || !meta.model) return null;
  const modelLbl = SUB_MODEL_LABELS[meta.model] ?? meta.model;
  const langLbl = meta.lang === "auto" ? "Auto" : (meta.lang || "").toUpperCase();
  const base = langLbl ? `Última generación: ${modelLbl} (${langLbl})` : `Última generación: ${modelLbl}`;
  return typeof meta.count === "number" && meta.count > 0 ? `${base} · ${meta.count} líneas` : base;
}

export function findSubtitleTargets(cur: StudioProject, selectedClipId: string | null): StudioClip[] {
  const sel = cur.clips.find((c) => c.id === selectedClipId);
  const anySolo = cur.tracks.some((t) => t.solo);
  const isTrackAud = (tid: string) => {
    const tr = cur.tracks.find((t) => t.id === tid);
    return Boolean(tr && !tr.muted && (!anySolo || tr.solo));
  };
  const isAudible = (c: StudioClip) =>
    (c.kind === "audio" || (c.kind === "video" && c.hasEmbeddedAudio)) &&
    !c.muted &&
    isTrackAud(c.trackId);
  if (sel && isAudible(sel)) return [sel];
  const v1Audible = cur.clips
    .filter((c) => c.trackId === "v1" && isAudible(c) && !c.reversed)
    .sort((a, b) => a.timelineStart - b.timelineStart);
  if (v1Audible.length > 0) return v1Audible;
  const voiceAudible = cur.clips
    .filter((c) => c.isVoice && isAudible(c) && !c.reversed)
    .sort((a, b) => a.timelineStart - b.timelineStart);
  if (voiceAudible.length > 0) return voiceAudible;
  const firstAudible = cur.clips
    .filter((c) => isAudible(c) && !c.reversed)
    .sort((a, b) => a.timelineStart - b.timelineStart)[0];
  return firstAudible ? [firstAudible] : [];
}

export function getOverlappingSubtitles(
  clips: StudioClip[],
  trackId: string,
  ranges: [number, number][]
): StudioClip[] {
  return clips.filter((c) => {
    if (c.kind !== "subtitle" || c.trackId !== trackId) return false;
    return ranges.some(
      ([rStart, rEnd]) => c.timelineStart + c.duration > rStart + 0.05 && c.timelineStart < rEnd - 0.05
    );
  });
}

export function countEditedSubtitles(clips: StudioClip[]): number {
  let n = 0;
  for (const c of clips) {
    if (c.kind === "subtitle" && c.edited) n += 1;
  }
  return n;
}

export function nextSubtitleTrackLabel(tracks: StudioProject["tracks"]): string {
  const existing = new Set(tracks.map((t) => t.label.toUpperCase()));
  let idx = tracks.filter((t) => t.kind === "subtitle").length + 1;
  while (existing.has(`S${idx}`)) idx += 1;
  return `S${idx}`;
}

const EMOJI_RULES: [RegExp, string][] = [
  [/(?<![\p{L}\p{N}])(dinero|plata|dólar|dolares|precio|venta|ganancia|money|cash|profit|sales)(?![\p{L}\p{N}])/iu, "💰"],
  [/(?<![\p{L}\p{N}])(fuego|brutal|increíble|increible|épico|epico|locura|fire|insane|epic)(?![\p{L}\p{N}])/iu, "🔥"],
  [/(?<![\p{L}\p{N}])(error|mal|nunca|prohibido|cuidado|mistake|never|wrong|stop)(?![\p{L}\p{N}])/iu, "❌"],
  [/(?<![\p{L}\p{N}])(secreto|clave|tip|truco|consejo|secret|hack|key)(?![\p{L}\p{N}])/iu, "💡"],
  [/(?<![\p{L}\p{N}])(rápido|rapido|ahora|urgente|tiempo|segundos|fast|now|time)(?![\p{L}\p{N}])/iu, "⚡"],
  [/(?<![\p{L}\p{N}])(idea|mente|cerebro|aprende|aprender|learn|brain|mind)(?![\p{L}\p{N}])/iu, "🧠"],
  [/(?<![\p{L}\p{N}])(crece|crecer|sube|viral|éxito|exito|grow|viral|success|rocket)(?![\p{L}\p{N}])/iu, "🚀"],
  [/(?<![\p{L}\p{N}])(amor|amo|favorito|love|heart)(?![\p{L}\p{N}])/iu, "❤️"],
  [/(?<![\p{L}\p{N}])(meta|objetivo|ganar|logro|goal|target|win)(?![\p{L}\p{N}])/iu, "🎯"],
  [/(?<![\p{L}\p{N}])(mira|ojo|atención|atencion|watch|look)(?![\p{L}\p{N}])/iu, "👀"],
  [/(?<![\p{L}\p{N}])(música|musica|audio|sonido|voz|music|sound|voice)(?![\p{L}\p{N}])/iu, "🎧"],
  [/(?<![\p{L}\p{N}])(video|grabar|cámara|camara|editar|edit|camera)(?![\p{L}\p{N}])/iu, "🎬"],
];

const ALL_EMOJIS = EMOJI_RULES.map(([, e]) => e);
const POWER_WORD_RE = /^(\d+%?|\$\d+|nunca|siempre|secreto|clave|error|viral|gratis|mejor|peor|stop|free|never|always|dinero|rápido|rapido|importante|cuidado)$/i;

function pickEmojisForText(text: string): string[] {
  const out: string[] = [];
  for (const [re, emoji] of EMOJI_RULES) {
    if (re.test(text) && !out.includes(emoji)) {
      out.push(emoji);
      if (out.length >= 2) break;
    }
  }
  return out;
}

export function applyContextualEmojis(clips: StudioClip[], lockedTrackIds: Set<string> = new Set()): { clips: StudioClip[]; changed: number } {
  let changed = 0;
  const next = clips.map((c) => {
    if (c.kind !== "subtitle" || lockedTrackIds.has(c.trackId)) return c;
    const already = ALL_EMOJIS.some(
      (e) => c.text.includes(e) || c.words.some((w) => w.word.includes(e))
    );
    if (already) return c;
    const emojis = pickEmojisForText(c.text);
    if (emojis.length === 0) return c;
    const suffix = emojis.join(" ");
    changed += 1;
    const text = `${c.text.trim()} ${suffix}`;
    const words =
      c.words.length > 0
        ? c.words.map((w, idx) =>
            idx === c.words.length - 1 ? { ...w, word: `${w.word.trim()} ${suffix}` } : w
          )
        : c.words;
    return { ...c, text, words };
  });
  return { clips: next, changed };
}

export function applySmartEmphasis(clips: StudioClip[], lockedTrackIds: Set<string> = new Set()): { clips: StudioClip[]; changed: number } {
  let changed = 0;
  const next = clips.map((c) => {
    if (c.kind !== "subtitle" || lockedTrackIds.has(c.trackId)) return c;
    const tokens = c.text.split(/\s+/).filter(Boolean);
    const hits = new Set(c.emphasisWords ?? []);
    const prevCount = hits.size;
    for (const tok of tokens) {
      const clean = tok.replace(/[^a-zA-Z0-9áéíóúüñÁÉÍÓÚÜÑ$%]/g, "");
      if (POWER_WORD_RE.test(clean)) hits.add(clean.toLowerCase());
    }
    if (hits.size === prevCount) return c;
    changed += 1;
    return { ...c, emphasisWords: Array.from(hits) };
  });
  return { clips: next, changed };
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function alignWordsAfterReplace(clip: StudioClip, nextText: string) {
  const tokens = nextText.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  if (clip.words.length === tokens.length) {
    return clip.words.map((w, idx) => ({ ...w, word: tokens[idx] }));
  }
  if (clip.words.length > 0) {
    let pre = 0;
    while (pre < tokens.length && pre < clip.words.length && tokens[pre] === clip.words[pre].word) pre++;
    let suf = 0;
    while (
      suf < tokens.length - pre &&
      suf < clip.words.length - pre &&
      tokens[tokens.length - 1 - suf] === clip.words[clip.words.length - 1 - suf].word
    ) suf++;
    const midCount = tokens.length - pre - suf;
    const spanStart = pre > 0 ? clip.words[pre - 1].end : clip.words[0].start;
    const spanEnd = suf > 0 ? clip.words[clip.words.length - suf].start : clip.words[clip.words.length - 1].end;
    if (spanEnd <= spanStart + 0.04 * Math.max(1, midCount) && midCount > 0) {
      // Fall back to monotonic uniform spacing across the clip's word span so timestamps never overlap
      const lo = clip.words[0].start;
      const hi = Math.max(lo + 0.05 * tokens.length, clip.words[clip.words.length - 1].end);
      const uStep = (hi - lo) / tokens.length;
      return tokens.map((word, idx) => ({
        word,
        start: Number((lo + idx * uStep).toFixed(3)),
        end: Number((lo + (idx + 1) * uStep).toFixed(3)),
      }));
    }
    const step = midCount > 0 ? (spanEnd - spanStart) / midCount : 0;
    return [
      ...clip.words.slice(0, pre),
      ...tokens.slice(pre, pre + midCount).map((word, idx) => ({
        word,
        start: Number((spanStart + idx * step).toFixed(3)),
        end: Number((spanStart + (idx + 1) * step).toFixed(3)),
      })),
      ...clip.words.slice(clip.words.length - suf),
    ];
  }
  return [];
}

export function countSubtitleMatches(
  clips: StudioClip[],
  query: string,
  matchCase = false,
  lockedTrackIds: Set<string> = new Set()
): number {
  const q = query.trim();
  if (!q) return 0;
  const re = new RegExp(escapeRegExp(q), matchCase ? "g" : "gi");
  let count = 0;
  for (const c of clips) {
    if (c.kind !== "subtitle" || lockedTrackIds.has(c.trackId) || !c.text) continue;
    const hits = c.text.match(re);
    if (hits) count += hits.length;
  }
  return count;
}

export function replaceTextInSubtitles(
  clips: StudioClip[],
  query: string,
  replacement: string,
  opts: { matchCase?: boolean; lockedTrackIds?: Set<string> } = {}
): { clips: StudioClip[]; changedClips: number; totalMatches: number } {
  const q = query.trim();
  if (!q) return { clips, changedClips: 0, totalMatches: 0 };
  const locked = opts.lockedTrackIds ?? new Set<string>();
  const re = new RegExp(escapeRegExp(q), opts.matchCase ? "g" : "gi");
  let changedClips = 0;
  let totalMatches = 0;
  const next: StudioClip[] = [];
  for (const c of clips) {
    if (c.kind !== "subtitle" || locked.has(c.trackId) || !c.text) {
      next.push(c);
      continue;
    }
    const hits = c.text.match(re);
    if (!hits || hits.length === 0) {
      next.push(c);
      continue;
    }
    const nextText = c.text.replace(re, () => replacement);
    if (nextText === c.text) {
      next.push(c);
      continue;
    }
    totalMatches += hits.length;
    changedClips += 1;
    // Drop ghost subtitle clips if replacing removed all visible text
    if (!nextText.trim()) {
      continue;
    }
    next.push({
      ...c,
      text: nextText,
      name: nextText.trim().slice(0, 24) || c.name,
      words: alignWordsAfterReplace(c, nextText),
      edited: true,
    });
  }
  return { clips: next, changedClips, totalMatches };
}

export function buildTranscriptText(
  clips: StudioClip[],
  title?: string,
  excludedTrackIds: Set<string> = new Set()
): string {
  const subs = clips
    .filter((c) => c.kind === "subtitle" && !excludedTrackIds.has(c.trackId) && c.text.trim().length > 0)
    .sort((a, b) => a.timelineStart - b.timelineStart);
  if (subs.length === 0) return "";

  const paragraphs: string[] = [];
  let buf: string[] = [];
  let lastEnd = subs[0].timelineStart;
  for (const s of subs) {
    const gap = s.timelineStart - lastEnd;
    if (buf.length > 0 && (gap > 1.8 || buf.join(" ").length > 360)) {
      paragraphs.push(buf.join(" "));
      buf = [];
    }
    buf.push(s.text.trim().replace(/\s+/g, " "));
    lastEnd = s.timelineStart + s.duration;
  }
  if (buf.length > 0) paragraphs.push(buf.join(" "));

  const body = paragraphs.join("\n\n");
  const cleanTitle = title?.trim();
  return cleanTitle ? `${cleanTitle}\n${"=".repeat(Math.min(48, cleanTitle.length))}\n\n${body}\n` : `${body}\n`;
}

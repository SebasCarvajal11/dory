export interface ActionResult {
  ok: boolean;
  message: string;
}

export interface VideoInfo {
  path: string;
  name: string;
  width: number;
  height: number;
  durationSeconds: number;
  fps: number;
  hasAudio: boolean;
  sizeBytes: number;
  videoBitrateKbps?: number | null;
  audioBitrateKbps?: number | null;
  audioSampleRate?: number | null;
  audioChannels?: number | null;
  videoCodec?: string | null;
  audioCodec?: string | null;
  pixFmt?: string | null;
  colorSpace?: string | null;
  colorPrimaries?: string | null;
  colorTransfer?: string | null;
  colorRange?: string | null;
  rotation?: number | null;
}

export interface WordTiming {
  word: string;
  start: number;
  end: number;
}

export interface SubtitleCue {
  id: string;
  start: number;
  end: number;
  text: string;
  words?: WordTiming[];
}

export interface EditSegment {
  id: string;
  start: number;
  end: number;
}

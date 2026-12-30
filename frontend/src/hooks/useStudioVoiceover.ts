import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { getPlayhead } from "../lib/playheadStore";
import { DEFAULT_CLIP_FX, getProjectDuration, makeClipId, type StudioClip, type StudioProject } from "../types/studio";

interface UseStudioVoiceoverOptions {
  projectRef: React.MutableRefObject<StudioProject>;
  resolveAudioTrack: (cur: StudioProject) => string;
  onClipReady: (clip: StudioClip, blob?: Blob) => void;
  setPlaying: (v: boolean) => void;
  notify: (text: string, tone?: "ok" | "error" | "info", action?: { label: string; onClick: () => void }) => void;
}

export function useStudioVoiceover({
  projectRef,
  resolveAudioTrack,
  onClipReady,
  setPlaying,
  notify,
}: UseStudioVoiceoverOptions) {
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [voiceElapsed, setVoiceElapsed] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [micClipping, setMicClipping] = useState(false);
  const [busyVoiceover, setBusyVoiceover] = useState(false);
  const voiceRecRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceStartRef = useRef<number>(0);
  const voiceTargetTrackRef = useRef<string | null>(null);
  const voiceTimerRef = useRef<number | null>(null);
  const countTimerRef = useRef<number | null>(null);
  const vuRafRef = useRef<number>(0);
  const vuCtxRef = useRef<AudioContext | null>(null);
  const requestingRef = useRef(false);
  const mountedRef = useRef(true);

  const stopMeter = useCallback(() => {
    if (vuRafRef.current) { cancelAnimationFrame(vuRafRef.current); vuRafRef.current = 0; }
    if (vuCtxRef.current) { void vuCtxRef.current.close().catch(() => {}); vuCtxRef.current = null; }
    setMicLevel(0);
    setMicClipping(false);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (voiceTimerRef.current) window.clearInterval(voiceTimerRef.current);
      if (countTimerRef.current) window.clearInterval(countTimerRef.current);
      stopMeter();
      if (voiceRecRef.current) {
        voiceRecRef.current.onstop = null;
        if (voiceRecRef.current.state !== "inactive") {
          try { voiceRecRef.current.stop(); } catch { /* ignore */ }
        }
      }
      voiceStreamRef.current?.getTracks().forEach((t) => t.stop());
      voiceStreamRef.current = null;
    };
  }, [stopMeter]);

  const startCaptureNow = useCallback((stream: MediaStream) => {
    if (typeof MediaRecorder === "undefined") {
      stream.getTracks().forEach((t) => t.stop());
      voiceStreamRef.current = null;
      notify("Este navegador no permite grabar audio (MediaRecorder no disponible).", "error");
      return;
    }
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/mp4;codecs=mp4a.40.2",
      "audio/mp4",
      "audio/ogg;codecs=opus",
      "audio/ogg",
    ];
    const mime =
      candidates.find((c) => {
        try {
          return typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(c);
        } catch {
          return false;
        }
      }) ?? "";
    let rec: MediaRecorder;
    try {
      rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch {
      try {
        rec = new MediaRecorder(stream);
      } catch (e) {
        stream.getTracks().forEach((t) => t.stop());
        voiceStreamRef.current = null;
        notify(`No se pudo iniciar la grabación: ${e instanceof Error ? e.message : String(e)}`, "error");
        return;
      }
    }
    const actualMime = rec.mimeType || mime || "audio/mp4";
    voiceStreamRef.current = stream;
    voiceRecRef.current = rec;
    voiceChunksRef.current = [];
    voiceStartRef.current = getPlayhead();
    const initialTrackId = resolveAudioTrack(projectRef.current);
    voiceTargetTrackRef.current = initialTrackId;
    const startedAt = performance.now();

    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      if (ctx.state === "suspended") void ctx.resume().catch(() => {});
      vuCtxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (let i = 0; i < data.length; i++) {
          const v = Math.abs(data[i] - 128) / 128;
          if (v > peak) peak = v;
        }
        setMicLevel(Math.min(1, peak * 1.4));
        setMicClipping(peak >= 0.94);
        vuRafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // Meter optional if AudioContext unavailable
    }

    rec.onerror = () => {
      if (voiceTimerRef.current) { window.clearInterval(voiceTimerRef.current); voiceTimerRef.current = null; }
      stopMeter();
      voiceStreamRef.current?.getTracks().forEach((t) => t.stop());
      voiceStreamRef.current = null;
      voiceRecRef.current = null;
      voiceChunksRef.current = [];
      setIsRecordingVoice(false);
      setPlaying(false);
      if (mountedRef.current) notify("Error al grabar el micrófono. Comprueba la conexión e inténtalo de nuevo.", "error");
    };
    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0) voiceChunksRef.current.push(ev.data);
    };
    rec.onstop = () => {
      if (voiceTimerRef.current) { window.clearInterval(voiceTimerRef.current); voiceTimerRef.current = null; }
      stopMeter();
      voiceStreamRef.current?.getTracks().forEach((t) => t.stop());
      voiceStreamRef.current = null;
      voiceRecRef.current = null;
      setIsRecordingVoice(false);
      setPlaying(false);
      const durSec = Math.max(0.4, (performance.now() - startedAt) / 1000);
      const chunks = voiceChunksRef.current;
      voiceChunksRef.current = [];
      const blob = new Blob(chunks, { type: actualMime });
      if (chunks.length === 0 || blob.size === 0) {
        notify("No se capturó audio del micrófono. Comprueba que no esté silenciado.", "error");
        return;
      }
      setBusyVoiceover(true);
      void blob
        .arrayBuffer()
        .then(async (buf) => {
          const path = await api.saveVoiceoverFile(new Uint8Array(buf), actualMime);
          const info = await api.probeVideoInfo(path).catch(() => null);
          if (!mountedRef.current) return;
          const probedDur = info?.durationSeconds;
          const validProbed = typeof probedDur === "number" && Number.isFinite(probedDur) && probedDur > 0.1;
          const finalDur = validProbed ? probedDur : durSec;
          const cur = projectRef.current;
          const capturedId = voiceTargetTrackRef.current;
          const capturedTrack = capturedId ? cur.tracks.find((t) => t.id === capturedId) : undefined;
          let targetTrackId = capturedId && capturedTrack && !capturedTrack.locked
            ? capturedId
            : resolveAudioTrack(cur);
          if (capturedId && capturedTrack?.locked && targetTrackId !== capturedId) {
            notify(`La pista ${capturedTrack.label} se bloqueó durante la grabación; se movió a otra pista de audio.`, "info");
          }
          const clip: StudioClip = {
            id: makeClipId("vo"),
            trackId: targetTrackId,
            kind: "audio",
            name: "Voz en off",
            src: path,
            text: "",
            timelineStart: Number(voiceStartRef.current.toFixed(2)),
            duration: Number(finalDur.toFixed(2)),
            sourceStart: 0,
            sourceDuration: finalDur,
            speed: 1,
            volume: 1,
            muted: false,
            hasEmbeddedAudio: false,
            isVoice: true,
            scale: 1,
            posX: 50,
            posY: 50,
            opacity: 1,
            color: "#FFFFFF",
            fontSize: 32,
            words: [],
            ...DEFAULT_CLIP_FX,
            fingerprint: {
              originalName: `Voz en off.${actualMime.includes("mp4") || actualMime.includes("aac") ? "m4a" : actualMime.includes("ogg") ? "ogg" : actualMime.includes("wav") ? "wav" : "webm"}`,
              sizeBytes: blob.size,
              durationSec: Number(finalDur.toFixed(3)),
            },
          };
          onClipReady(clip, blob);
          notify(`Voz en off añadida (${clip.duration.toFixed(1)} s).`);
        })
        .catch((e) => {
          if (mountedRef.current) notify(String(e instanceof Error ? e.message : e), "error");
        })
        .finally(() => {
          if (mountedRef.current) setBusyVoiceover(false);
        });
    };

    rec.start(250);
    setIsRecordingVoice(true);
    setVoiceElapsed(0);
    if (getProjectDuration(projectRef.current.clips) > 0) setPlaying(true);
    voiceTimerRef.current = window.setInterval(() => setVoiceElapsed((performance.now() - startedAt) / 1000), 100);
  }, [onClipReady, projectRef, resolveAudioTrack, setPlaying, stopMeter, notify]);

  const toggleVoiceover = useCallback(async () => {
    if (countdown !== null) {
      if (countTimerRef.current) { window.clearInterval(countTimerRef.current); countTimerRef.current = null; }
      setCountdown(null);
      voiceStreamRef.current?.getTracks().forEach((t) => t.stop());
      voiceStreamRef.current = null;
      notify("Grabación de voz cancelada.", "info");
      return;
    }
    if (isRecordingVoice && voiceRecRef.current) {
      if (voiceRecRef.current.state !== "inactive") {
        try { voiceRecRef.current.stop(); } catch { /* ignore */ }
      }
      return;
    }
    if (busyVoiceover) return;
    const audioTrackCheck = resolveAudioTrack(projectRef.current);
    if (projectRef.current.tracks.find((t) => t.id === audioTrackCheck)?.locked) {
      return notify("La pista de audio destino está bloqueada.", "error");
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      return notify(
        "La grabación de voz requiere un navegador compatible con micrófono en HTTPS (o localhost).",
        "error"
      );
    }
    if (requestingRef.current) return;
    requestingRef.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      voiceStreamRef.current = stream;
      notify("Consejo: usa auriculares para grabar solo tu voz.", "info");
      let left = 3;
      setCountdown(left);
      countTimerRef.current = window.setInterval(() => {
        if (!mountedRef.current) {
          if (countTimerRef.current) { window.clearInterval(countTimerRef.current); countTimerRef.current = null; }
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        left -= 1;
        if (left <= 0) {
          if (countTimerRef.current) { window.clearInterval(countTimerRef.current); countTimerRef.current = null; }
          setCountdown(null);
          startCaptureNow(stream);
        } else {
          setCountdown(left);
        }
      }, 1000);
    } catch (e) {
      if (!mountedRef.current) return;
      const errName = e instanceof DOMException ? e.name : "";
      if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
        notify(
          "Permiso de micrófono denegado. Habilítalo en los ajustes del navegador (requiere HTTPS en móvil).",
          "error"
        );
      } else if (errName === "NotFoundError") {
        notify("No se detectó ningún micrófono conectado.", "error");
      } else if (errName === "NotReadableError") {
        notify("El micrófono está siendo usado por otra aplicación.", "error");
      } else {
        notify(`No se pudo acceder al micrófono: ${e instanceof Error ? e.message : String(e)}`, "error");
      }
    } finally {
      requestingRef.current = false;
    }
  }, [busyVoiceover, countdown, isRecordingVoice, projectRef, resolveAudioTrack, startCaptureNow, notify]);

  return {
    isRecordingVoice,
    countdown,
    voiceElapsed,
    micLevel,
    micClipping,
    busyVoiceover,
    toggleVoiceover,
  };
}

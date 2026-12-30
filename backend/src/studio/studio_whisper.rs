use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::process::Stdio;
use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::core::exec::{cache_dir, low_priority_command, try_acquire_heavy_job};
use crate::core::ffmpeg_bin::find_ffmpeg;
use crate::core::hw_caps::cpu_thread_count;
use crate::core::job_control::{clear_active_pid, is_cancelled, set_active_pid, unique_stamp};
use crate::core::models::SubtitleCue;
use crate::core::python_runtime::{find_vocal_model, probe_ai_runtime};
use crate::state::emit_event;

const SUBS_MARKER: &str = "DORY_SUBS_JSON:";
const PROG_MARKER: &str = "DORY_SUBS_PROG:";
pub const BEST_WHISPER_MODEL: &str = "large-v3-turbo";
const MAX_WHISPER_CLIP_SECS: f64 = 600.0;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleProgressEvent {
    pub stage: String,
    pub label: String,
    pub detail: Option<String>,
    pub percent: u8,
    pub clip_index: usize,
    pub clip_count: usize,
    pub step_current: Option<usize>,
    pub step_total: Option<usize>,
    pub cues_found: Option<usize>,
    pub eta_seconds: Option<u32>,
}

fn emit_sub_progress(
    stage: &str,
    label: &str,
    percent: u8,
    clip_index: usize,
    clip_count: usize,
    detail: Option<String>,
) {
    emit_event(
        "dory-subtitle-progress",
        SubtitleProgressEvent {
            stage: stage.to_string(),
            label: label.to_string(),
            detail,
            percent: percent.min(100),
            clip_index,
            clip_count,
            step_current: None,
            step_total: None,
            cues_found: None,
            eta_seconds: None,
        },
    );
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperClipInput {
    pub id: String,
    pub path: String,
    pub source_start: f64,
    pub source_duration: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperClipResult {
    pub id: String,
    pub cues: Vec<SubtitleCue>,
    pub error: Option<String>,
}

pub async fn generate_auto_subtitles_batch(
    clips: Vec<WhisperClipInput>,
    language: String,
    max_words: Option<u32>,
) -> Result<Vec<WhisperClipResult>, String> {
    crate::core::session::spawn_blocking_in_session(move || {
        if clips.is_empty() {
            return Ok(Vec::new());
        }
        let started_at = Instant::now();
        let _job = try_acquire_heavy_job("transcripción de subtítulos IA")?;
        // Reuse cached probe_ai_runtime() instead of spawning extra Python subprocesses
        let probe = probe_ai_runtime();
        let py = probe
            .python_bin
            .filter(|_| probe.has_whisper)
            .ok_or("Whisper no está instalado en el servidor.")?;
        let ffmpeg = find_ffmpeg().ok_or("FFmpeg no está instalado.")?;
        let cache = cache_dir();
        let mut temp_wavs: Vec<(String, String)> = Vec::new();
        let mut manifest: Vec<serde_json::Value> = Vec::new();
        let mut early_errors: Vec<WhisperClipResult> = Vec::new();

        let vocal_model_path = find_vocal_model()
            .filter(|_| probe.has_onnxruntime)
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        let use_vocal_sep = !vocal_model_path.is_empty();

        let total_clips = clips.len();
        for (ci, cl) in clips.iter().enumerate() {
            if is_cancelled() {
                for (_, w) in &temp_wavs {
                    let _ = fs::remove_file(w);
                }
                return Err("Transcripción cancelada.".to_string());
            }
            if cl.source_duration > MAX_WHISPER_CLIP_SECS {
                early_errors.push(WhisperClipResult {
                    id: cl.id.clone(),
                    cues: Vec::new(),
                    error: Some(format!(
                        "El clip dura {:.0} s (máx. {:.0} s por clip para transcripción automática). Divide el clip en tramos más cortos.",
                        cl.source_duration, MAX_WHISPER_CLIP_SECS
                    )),
                });
                continue;
            }
            let pct = ((ci as f64 / total_clips.max(1) as f64) * 5.0).round() as u8;
            emit_sub_progress(
                "extract",
                "Extrayendo audio…",
                pct,
                ci + 1,
                total_clips,
                if total_clips > 1 {
                    Some(format!("Clip {}/{}", ci + 1, total_clips))
                } else {
                    Some("Preparando pista de sonido".to_string())
                },
            );
            let wav_path = cache.join(format!("sub_tmp_{}.wav", unique_stamp()));
            let wav_str = wav_path.to_string_lossy().to_string();
            // Place -ss AFTER -i for sample-accurate audio slicing on .mov/AAC clips.
            // Extract stereo 44.1 kHz when MDX-Net vocal separation is active, otherwise mono 16 kHz.
            let mut ff_args = vec![
                "-y".into(), "-hide_banner".into(), "-loglevel".into(), "error".into(),
                "-i".into(), cl.path.clone(),
            ];
            if cl.source_start > 0.01 {
                ff_args.extend(["-ss".into(), format!("{:.3}", cl.source_start)]);
            }
            if cl.source_duration > 0.1 {
                ff_args.extend(["-t".into(), format!("{:.3}", cl.source_duration)]);
            }
            let (channels, sample_rate) = if use_vocal_sep { ("2", "44100") } else { ("1", "16000") };
            ff_args.extend([
                "-vn".into(),
                "-af".into(), "highpass=f=70".into(),
                "-ac".into(), channels.into(), "-ar".into(), sample_rate.into(),
                "-sample_fmt".into(), "s16".into(), wav_str.clone(),
            ]);
            let (ok, err_msg) = match low_priority_command(&ffmpeg)
                .args(&ff_args)
                .stdout(Stdio::null())
                .stderr(Stdio::piped())
                .spawn()
            {
                Ok(child) => {
                    if !set_active_pid(child.id()) {
                        let _ = child.wait_with_output();
                        let _ = fs::remove_file(&wav_path);
                        for (_, w) in &temp_wavs {
                            let _ = fs::remove_file(w);
                        }
                        return Err("Transcripción cancelada.".to_string());
                    }
                    let r = match child.wait_with_output() {
                        Ok(o) => {
                            let stderr = String::from_utf8_lossy(&o.stderr).trim().to_string();
                            (o.status.success(), stderr)
                        }
                        Err(e) => (false, e.to_string()),
                    };
                    clear_active_pid();
                    r
                }
                Err(e) => (false, e.to_string()),
            };
            if is_cancelled() {
                let _ = fs::remove_file(&wav_path);
                for (_, w) in &temp_wavs {
                    let _ = fs::remove_file(w);
                }
                return Err("Transcripción cancelada.".to_string());
            }
            if ok && wav_path.exists() {
                temp_wavs.push((cl.id.clone(), wav_str.clone()));
                manifest.push(serde_json::json!({ "id": cl.id, "wav": wav_str }));
            } else {
                let _ = fs::remove_file(&wav_path);
                tracing::warn!(clip_id = %cl.id, path = %cl.path, error = %err_msg, "Whisper FFmpeg audio extraction failed");
                early_errors.push(WhisperClipResult {
                    id: cl.id.clone(),
                    cues: Vec::new(),
                    error: Some(if err_msg.is_empty() {
                        "Sin pista de audio válida.".to_string()
                    } else {
                        format!("Error extrayendo audio: {err_msg}")
                    }),
                });
            }
        }
        if manifest.is_empty() {
            return Ok(early_errors);
        }

        let manifest_path = cache.join(format!("sub_batch_{}.json", unique_stamp()));
        let manifest_str = manifest_path.to_string_lossy().to_string();
        fs::write(&manifest_path, serde_json::to_string(&manifest).unwrap_or_default())
            .map_err(|e| {
                for (_, w) in &temp_wavs {
                    let _ = fs::remove_file(w);
                }
                format!("No se pudo preparar lote de transcripción: {e}")
            })?;

        let lang_arg = if language == "auto" { "" } else { language.as_str() };
        let mw = max_words.unwrap_or(0).to_string();
        let threads = cpu_thread_count().max(1).to_string();

        tracing::info!(
            model = BEST_WHISPER_MODEL,
            vocal_sep = use_vocal_sep,
            lang = if lang_arg.is_empty() { "auto" } else { lang_arg },
            max_words = %mw,
            clips = manifest.len(),
            threads = %threads,
            "Starting Whisper transcription batch"
        );

        emit_sub_progress(
            "loading",
            "Cargando motores de IA…",
            6,
            1,
            manifest.len(),
            Some(if use_vocal_sep {
                "Separador vocal + Whisper Large v3 Turbo".to_string()
            } else {
                "Whisper Large v3 Turbo".to_string()
            }),
        );

        let py_script = r#"
import gc, json, os, re, subprocess, sys, time, wave
import numpy as np
sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")
from faster_whisper import WhisperModel
from faster_whisper.vad import get_speech_timestamps, VadOptions

MAX_WORD_DUR = 1.4
PAUSE_SPLIT_SEC = 0.65
MAX_CUE_DUR = 3.6
SAMPLE_RATE = 16000

def emit_prog(stage, label, pct, clip_idx, clip_cnt, detail=None, step_cur=None, step_tot=None, cues_found=None, eta_sec=None):
    payload = {
        "stage": stage,
        "label": label,
        "percent": int(max(0, min(100, round(pct)))),
        "clipIndex": int(clip_idx),
        "clipCount": int(clip_cnt),
    }
    if detail is not None:
        payload["detail"] = detail
    if step_cur is not None:
        payload["stepCurrent"] = int(step_cur)
    if step_tot is not None:
        payload["stepTotal"] = int(step_tot)
    if cues_found is not None:
        payload["cuesFound"] = int(cues_found)
    if eta_sec is not None and eta_sec >= 0:
        payload["etaSeconds"] = int(round(eta_sec))
    sys.stderr.write("DORY_SUBS_PROG:" + json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stderr.flush()

HALLUC_RE = re.compile(
    r"(suscr[ií]bete|subt[ií]tulos?\s+(realizados?|por|de)|amara\.org|gracias\s+por\s+ver|dale\s+like|no\s+olvides\s+suscribirte|comunidad\s+de)",
    re.IGNORECASE,
)

def load_pcm16_wav(wav_path):
    with wave.open(wav_path, "rb") as wf:
        ch = wf.getnchannels()
        sr = wf.getframerate()
        raw = wf.readframes(wf.getnframes())
    data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    if ch == 2:
        data = data.reshape(-1, 2).T  # (2, N)
    return data, sr, ch

def stft_np(x, n_fft, hop):
    win = np.hanning(n_fft + 1)[:-1].astype(np.float32)
    pad = n_fft // 2
    x_pad = np.pad(x, (pad, pad), mode="reflect")
    n_frames = 1 + (len(x_pad) - n_fft) // hop
    s0 = x_pad.strides[0]
    frames = np.lib.stride_tricks.as_strided(
        x_pad, shape=(n_frames, n_fft), strides=(s0 * hop, s0)
    ) * win[None, :]
    return np.fft.rfft(frames, n=n_fft, axis=1).T

def istft_np(spec, n_fft, hop, length):
    win = np.hanning(n_fft + 1)[:-1].astype(np.float32)
    frames = np.fft.irfft(spec.T, n=n_fft, axis=1).astype(np.float32) * win[None, :]
    n_frames = frames.shape[0]
    total_len = n_fft + (n_frames - 1) * hop
    y = np.zeros(total_len, dtype=np.float32)
    wsum = np.zeros(total_len, dtype=np.float32)
    w2 = win * win
    for i in range(n_frames):
        off = i * hop
        y[off:off+n_fft] += frames[i]
        wsum[off:off+n_fft] += w2
    mask = wsum > 1e-8
    y[mask] /= wsum[mask]
    pad = n_fft // 2
    return y[pad:pad+length]

def separate_vocals_mdx_file(wav_path, sess, ffmpeg_bin, on_step=None, n_fft=7680, hop=1024, dim_f=3072, dim_t=256, overlap=0.10):
    """Streams a stereo 44.1 kHz WAV in overlapping windows so peak RAM stays small even for long clips."""
    chunk_samples = hop * (dim_t - 1)
    step = max(1, int(chunk_samples * (1.0 - overlap)))
    n_bins = n_fft // 2 + 1
    fade = np.hanning(chunk_samples).astype(np.float32)
    inp_name = sess.get_inputs()[0].name
    out_name = sess.get_outputs()[0].name

    with wave.open(wav_path, "rb") as wf:
        orig_len = wf.getnframes()
        starts = list(range(0, max(1, orig_len - chunk_samples + step), step))
        total_steps = len(starts)
        t0 = time.time()
        if on_step is not None:
            on_step(0, total_steps, None)

        tail_samples = chunk_samples - step
        prev_tail_y = np.zeros(tail_samples, dtype=np.float32)
        prev_tail_w = np.zeros(tail_samples, dtype=np.float32)
        ff = subprocess.Popen(
            [
                ffmpeg_bin, "-v", "error",
                "-f", "f32le", "-ar", "44100", "-ac", "1", "-i", "pipe:0",
                "-ar", "16000", "-ac", "1", "-f", "f32le", "pipe:1",
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        import threading
        out_chunks = []
        err_chunks = []
        def _drain_stdout():
            while True:
                b = ff.stdout.read(65536)
                if not b:
                    break
                out_chunks.append(b)
        def _drain_stderr():
            while True:
                b = ff.stderr.read(4096)
                if not b:
                    break
                if len(err_chunks) < 16:
                    err_chunks.append(b)
        reader = threading.Thread(target=_drain_stdout, daemon=True)
        err_reader = threading.Thread(target=_drain_stderr, daemon=True)
        reader.start()
        err_reader.start()

        try:
            for step_idx, st in enumerate(starts):
                wf.setpos(min(st, orig_len))
                raw = wf.readframes(chunk_samples)
                arr = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
                if arr.size == 0:
                    break
                seg2 = arr.reshape(-1, 2).T
                valid_len = seg2.shape[1]
                if valid_len < chunk_samples:
                    seg2 = np.pad(seg2, ((0, 0), (0, chunk_samples - valid_len)))
                sL = stft_np(seg2[0], n_fft, hop)[:dim_f, :dim_t]
                sR = stft_np(seg2[1], n_fft, hop)[:dim_f, :dim_t]
                if sL.shape[1] < dim_t:
                    p = dim_t - sL.shape[1]
                    sL = np.pad(sL, ((0, 0), (0, p)))
                    sR = np.pad(sR, ((0, 0), (0, p)))
                x = np.stack([sL.real, sL.imag, sR.real, sR.imag], axis=0).astype(np.float32)[None, ...]
                pred = sess.run([out_name], {inp_name: x})[0][0]
                pL = np.zeros((n_bins, dim_t), dtype=np.complex64)
                pR = np.zeros((n_bins, dim_t), dtype=np.complex64)
                pL[:dim_f, :] = pred[0] + 1j * pred[1]
                pR[:dim_f, :] = pred[2] + 1j * pred[3]
                yL = istft_np(pL, n_fft, hop, chunk_samples)
                yR = istft_np(pR, n_fft, hop, chunk_samples)
                ym = ((yL + yR) * 0.5) * fade
                wm = fade.copy()
                if step_idx > 0 and tail_samples > 0:
                    ov = min(tail_samples, valid_len)
                    ym[:ov] += prev_tail_y[:ov]
                    wm[:ov] += prev_tail_w[:ov]
                emit_len = min(step, valid_len) if step_idx < total_steps - 1 else valid_len
                if emit_len > 0:
                    blk = ym[:emit_len].copy()
                    mask = wm[:emit_len] > 1e-6
                    blk[mask] /= wm[:emit_len][mask]
                    ff.stdin.write(blk.astype(np.float32).tobytes())
                if tail_samples > 0:
                    prev_tail_y = ym[step:step+tail_samples].copy()
                    prev_tail_w = wm[step:step+tail_samples].copy()
                    if prev_tail_y.shape[0] < tail_samples:
                        pad_n = tail_samples - prev_tail_y.shape[0]
                        prev_tail_y = np.pad(prev_tail_y, (0, pad_n))
                        prev_tail_w = np.pad(prev_tail_w, (0, pad_n))
                if on_step is not None:
                    elapsed = time.time() - t0
                    done = step_idx + 1
                    eta_sep = (elapsed / done) * (total_steps - done) if done > 0 else None
                    on_step(done, total_steps, eta_sep)
        finally:
            try:
                if ff.stdin:
                    ff.stdin.close()
            except Exception:
                pass
            reader.join(timeout=120)
            err_reader.join(timeout=10)
            rc = ff.wait()
            stderr_b = b"".join(err_chunks)
        if rc != 0:
            raise RuntimeError(f"FFmpeg resample falló: {stderr_b.decode('utf-8', 'ignore').strip()}")
        raw_out = b"".join(out_chunks)
        return np.frombuffer(raw_out, dtype=np.float32).copy()

def sanitize_word(word_obj, max_sec, offset=0.0):
    wt = (word_obj.word or "").strip()
    if not wt:
        return None
    ws = max(0.0, min(max_sec, round(offset + float(word_obj.start), 2)))
    we = max(ws + 0.05, min(max_sec, round(offset + float(word_obj.end), 2)))
    if we - ws > MAX_WORD_DUR:
        est = min(MAX_WORD_DUR, max(0.35, len(wt) * 0.15))
        we = min(max_sec, round(ws + est, 2))
    return {"word": wt, "start": ws, "end": max(ws + 0.05, we)}

def enforce_monotonic(words, max_sec):
    out = []
    for w in words:
        ws = w["start"]
        we = w["end"]
        if out and ws < out[-1]["end"]:
            ws = out[-1]["end"]
        if ws >= max_sec:
            continue
        we = max(ws + 0.05, min(max_sec, we))
        out.append({"word": w["word"], "start": round(ws, 2), "end": round(we, 2)})
    return out

def split_into_cues(words, max_words, start_idx):
    cues = []
    idx = start_idx
    if not words:
        return cues, idx
    groups = []
    cur = []
    for w in words:
        if cur:
            gap = w["start"] - cur[-1]["end"]
            dur_if_added = w["end"] - cur[0]["start"]
            hit_words = max_words > 0 and len(cur) >= max_words
            hit_pause = gap > PAUSE_SPLIT_SEC
            hit_dur = max_words > 0 and dur_if_added > MAX_CUE_DUR
            if hit_words or hit_pause or hit_dur:
                groups.append(cur)
                cur = []
        cur.append(w)
    if cur:
        groups.append(cur)
    for g in groups:
        idx += 1
        cs = g[0]["start"]
        ce = max(cs + 0.12, g[-1]["end"])
        cues.append({
            "id": f"cue-{idx}",
            "start": round(cs, 2),
            "end": round(ce, 2),
            "text": " ".join(c["word"] for c in g),
            "words": g,
        })
    return cues, idx

manifest_path, model_size, lang, max_words, vocal_model, ffmpeg_bin = (
    sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), sys.argv[5], sys.argv[6]
)
with open(manifest_path, "r", encoding="utf-8") as f:
    items = json.load(f)

threads = max(1, int(os.environ.get("DORY_WHISPER_THREADS", os.cpu_count() or 2)))
model_dir = os.environ.get("DORY_WHISPER_CACHE", "/data/cache/whisper")
os.makedirs(model_dir, exist_ok=True)
n_items = max(1, len(items))

# Phase 1: Run vocal separation across clips FIRST and free the ONNX session
# BEFORE loading WhisperModel so Kim_Vocal_2 and large-v3-turbo never coexist in RAM!
prepared_audio = {}
prep_errors = {}
use_vocal_cfg = bool(vocal_model and os.path.isfile(vocal_model))
if use_vocal_cfg:
    emit_prog("loading", "Cargando separador vocal…", 7, 1, n_items, "Kim Vocal 2 ONNX")
    import onnxruntime as ort
    so = ort.SessionOptions()
    so.intra_op_num_threads = threads
    so.inter_op_num_threads = 1
    vocal_sess = ort.InferenceSession(vocal_model, sess_options=so, providers=["CPUExecutionProvider"])
    for item_idx, item in enumerate(items):
        cid = item["id"]
        clip_num = item_idx + 1
        base_pct = 8.0 + (item_idx / n_items) * 44.0
        span_pct = 44.0 / n_items
        try:
            with wave.open(item["wav"], "rb") as wf:
                ch = wf.getnchannels()
                sr = wf.getframerate()
                n_frames = wf.getnframes()
            if ch == 2 and sr == 44100:
                def on_sep_step(done, total, eta_sep):
                    frac = done / max(1, total)
                    pct = base_pct + frac * span_pct
                    detail = f"Ventana {done}/{total}" if done > 0 else f"0/{total} ventanas"
                    emit_prog("vocal_sep", "Limpiando música y ruido…", pct, clip_num, n_items, detail=detail, step_cur=done, step_tot=total, eta_sec=eta_sep)
                t_sep = time.time()
                prepared_audio[cid] = (separate_vocals_mdx_file(item["wav"], vocal_sess, ffmpeg_bin, on_step=on_sep_step), 0.28)
                sys.stderr.write(f"[dory-whisper] vocal_sep clip={cid} elapsed={time.time()-t_sep:.1f}s\n")
            else:
                data, sr, ch = load_pcm16_wav(item["wav"])
                prepared_audio[cid] = (data if ch == 1 else data.mean(axis=0).astype(np.float32), 0.18)
        except Exception as exc:
            prep_errors[cid] = str(exc)
    del vocal_sess
    gc.collect()

emit_prog("loading", "Cargando Whisper Large v3 Turbo…", 54 if use_vocal_cfg else 9, 1, n_items, "Preparando transcripción")
model = WhisperModel(
    model_size,
    device="cpu",
    compute_type="int8",
    cpu_threads=threads,
    num_workers=1,
    download_root=model_dir,
)

results = []
total_cues_global = 0
for item_idx, item in enumerate(items):
    cid = item["id"]
    clip_num = item_idx + 1
    if cid in prep_errors:
        results.append({"id": cid, "cues": [], "error": prep_errors[cid]})
        continue
    start_floor = 55.0 if use_vocal_cfg else 10.0
    base_pct = start_floor + (item_idx / n_items) * (98.0 - start_floor)
    span_pct = (98.0 - start_floor) / n_items
    try:
        if cid in prepared_audio:
            audio, vad_th = prepared_audio.pop(cid)
            vad_start, vad_end = base_pct, base_pct + span_pct * 0.10
            asr_start, asr_end = vad_end, base_pct + span_pct * 0.99
        else:
            data, sr, ch = load_pcm16_wav(item["wav"])
            vad_start, vad_end = base_pct, base_pct + span_pct * 0.08
            asr_start, asr_end = vad_end, base_pct + span_pct * 0.99
            audio = data if ch == 1 else data.mean(axis=0).astype(np.float32)
            vad_th = 0.18

        max_sec = max(0.2, len(audio) / float(SAMPLE_RATE))

        emit_prog("vad", "Detectando tramos de voz…", vad_start + (vad_end - vad_start) * 0.4, clip_num, n_items, "Analizando pausas y voz", cues_found=total_cues_global)
        # Manual Silero VAD chunking preserves exact sample offsets and prevents
        # faster-whisper's internal vad_filter from collapsing long stretches of speech.
        vad_segs = get_speech_timestamps(
            audio,
            VadOptions(
                threshold=vad_th,
                min_speech_duration_ms=150,
                min_silence_duration_ms=550,
                speech_pad_ms=200,
            ),
        )
        merged = []
        for seg in vad_segs:
            st, en = int(seg["start"]), int(seg["end"])
            if merged and (st - merged[-1][1]) <= int(1.4 * SAMPLE_RATE) and (en - merged[-1][0]) <= int(18.0 * SAMPLE_RATE):
                merged[-1][1] = en
            else:
                merged.append([st, en])

        valid_chunks = [(a, b) for a, b in merged if (b - a) >= int(0.35 * SAMPLE_RATE)]
        n_chunks = len(valid_chunks)
        total_speech_samples = max(1, sum(b - a for a, b in valid_chunks))
        emit_prog(
            "vad",
            "Tramos de voz detectados",
            vad_end,
            clip_num,
            n_items,
            detail=f"{n_chunks} tramo(s) con voz",
            step_cur=0,
            step_tot=n_chunks,
            cues_found=total_cues_global,
            eta_sec=max(4.0, (total_speech_samples / float(SAMPLE_RATE)) * 0.7) if n_chunks > 0 else 1,
        )

        cues = []
        idx = 0
        last_norm = ""
        t_asr = time.time()
        done_samples = 0
        last_emit_ts = 0.0
        for ck_idx, (a, b) in enumerate(valid_chunks):
            chunk_len = b - a
            chunk = audio[a:b]
            off = a / float(SAMPLE_RATE)
            elapsed_asr = time.time() - t_asr
            rate = (done_samples / elapsed_asr) if (done_samples > 0 and elapsed_asr > 0.2) else (SAMPLE_RATE / 0.75)
            eta_asr = max(0.0, (total_speech_samples - done_samples) / max(1.0, rate))
            emit_prog(
                "asr",
                "Transcribiendo con IA…",
                asr_start + (done_samples / total_speech_samples) * (asr_end - asr_start),
                clip_num,
                n_items,
                detail=f"Tramo {ck_idx + 1}/{n_chunks}",
                step_cur=ck_idx + 1,
                step_tot=n_chunks,
                cues_found=total_cues_global + len(cues),
                eta_sec=eta_asr,
            )
            kwargs = {
                "beam_size": 5,
                "best_of": 5,
                "temperature": (0.0, 0.2, 0.4, 0.6, 0.8),
                "compression_ratio_threshold": 2.2,
                "no_speech_threshold": 0.72,
                "word_timestamps": True,
                "condition_on_previous_text": False,
                "vad_filter": False,
            }
            if lang:
                kwargs["language"] = lang
            segments, _ = model.transcribe(chunk, **kwargs)
            for seg in segments:
                txt = (seg.text or "").strip()
                if not txt:
                    continue
                if seg.no_speech_prob > 0.72 or seg.avg_logprob < -1.15:
                    continue
                if HALLUC_RE.search(txt) and len(txt.split()) <= 6:
                    continue
                norm = re.sub(r"\W+", "", txt.lower())
                if norm and norm == last_norm and len(txt.split()) >= 3:
                    continue
                last_norm = norm
                raw_words = [sw for w in (seg.words or []) if (sw := sanitize_word(w, max_sec, off)) is not None]
                words = enforce_monotonic(raw_words, max_sec)
                if words:
                    seg_cues, idx = split_into_cues(words, max_words, idx)
                    cues.extend(seg_cues)
                else:
                    idx += 1
                    s = max(0.0, min(max_sec, round(off + float(seg.start), 2)))
                    e = max(s + 0.25, min(max_sec, round(off + float(seg.end), 2)))
                    cues.append({"id": f"cue-{idx}", "start": s, "end": e, "text": txt, "words": []})

                now_ts = time.time()
                if now_ts - last_emit_ts >= 0.4:
                    last_emit_ts = now_ts
                    inner = min(chunk_len, int(float(seg.end) * SAMPLE_RATE))
                    cur_samples = min(total_speech_samples, done_samples + inner)
                    elapsed_now = now_ts - t_asr
                    rate_now = (cur_samples / elapsed_now) if elapsed_now > 0.2 else rate
                    eta_now = max(0.0, (total_speech_samples - cur_samples) / max(1.0, rate_now))
                    emit_prog(
                        "asr",
                        "Transcribiendo con IA…",
                        asr_start + (cur_samples / total_speech_samples) * (asr_end - asr_start),
                        clip_num,
                        n_items,
                        detail=f"Tramo {ck_idx + 1}/{n_chunks}",
                        step_cur=ck_idx + 1,
                        step_tot=n_chunks,
                        cues_found=total_cues_global + len(cues),
                        eta_sec=eta_now,
                    )
            done_samples += chunk_len

        total_cues_global += len(cues)
        emit_prog(
            "asr",
            "Transcribiendo con IA…",
            asr_end,
            clip_num,
            n_items,
            detail=f"{len(cues)} subtítulo(s) en clip",
            step_cur=n_chunks,
            step_tot=n_chunks,
            cues_found=total_cues_global,
            eta_sec=0 if clip_num == n_items else None,
        )
        sys.stderr.write(f"[dory-whisper] asr clip={cid} chunks={len(merged)} cues={len(cues)} elapsed={time.time()-t_asr:.1f}s\n")
        for i in range(len(cues) - 1):
            if cues[i]["end"] > cues[i + 1]["start"]:
                cues[i]["end"] = max(cues[i]["start"] + 0.1, round(cues[i + 1]["start"], 2))
        results.append({"id": cid, "cues": cues, "error": None})
    except Exception as exc:
        results.append({"id": cid, "cues": [], "error": str(exc)})
emit_prog("done", "Finalizando subtítulos…", 99, n_items, n_items, f"{total_cues_global} subtítulo(s) listos", cues_found=total_cues_global, eta_sec=0)
print("DORY_SUBS_JSON:" + json.dumps(results, ensure_ascii=False))
"#;

        let py_child = low_priority_command(&py.to_string_lossy())
            .env("PYTHONIOENCODING", "utf-8")
            .env("OMP_NUM_THREADS", &threads)
            .env("DORY_WHISPER_THREADS", &threads)
            .env("OMP_WAIT_POLICY", "PASSIVE")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .args([
                "-c",
                py_script,
                &manifest_str,
                BEST_WHISPER_MODEL,
                lang_arg,
                &mw,
                &vocal_model_path,
                &ffmpeg,
            ])
            .spawn();
        let run_res = match py_child {
            Ok(mut child) => {
                if !set_active_pid(child.id()) {
                    let _ = child.wait();
                    let _ = fs::remove_file(&manifest_path);
                    for (_, w) in &temp_wavs {
                        let _ = fs::remove_file(w);
                    }
                    return Err("Transcripción cancelada.".to_string());
                }
                let stdout_pipe = child.stdout.take();
                let stderr_pipe = child.stderr.take();
                let stdout_handle = std::thread::spawn(move || {
                    let mut buf = String::new();
                    if let Some(mut s) = stdout_pipe {
                        let _ = s.read_to_string(&mut buf);
                    }
                    buf
                });
                let mut err_lines: Vec<String> = Vec::new();
                if let Some(se) = stderr_pipe {
                    for line in BufReader::new(se).lines().map_while(Result::ok) {
                        if let Some(json_str) = line.strip_prefix(PROG_MARKER) {
                            if let Ok(val) = serde_json::from_str::<serde_json::Value>(json_str) {
                                emit_event("dory-subtitle-progress", val);
                            }
                        } else if line.contains("[dory-whisper]") {
                            tracing::info!(stage = %line, "Whisper stage metrics");
                        } else if !line.trim().is_empty() {
                            err_lines.push(line);
                        }
                    }
                }
                let status = child.wait();
                clear_active_pid();
                let stdout = stdout_handle.join().unwrap_or_default();
                status.map(|st| (st, stdout, err_lines.join("\n")))
            }
            Err(e) => Err(e),
        };
        let _ = fs::remove_file(&manifest_path);
        for (_, w) in temp_wavs {
            let _ = fs::remove_file(w);
        }
        if is_cancelled() {
            return Err("Transcripción cancelada.".to_string());
        }
        let (status, stdout, stderr) =
            run_res.map_err(|e| format!("No se pudieron generar los subtítulos: {e}"))?;
        if !status.success() {
            let stderr = stderr.trim().to_string();
            tracing::error!(elapsed_ms = started_at.elapsed().as_millis() as u64, error = %stderr, "Whisper process failed");
            return Err(format!("Error generando subtítulos: {stderr}"));
        }
        let json_payload = stdout
            .lines()
            .rev()
            .find_map(|l| l.strip_prefix(SUBS_MARKER))
            .ok_or_else(|| "La transcripción no devolvió subtítulos válidos.".to_string())?;
        let mut parsed: Vec<WhisperClipResult> = serde_json::from_str(json_payload)
            .map_err(|e| format!("No se pudieron leer los subtítulos: {e}"))?;
        let total_cues: usize = parsed.iter().map(|r| r.cues.len()).sum();
        let err_count = parsed.iter().filter(|r| r.error.is_some()).count();
        emit_sub_progress(
            "done",
            "Subtítulos listos",
            100,
            manifest.len(),
            manifest.len(),
            Some(format!("{total_cues} subtítulo(s) generados")),
        );
        tracing::info!(
            model = BEST_WHISPER_MODEL,
            elapsed_ms = started_at.elapsed().as_millis() as u64,
            total_cues,
            err_count,
            "Finished Whisper transcription batch"
        );
        parsed.extend(early_errors);
        Ok(parsed)
    })
    .await
    .map_err(|e| e.to_string())?
}

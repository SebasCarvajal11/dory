use std::fs;
use std::process::Stdio;
use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::core::exec::{cache_dir, low_priority_command, try_acquire_heavy_job};
use crate::core::ffmpeg_bin::find_ffmpeg;
use crate::core::job_control::{clear_active_pid, is_cancelled, set_active_pid, unique_stamp};
use crate::core::models::SubtitleCue;
use crate::core::python_runtime::{find_python_for_module, find_vocal_model};

const SUBS_MARKER: &str = "DORY_SUBS_JSON:";
pub const BEST_WHISPER_MODEL: &str = "large-v3-turbo";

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
        let py = find_python_for_module("faster_whisper")
            .ok_or("Whisper no está instalado en el servidor.")?;
        let ffmpeg = find_ffmpeg().ok_or("FFmpeg no está instalado.")?;
        let cache = cache_dir();
        let mut temp_wavs: Vec<(String, String)> = Vec::new();
        let mut manifest: Vec<serde_json::Value> = Vec::new();
        let mut early_errors: Vec<WhisperClipResult> = Vec::new();

        let vocal_model_path = find_vocal_model()
            .filter(|_| find_python_for_module("onnxruntime").is_some())
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        let use_vocal_sep = !vocal_model_path.is_empty();

        for cl in &clips {
            if is_cancelled() {
                for (_, w) in &temp_wavs {
                    let _ = fs::remove_file(w);
                }
                return Err("Transcripción cancelada.".to_string());
            }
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
                    set_active_pid(child.id());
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
        let threads = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
            .max(2)
            .to_string();

        tracing::info!(
            model = BEST_WHISPER_MODEL,
            vocal_sep = use_vocal_sep,
            lang = if lang_arg.is_empty() { "auto" } else { lang_arg },
            max_words = %mw,
            clips = manifest.len(),
            threads = %threads,
            "Starting Whisper transcription batch"
        );

        let py_script = r#"
import json, os, re, subprocess, sys, time, wave
import numpy as np
sys.stdout.reconfigure(encoding="utf-8")
from faster_whisper import WhisperModel
from faster_whisper.vad import get_speech_timestamps, VadOptions

MAX_WORD_DUR = 1.4
PAUSE_SPLIT_SEC = 0.65
MAX_CUE_DUR = 3.6
SAMPLE_RATE = 16000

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

def separate_vocals_mdx(stereo_44k, sess, n_fft=7680, hop=1024, dim_f=3072, dim_t=256, overlap=0.10):
    orig_len = stereo_44k.shape[1]
    chunk_samples = hop * (dim_t - 1)
    step = max(1, int(chunk_samples * (1.0 - overlap)))
    n_bins = n_fft // 2 + 1
    out = np.zeros_like(stereo_44k, dtype=np.float32)
    weight = np.zeros(orig_len, dtype=np.float32)
    fade = np.hanning(chunk_samples).astype(np.float32)
    inp_name = sess.get_inputs()[0].name
    out_name = sess.get_outputs()[0].name

    starts = list(range(0, max(1, orig_len - chunk_samples + step), step))
    for st in starts:
        en = st + chunk_samples
        if en > orig_len:
            seg = np.pad(stereo_44k[:, st:orig_len], ((0, 0), (0, en - orig_len)))
            valid_len = orig_len - st
        else:
            seg = stereo_44k[:, st:en]
            valid_len = chunk_samples
        sL = stft_np(seg[0], n_fft, hop)[:dim_f, :dim_t]
        sR = stft_np(seg[1], n_fft, hop)[:dim_f, :dim_t]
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
        out[0, st:st+valid_len] += yL[:valid_len] * fade[:valid_len]
        out[1, st:st+valid_len] += yR[:valid_len] * fade[:valid_len]
        weight[st:st+valid_len] += fade[:valid_len]
    m = weight > 1e-6
    out[:, m] /= weight[m]
    return ((out[0] + out[1]) * 0.5).astype(np.float32)

def resample_hq_to_16k(mono_44k, ffmpeg_bin):
    proc = subprocess.run(
        [
            ffmpeg_bin, "-v", "error",
            "-f", "f32le", "-ar", "44100", "-ac", "1", "-i", "pipe:0",
            "-ar", "16000", "-ac", "1", "-f", "f32le", "pipe:1",
        ],
        input=mono_44k.astype(np.float32).tobytes(),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=True,
    )
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()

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

threads = max(2, int(os.environ.get("DORY_WHISPER_THREADS", os.cpu_count() or 4)))
model_dir = os.environ.get("DORY_WHISPER_CACHE", "/data/cache/whisper")
os.makedirs(model_dir, exist_ok=True)

vocal_sess = None
if vocal_model and os.path.isfile(vocal_model):
    import onnxruntime as ort
    so = ort.SessionOptions()
    so.intra_op_num_threads = threads
    so.inter_op_num_threads = 1
    vocal_sess = ort.InferenceSession(vocal_model, sess_options=so, providers=["CPUExecutionProvider"])

model = WhisperModel(
    model_size,
    device="cpu",
    compute_type="int8",
    cpu_threads=threads,
    num_workers=1,
    download_root=model_dir,
)

results = []
for item in items:
    cid = item["id"]
    try:
        data, sr, ch = load_pcm16_wav(item["wav"])
        if vocal_sess is not None and ch == 2 and sr == 44100:
            t_sep = time.time()
            voc_44k = separate_vocals_mdx(data, vocal_sess)
            audio = resample_hq_to_16k(voc_44k, ffmpeg_bin)
            vad_th = 0.28
            sys.stderr.write(f"[dory-whisper] vocal_sep clip={cid} elapsed={time.time()-t_sep:.1f}s\n")
        else:
            audio = data if ch == 1 else data.mean(axis=0).astype(np.float32)
            vad_th = 0.18

        max_sec = max(0.2, len(audio) / float(SAMPLE_RATE))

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

        cues = []
        idx = 0
        last_norm = ""
        t_asr = time.time()
        for a, b in merged:
            if b - a < int(0.35 * SAMPLE_RATE):
                continue
            chunk = audio[a:b]
            off = a / float(SAMPLE_RATE)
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

        sys.stderr.write(f"[dory-whisper] asr clip={cid} chunks={len(merged)} cues={len(cues)} elapsed={time.time()-t_asr:.1f}s\n")
        for i in range(len(cues) - 1):
            if cues[i]["end"] > cues[i + 1]["start"]:
                cues[i]["end"] = max(cues[i]["start"] + 0.1, round(cues[i + 1]["start"], 2))
        results.append({"id": cid, "cues": cues, "error": None})
    except Exception as exc:
        results.append({"id": cid, "cues": [], "error": str(exc)})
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
        let output = match py_child {
            Ok(child) => {
                set_active_pid(child.id());
                let res = child.wait_with_output();
                clear_active_pid();
                res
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
        let output = output.map_err(|e| format!("No se pudieron generar los subtítulos: {e}"))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            tracing::error!(elapsed_ms = started_at.elapsed().as_millis() as u64, error = %stderr, "Whisper process failed");
            return Err(format!("Error generando subtítulos: {stderr}"));
        }
        let py_stderr = String::from_utf8_lossy(&output.stderr);
        for line in py_stderr.lines() {
            if line.contains("[dory-whisper]") {
                tracing::info!(stage = %line, "Whisper stage metrics");
            }
        }
        let stdout = String::from_utf8_lossy(&output.stdout);
        let json_payload = stdout
            .lines()
            .rev()
            .find_map(|l| l.strip_prefix(SUBS_MARKER))
            .ok_or_else(|| "La transcripción no devolvió subtítulos válidos.".to_string())?;
        let mut parsed: Vec<WhisperClipResult> = serde_json::from_str(json_payload)
            .map_err(|e| format!("No se pudieron leer los subtítulos: {e}"))?;
        let total_cues: usize = parsed.iter().map(|r| r.cues.len()).sum();
        let err_count = parsed.iter().filter(|r| r.error.is_some()).count();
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

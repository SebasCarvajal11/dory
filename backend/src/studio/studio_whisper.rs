use std::fs;
use std::process::Stdio;
use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::core::exec::{cache_dir, low_priority_command, try_acquire_heavy_job};
use crate::core::ffmpeg_bin::find_ffmpeg;
use crate::core::job_control::{clear_active_pid, is_cancelled, set_active_pid, unique_stamp};
use crate::core::models::SubtitleCue;
use crate::core::python_runtime::find_python_for_module;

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
    tokio::task::spawn_blocking(move || {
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
            // Use only a gentle 70 Hz high-pass filter (no dynaudnorm) to preserve natural voice/music dynamics.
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
            ff_args.extend([
                "-vn".into(),
                "-af".into(), "highpass=f=70".into(),
                "-ac".into(), "1".into(), "-ar".into(), "16000".into(),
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
            lang = if lang_arg.is_empty() { "auto" } else { lang_arg },
            max_words = %mw,
            clips = manifest.len(),
            threads = %threads,
            "Starting Whisper transcription batch"
        );

        let py_script = r#"
import json, os, sys, wave
import numpy as np
sys.stdout.reconfigure(encoding="utf-8")
from faster_whisper import WhisperModel

MAX_WORD_DUR = 1.4
PAUSE_SPLIT_SEC = 0.65
MAX_CUE_DUR = 3.6
SAMPLE_RATE = 16000

def load_pcm16_mono(wav_path):
    with wave.open(wav_path, "rb") as wf:
        raw = wf.readframes(wf.getnframes())
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0

def sanitize_word(word_obj, max_sec):
    wt = (word_obj.word or "").strip()
    if not wt:
        return None
    ws = max(0.0, min(max_sec, round(float(word_obj.start), 2)))
    we = max(ws + 0.05, min(max_sec, round(float(word_obj.end), 2)))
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

manifest_path, model_size, lang, max_words = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
with open(manifest_path, "r", encoding="utf-8") as f:
    items = json.load(f)

threads = max(2, int(os.environ.get("DORY_WHISPER_THREADS", os.cpu_count() or 4)))
model_dir = os.environ.get("DORY_WHISPER_CACHE", "/data/cache/whisper")
os.makedirs(model_dir, exist_ok=True)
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
        audio = load_pcm16_mono(item["wav"])
        max_sec = max(0.2, len(audio) / float(SAMPLE_RATE))
        # Verified on real ARM64 audio: VAD(0.35, pad=200) prevents hallucinations on music/silence
        # and keeps exact speech alignment without hallucination_silence_threshold dropping real lines.
        kwargs = {
            "beam_size": 5,
            "best_of": 5,
            "temperature": (0.0, 0.2, 0.4, 0.6, 0.8, 1.0),
            "word_timestamps": True,
            "condition_on_previous_text": False,
            "vad_filter": True,
            "vad_parameters": {
                "threshold": 0.35,
                "min_speech_duration_ms": 150,
                "min_silence_duration_ms": 650,
                "speech_pad_ms": 200,
            },
        }
        if lang:
            kwargs["language"] = lang
        segments, _ = model.transcribe(audio, **kwargs)
        cues = []
        idx = 0
        for seg in segments:
            raw_words = [sw for w in (seg.words or []) if (sw := sanitize_word(w, max_sec)) is not None]
            words = enforce_monotonic(raw_words, max_sec)
            if words:
                seg_cues, idx = split_into_cues(words, max_words, idx)
                cues.extend(seg_cues)
            else:
                t = (seg.text or "").strip()
                if t:
                    idx += 1
                    s = max(0.0, min(max_sec, round(float(seg.start), 2)))
                    e = max(s + 0.25, min(max_sec, round(float(seg.end), 2)))
                    cues.append({"id": f"cue-{idx}", "start": s, "end": e, "text": t, "words": []})
        # Ensure consecutive cues never overlap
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
            .args(["-c", py_script, &manifest_str, BEST_WHISPER_MODEL, lang_arg, &mw])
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

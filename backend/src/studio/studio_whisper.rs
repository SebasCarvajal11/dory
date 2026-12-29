use std::fs;
use std::process::Stdio;

use serde::{Deserialize, Serialize};

use crate::core::exec::{cache_dir, low_priority_command, try_acquire_heavy_job};
use crate::core::ffmpeg_bin::find_ffmpeg;
use crate::core::job_control::{clear_active_pid, is_cancelled, set_active_pid, unique_stamp};
use crate::core::models::SubtitleCue;
use crate::core::python_runtime::find_python_for_module;

const SUBS_MARKER: &str = "DORY_SUBS_JSON:";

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
    model_size: String,
    language: String,
    max_words: Option<u32>,
) -> Result<Vec<WhisperClipResult>, String> {
    tokio::task::spawn_blocking(move || {
        if clips.is_empty() {
            return Ok(Vec::new());
        }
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
            let mut ff_args = vec![
                "-y".into(), "-hide_banner".into(), "-loglevel".into(), "error".into(),
            ];
            if cl.source_start > 0.01 {
                ff_args.extend(["-ss".into(), format!("{:.3}", cl.source_start)]);
            }
            if cl.source_duration > 0.1 {
                ff_args.extend(["-t".into(), format!("{:.3}", cl.source_duration)]);
            }
            ff_args.extend([
                "-i".into(), cl.path.clone(),
                "-vn".into(), "-ac".into(), "1".into(), "-ar".into(), "16000".into(),
                "-sample_fmt".into(), "s16".into(), wav_str.clone(),
            ]);
            let ok = match low_priority_command(&ffmpeg)
                .args(&ff_args)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            {
                Ok(child) => {
                    set_active_pid(child.id());
                    let r = child.wait_with_output().map(|o| o.status.success()).unwrap_or(false);
                    clear_active_pid();
                    r
                }
                Err(_) => false,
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
                early_errors.push(WhisperClipResult {
                    id: cl.id.clone(),
                    cues: Vec::new(),
                    error: Some("Sin pista de audio válida.".to_string()),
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

        let safe_model = match model_size.as_str() {
            "tiny" | "base" | "small" | "medium" => model_size.as_str(),
            _ => "tiny",
        };
        let lang_arg = if language == "auto" { "" } else { language.as_str() };
        let mw = max_words.unwrap_or(0).to_string();

        let py_script = r#"
import json, os, sys, wave
import numpy as np
sys.stdout.reconfigure(encoding="utf-8")
from faster_whisper import WhisperModel

def load_pcm16_mono(wav_path):
    with wave.open(wav_path, "rb") as wf:
        raw = wf.readframes(wf.getnframes())
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0

manifest_path, model_size, lang, max_words = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
with open(manifest_path, "r", encoding="utf-8") as f:
    items = json.load(f)

threads = max(2, (os.cpu_count() or 4) // 2)
model_dir = os.environ.get("DORY_WHISPER_CACHE", "/data/cache/whisper")
os.makedirs(model_dir, exist_ok=True)
model = WhisperModel(model_size, device="cpu", compute_type="int8", cpu_threads=threads, num_workers=1, download_root=model_dir)
results = []
for item in items:
    cid = item["id"]
    try:
        audio = load_pcm16_mono(item["wav"])
        kwargs = {
            "vad_filter": True,
            "vad_parameters": {"min_silence_duration_ms": 400, "speech_pad_ms": 200},
            "word_timestamps": True,
            "condition_on_previous_text": False,
        }
        if lang:
            kwargs["language"] = lang
        segments, _ = model.transcribe(audio, **kwargs)
        cues = []
        idx = 0
        for seg in segments:
            words = []
            for w in (seg.words or []):
                wt = w.word.strip()
                if not wt: continue
                ws = max(0.0, round(w.start, 2))
                we = max(ws + 0.05, round(w.end, 2))
                words.append({"word": wt, "start": ws, "end": we})
            if max_words > 0 and words:
                for i in range(0, len(words), max_words):
                    chunk = words[i:i+max_words]
                    idx += 1
                    nxt = words[i+max_words]["start"] if i + max_words < len(words) else None
                    ce = max(chunk[0]["start"] + 0.1, chunk[-1]["end"])
                    if nxt is not None and nxt > chunk[0]["start"]:
                        ce = min(ce, nxt)
                    cues.append({
                        "id": f"cue-{idx}",
                        "start": chunk[0]["start"],
                        "end": ce,
                        "text": " ".join(c["word"] for c in chunk),
                        "words": chunk,
                    })
            else:
                t = seg.text.strip()
                if t:
                    idx += 1
                    s = max(0.0, round(seg.start, 2))
                    e = max(s + 0.25, round(seg.end, 2))
                    cues.append({"id": f"cue-{idx}", "start": s, "end": e, "text": t, "words": words})
        results.append({"id": cid, "cues": cues, "error": None})
    except Exception as exc:
        results.append({"id": cid, "cues": [], "error": str(exc)})
print("DORY_SUBS_JSON:" + json.dumps(results, ensure_ascii=False))
"#;

        let py_child = low_priority_command(&py.to_string_lossy())
            .env("PYTHONIOENCODING", "utf-8")
            .env("OMP_WAIT_POLICY", "PASSIVE")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .args(["-c", py_script, &manifest_str, safe_model, lang_arg, &mw])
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
            return Err(format!(
                "Error generando subtítulos: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ));
        }
        let stdout = String::from_utf8_lossy(&output.stdout);
        let json_payload = stdout
            .lines()
            .rev()
            .find_map(|l| l.strip_prefix(SUBS_MARKER))
            .ok_or_else(|| "La transcripción no devolvió subtítulos válidos.".to_string())?;
        let mut parsed: Vec<WhisperClipResult> = serde_json::from_str(json_payload)
            .map_err(|e| format!("No se pudieron leer los subtítulos: {e}"))?;
        parsed.extend(early_errors);
        Ok(parsed)
    })
    .await
    .map_err(|e| e.to_string())?
}

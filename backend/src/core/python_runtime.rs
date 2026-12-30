use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::core::exec::silent_command;

const AI_PROBE_TTL_OK: Duration = Duration::from_secs(300);
const AI_PROBE_TTL_MISSING: Duration = Duration::from_secs(15);
static AI_PROBE_CACHE: Mutex<Option<(Instant, AiRuntimeProbe)>> = Mutex::new(None);

/// Returns the isolated Python executable inside Docker (`/opt/venv/bin/python`)
/// or falls back to system `python3` / `python`.
pub fn find_python_bin() -> Option<PathBuf> {
    if let Ok(env_py) = std::env::var("DORY_PYTHON_BIN") {
        let p = PathBuf::from(env_py.trim());
        if p.is_file() {
            return Some(p);
        }
    }
    let venv_linux = PathBuf::from("/opt/venv/bin/python");
    if venv_linux.is_file() {
        return Some(venv_linux);
    }
    for name in ["python3", "python"] {
        #[cfg(windows)]
        let finder = "where";
        #[cfg(not(windows))]
        let finder = "which";
        if let Ok(out) = silent_command(finder).arg(name).output() {
            if out.status.success() {
                for line in String::from_utf8_lossy(&out.stdout).lines() {
                    let trimmed = line.trim();
                    let p = PathBuf::from(trimmed);
                    if !trimmed.is_empty() && p.is_file() {
                        return Some(p);
                    }
                }
            }
        }
    }
    None
}

fn can_run_python_check(python: &Path, check_script: &str) -> bool {
    silent_command(&python.to_string_lossy())
        .args(["-c", check_script])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn can_import(python: &Path, module: &str) -> bool {
    can_run_python_check(python, &format!("import {module}"))
}

pub fn find_python_for_module(module: &str) -> Option<PathBuf> {
    let py = find_python_bin()?;
    if can_import(&py, module) {
        Some(py)
    } else {
        None
    }
}

pub fn find_python_for_modules(modules: &[&str]) -> Option<PathBuf> {
    let py = find_python_bin()?;
    let script = modules
        .iter()
        .map(|m| format!("import {m}"))
        .collect::<Vec<_>>()
        .join("; ");
    if can_run_python_check(&py, &script) {
        Some(py)
    } else {
        None
    }
}

#[derive(Clone, Debug)]
pub struct AiRuntimeProbe {
    pub python_bin: Option<PathBuf>,
    pub has_whisper: bool,
    pub has_opencv_haar: bool,
    pub has_onnxruntime: bool,
}

/// Probes all AI Python capabilities in a single subprocess and caches the result
/// in memory so `/api/studio/ai/status` stays instant instead of spawning Python each time.
pub fn probe_ai_runtime() -> AiRuntimeProbe {
    if let Ok(guard) = AI_PROBE_CACHE.lock() {
        if let Some((at, ref cached)) = *guard {
            let ttl = if cached.python_bin.is_some() {
                AI_PROBE_TTL_OK
            } else {
                AI_PROBE_TTL_MISSING
            };
            if at.elapsed() < ttl {
                return cached.clone();
            }
        }
    }

    let fresh = probe_ai_runtime_uncached();
    if let Ok(mut guard) = AI_PROBE_CACHE.lock() {
        *guard = Some((Instant::now(), fresh.clone()));
    }
    fresh
}

fn probe_ai_runtime_uncached() -> AiRuntimeProbe {
    let Some(py) = find_python_bin() else {
        return AiRuntimeProbe {
            python_bin: None,
            has_whisper: false,
            has_opencv_haar: false,
            has_onnxruntime: false,
        };
    };
    let script = r#"
import json, os

def has_mod(name):
    try:
        __import__(name)
        return True
    except Exception:
        return False

has_cv = False
try:
    import cv2
    hc = getattr(getattr(cv2, "data", None), "haarcascades", "")
    if hasattr(cv2, "CascadeClassifier") and hc:
        ok = True
        for n in ("haarcascade_frontalface_default.xml", "haarcascade_profileface.xml"):
            p = os.path.join(hc, n)
            if not os.path.isfile(p) or os.path.getsize(p) == 0 or cv2.CascadeClassifier(p).empty():
                ok = False
                break
        has_cv = ok
except Exception:
    has_cv = False

print(json.dumps({
    "whisper": has_mod("faster_whisper"),
    "opencv": has_cv,
    "onnxruntime": has_mod("onnxruntime"),
}))
"#;
    let out = silent_command(&py.to_string_lossy())
        .args(["-c", script])
        .output();
    if let Ok(o) = out {
        if o.status.success() {
            if let Ok(v) = serde_json::from_slice::<serde_json::Value>(&o.stdout) {
                return AiRuntimeProbe {
                    python_bin: Some(py),
                    has_whisper: v.get("whisper").and_then(|x| x.as_bool()).unwrap_or(false),
                    has_opencv_haar: v.get("opencv").and_then(|x| x.as_bool()).unwrap_or(false),
                    has_onnxruntime: v
                        .get("onnxruntime")
                        .and_then(|x| x.as_bool())
                        .unwrap_or(false),
                };
            }
        }
    }
    AiRuntimeProbe {
        python_bin: Some(py),
        has_whisper: false,
        has_opencv_haar: false,
        has_onnxruntime: false,
    }
}

/// Checks that OpenCV is importable and actually provides `CascadeClassifier`
/// along with the Haar cascade XML files required for face detection/tracking.
pub fn find_python_for_opencv_haar() -> Option<PathBuf> {
    let py = find_python_bin()?;
    let check = r#"
import os, sys, cv2
hc = getattr(getattr(cv2, "data", None), "haarcascades", "")
if not hasattr(cv2, "CascadeClassifier") or not hc:
    sys.exit(1)
for name in ("haarcascade_frontalface_default.xml", "haarcascade_profileface.xml"):
    p = os.path.join(hc, name)
    if not os.path.isfile(p) or os.path.getsize(p) == 0:
        sys.exit(1)
    if cv2.CascadeClassifier(p).empty():
        sys.exit(1)
"#;
    if can_run_python_check(&py, check) {
        Some(py)
    } else {
        None
    }
}

pub fn find_onnx_model() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("DORY_BG_MODEL_PATH") {
        let path = PathBuf::from(p.trim());
        if path.is_file() {
            return Some(path);
        }
    }
    let candidates = [
        PathBuf::from("/opt/models/u2netp.onnx"),
        PathBuf::from("/opt/models/u2net.onnx"),
        crate::core::exec::data_dir().join("models").join("u2netp.onnx"),
    ];
    candidates.into_iter().find(|p| p.is_file())
}

pub fn find_vocal_model() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("DORY_VOCAL_MODEL_PATH") {
        let path = PathBuf::from(p.trim());
        if path.is_file() {
            return Some(path);
        }
    }
    let candidates = [
        PathBuf::from("/opt/models/Kim_Vocal_2.onnx"),
        crate::core::exec::data_dir().join("models").join("Kim_Vocal_2.onnx"),
    ];
    candidates.into_iter().find(|p| p.is_file())
}

pub fn available_ram_mb() -> u64 {
    #[cfg(target_os = "linux")]
    {
        if let Ok(txt) = std::fs::read_to_string("/proc/meminfo") {
            for line in txt.lines() {
                if let Some(rest) = line.strip_prefix("MemAvailable:") {
                    if let Some(kb) = rest.split_whitespace().next().and_then(|s| s.parse::<u64>().ok()) {
                        return kb / 1024;
                    }
                }
            }
        }
    }
    8192
}

pub fn recommended_whisper_model() -> (&'static str, Option<String>) {
    (crate::studio::studio_whisper::BEST_WHISPER_MODEL, None)
}

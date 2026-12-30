use std::path::{Path, PathBuf};
use std::process::Command;

use crate::core::exec::silent_command;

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
    Command::new(python)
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

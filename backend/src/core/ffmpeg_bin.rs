use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use crate::core::exec::silent_command;

fn find_media_binary(base: &str) -> Option<String> {
    // 1. Env override
    let env_key = format!("DORY_{}_PATH", base.to_uppercase());
    if let Ok(p) = std::env::var(&env_key) {
        if !p.trim().is_empty() && Path::new(p.trim()).is_file() {
            return Some(p.trim().to_string());
        }
    }

    // 2. Check next to executable
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for name in [base.to_string(), format!("{base}.exe")] {
                let cand = dir.join(name);
                if cand.is_file() {
                    return Some(cand.to_string_lossy().to_string());
                }
            }
        }
    }

    // 3. Check PATH (where on Windows, which on Unix)
    #[cfg(windows)]
    let finder = "where";
    #[cfg(not(windows))]
    let finder = "which";

    if let Ok(out) = silent_command(finder).arg(base).output() {
        if out.status.success() {
            for line in String::from_utf8_lossy(&out.stdout).lines() {
                let p = line.trim();
                if !p.is_empty() && Path::new(p).is_file() {
                    return Some(p.to_string());
                }
            }
        }
    }

    // 4. Common locations
    let fallbacks: Vec<String> = vec![
        format!("/usr/bin/{base}"),
        format!("/usr/local/bin/{base}"),
        format!(r"C:\ffmpeg\bin\{base}.exe"),
        format!(r"C:\Program Files\ffmpeg\bin\{base}.exe"),
    ];
    for c in fallbacks {
        if PathBuf::from(&c).is_file() {
            return Some(c);
        }
    }
    None
}

pub fn find_ffmpeg() -> Option<String> {
    static FFMPEG_BIN: OnceLock<Option<String>> = OnceLock::new();
    FFMPEG_BIN.get_or_init(|| find_media_binary("ffmpeg")).clone()
}

pub fn find_ffprobe() -> Option<String> {
    static FFPROBE_BIN: OnceLock<Option<String>> = OnceLock::new();
    FFPROBE_BIN.get_or_init(|| find_media_binary("ffprobe")).clone()
}

pub fn ffmpeg_version() -> Option<String> {
    static FFMPEG_VER: OnceLock<Option<String>> = OnceLock::new();
    FFMPEG_VER
        .get_or_init(|| {
            let ff = find_ffmpeg()?;
            let out = silent_command(&ff).arg("-version").output().ok()?;
            let text = String::from_utf8_lossy(&out.stdout);
            text.lines().next().map(|s| s.trim().to_string())
        })
        .clone()
}

/// FFmpeg 7.1+ supports 2-input `scale=w=rw:h=rh`; older versions (6.x / 7.0) require `scale2ref`.
pub fn ffmpeg_supports_scale_rw() -> bool {
    static SUPPORTS: OnceLock<bool> = OnceLock::new();
    *SUPPORTS.get_or_init(|| {
        let Some(ff) = find_ffmpeg() else { return false };
        let Ok(out) = silent_command(&ff).arg("-version").output() else { return false };
        let text = String::from_utf8_lossy(&out.stdout);
        let first = text.lines().next().unwrap_or("");
        if let Some(after) = first.split("version ").nth(1) {
            let ver = after
                .split(|c: char| !c.is_ascii_digit() && c != '.')
                .next()
                .unwrap_or("");
            let mut parts = ver.split('.');
            if let (Some(maj_s), Some(min_s)) = (parts.next(), parts.next()) {
                if let (Ok(maj), Ok(min)) = (maj_s.parse::<u32>(), min_s.parse::<u32>()) {
                    return maj > 7 || (maj == 7 && min >= 1);
                }
            }
            if after.starts_with("N-") || after.starts_with("git-") {
                return true;
            }
        }
        false
    })
}

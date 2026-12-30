use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::core::exec::{assets_dir, silent_command};

static CANCELLED: AtomicBool = AtomicBool::new(false);
static ACTIVE_PID: AtomicU32 = AtomicU32::new(0);
static JOB_GEN: AtomicU64 = AtomicU64::new(0);
static STAMP_SEQ: AtomicU64 = AtomicU64::new(1);

pub fn is_cancelled() -> bool {
    CANCELLED.load(Ordering::Relaxed)
}

pub fn reset_cancelled() {
    CANCELLED.store(false, Ordering::SeqCst);
}

/// Atomically registers the spawned child PID unless cancellation was already requested.
/// If already cancelled, immediately kills the child process group and returns `false`.
pub fn set_active_pid(pid: u32) -> bool {
    JOB_GEN.fetch_add(1, Ordering::SeqCst);
    ACTIVE_PID.store(pid, Ordering::SeqCst);
    if CANCELLED.load(Ordering::SeqCst) {
        if ACTIVE_PID.swap(0, Ordering::SeqCst) == pid {
            kill_pid(pid, JOB_GEN.load(Ordering::SeqCst));
        }
        return false;
    }
    true
}

pub fn clear_active_pid() {
    ACTIVE_PID.store(0, Ordering::SeqCst);
    JOB_GEN.fetch_add(1, Ordering::SeqCst);
}

pub fn cancel_active_job() -> Option<String> {
    let caller_sid = crate::core::session::current_sid();
    // During graceful server shutdown (caller_sid is None), always cancel active PID.
    // During HTTP requests, strictly allow only the owning session to cancel its own job.
    if caller_sid.is_some() && !crate::core::exec::is_heavy_job_owned_by(&caller_sid) {
        return None;
    }
    CANCELLED.store(true, Ordering::SeqCst);
    let pid = ACTIVE_PID.swap(0, Ordering::SeqCst);
    let gen = JOB_GEN.load(Ordering::SeqCst);
    if pid != 0 {
        kill_pid(pid, gen);
        return Some(format!("Proceso {pid} cancelado."));
    }
    crate::core::exec::current_heavy_job_for_session(&caller_sid)
        .map(|l| format!("Cancelación solicitada para: {l}."))
}

fn kill_pid(pid: u32, gen: u64) {
    #[cfg(windows)]
    {
        let _ = gen;
        let _ = silent_command("taskkill")
            .args(["/F", "/T", "/PID", &pid.to_string()])
            .output();
    }
    #[cfg(not(windows))]
    {
        // Processes spawned via low_priority_command are placed in their own process group
        // (pgid == pid), so signaling -pid terminates Python AND its FFmpeg children.
        let pgid = format!("-{pid}");
        let res = silent_command("kill").args(["-TERM", &pgid]).output();
        if !res.map(|o| o.status.success()).unwrap_or(false) {
            let _ = silent_command("kill")
                .args(["-TERM", &pid.to_string()])
                .output();
        }
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(1200));
            // Only escalate to SIGKILL if this exact job generation hasn't cleared/moved on
            if JOB_GEN.load(Ordering::SeqCst) == gen && CANCELLED.load(Ordering::SeqCst) {
                let res_k = silent_command("kill").args(["-KILL", &pgid]).output();
                if !res_k.map(|o| o.status.success()).unwrap_or(false) {
                    let _ = silent_command("kill")
                        .args(["-KILL", &pid.to_string()])
                        .output();
                }
            }
        });
    }
}

pub fn unique_stamp() -> String {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let seq = STAMP_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("{ms}_{seq}")
}

pub fn sanitize_filename_stem(raw: &str, fallback: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == ' ' || ch == '.' {
            out.push(ch);
        } else if ch.is_alphanumeric() {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    let cleaned = out.trim().trim_matches('.').trim().to_string();
    if cleaned.is_empty() {
        fallback.to_string()
    } else if cleaned.len() > 80 {
        cleaned.chars().take(80).collect()
    } else {
        cleaned
    }
}

pub fn unique_output_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let clean_ext = ext.trim_start_matches('.');
    let base = dir.join(format!("{stem}.{clean_ext}"));
    if !base.exists() {
        return base;
    }
    for idx in 1..1000u32 {
        let cand = dir.join(format!("{stem}_{idx}.{clean_ext}"));
        if !cand.exists() {
            return cand;
        }
    }
    dir.join(format!("{stem}_{}.{clean_ext}", unique_stamp()))
}

pub fn studio_media_subdir(name: &str) -> PathBuf {
    let p = assets_dir().join(name);
    let _ = fs::create_dir_all(&p);
    p
}

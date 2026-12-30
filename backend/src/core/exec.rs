use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
#[cfg(windows)]
const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;

/// Creates a Command that hides console windows on Windows and behaves cleanly on Unix.
pub fn silent_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

/// Creates a Command for heavy FFmpeg jobs so the web server stays responsive.
pub fn low_priority_command(program: &str) -> Command {
    #[cfg(windows)]
    {
        let mut cmd = Command::new(program);
        cmd.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
        return cmd;
    }
    #[cfg(not(windows))]
    {
        let mut cmd = Command::new(program);
        cmd.env("OMP_NUM_THREADS", "2");
        cmd
    }
}

/// Root directory for all DORY persistent files (uploads, exports, cache, projects).
pub fn data_dir() -> PathBuf {
    let base = std::env::var("DORY_DATA_DIR")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("./data"));
    let _ = fs::create_dir_all(&base);
    base
}

/// Root workspace directory for the active session (or global data dir only during startup/outside requests).
pub fn active_workspace_dir() -> PathBuf {
    if let Some(sid) = crate::core::session::current_sid() {
        let root = crate::core::session::session_root_dir(&sid);
        let _ = fs::create_dir_all(&root);
        return root;
    }
    data_dir()
}

pub fn ensure_subdir(name: &str) -> PathBuf {
    let p = active_workspace_dir().join(name);
    let _ = fs::create_dir_all(&p);
    p
}

pub fn uploads_dir() -> PathBuf {
    ensure_subdir("uploads")
}

pub fn exports_dir() -> PathBuf {
    ensure_subdir("exports")
}

pub fn cache_dir() -> PathBuf {
    ensure_subdir("cache")
}

pub fn projects_dir() -> PathBuf {
    ensure_subdir("projects")
}

pub fn autosave_path() -> PathBuf {
    projects_dir().join("_autosave.dory.json")
}

pub fn recents_path() -> PathBuf {
    projects_dir().join("_recents.json")
}

/// Validates that a user-supplied path resolves strictly inside the ACTIVE SESSION's workspace.
/// Blocks path traversal, cross-session access, and access to shared server internals (`models/`, `cache/whisper/`).
pub fn resolve_sandboxed_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Ruta de archivo vacía.".to_string());
    }
    if trimmed.contains('\0') {
        return Err("Ruta inválida.".to_string());
    }
    let sid = crate::core::session::current_sid()
        .ok_or_else(|| "Sesión no inicializada.".to_string())?;
    let ws = crate::core::session::session_root_dir(&sid);
    let root = fs::canonicalize(&ws)
        .map_err(|e| format!("No se pudo acceder al espacio de tu sesión: {e}"))?;

    let candidate = {
        let p = Path::new(trimmed);
        if p.is_absolute() {
            p.to_path_buf()
        } else {
            ws.join(p)
        }
    };

    let canon = fs::canonicalize(&candidate)
        .map_err(|_| "El archivo no existe o no es accesible en tu sesión.".to_string())?;

    if !canon.starts_with(&root) {
        return Err("Acceso denegado: ruta fuera de tu sesión DORY.".to_string());
    }
    // Never expose internal session metadata file
    if canon.file_name().and_then(|n| n.to_str()) == Some("_last_seen") {
        return Err("Acceso denegado.".to_string());
    }
    Ok(canon)
}

/// Resolves a path that may be either an existing sandboxed file OR a relative key under uploads/exports/cache.
pub fn resolve_optional_media_path(raw: &str) -> Option<PathBuf> {
    resolve_sandboxed_path(raw).ok()
}

/// Converts an absolute path inside the active session into a clean forward-slash relative path key
/// suitable for URLs and portable projects.
pub fn to_relative_key(path: &Path) -> String {
    let base = active_workspace_dir();
    if let (Ok(root), Ok(canon)) = (fs::canonicalize(&base), fs::canonicalize(path)) {
        if let Ok(rel) = canon.strip_prefix(&root) {
            return rel.to_string_lossy().replace('\\', "/");
        }
    }
    path.to_string_lossy().replace('\\', "/")
}

#[derive(Clone, Debug)]
struct HeavyJobInfo {
    label: String,
    owner_sid: Option<String>,
}

static HEAVY_JOB: Mutex<Option<HeavyJobInfo>> = Mutex::new(None);

pub struct HeavyJobGuard {
    _label: String,
}

impl Drop for HeavyJobGuard {
    fn drop(&mut self) {
        if let Ok(mut g) = HEAVY_JOB.lock() {
            *g = None;
        }
        crate::core::job_control::reset_cancelled();
    }
}

pub fn try_acquire_heavy_job(label: &str) -> Result<HeavyJobGuard, String> {
    let caller_sid = crate::core::session::current_sid();
    let mut g = HEAVY_JOB
        .lock()
        .map_err(|_| "Estado interno de trabajos ocupado.".to_string())?;
    if let Some(current) = g.as_ref() {
        if current.owner_sid == caller_sid {
            return Err(format!("Ya tienes un proceso activo: {}. Espera o cancélalo.", current.label));
        }
        return Err("El servidor está procesando un trabajo pesado de otro usuario. Intenta en unos momentos.".to_string());
    }
    crate::core::job_control::reset_cancelled();
    *g = Some(HeavyJobInfo {
        label: label.to_string(),
        owner_sid: caller_sid,
    });
    Ok(HeavyJobGuard {
        _label: label.to_string(),
    })
}

pub fn current_heavy_job() -> Option<String> {
    HEAVY_JOB.lock().ok().and_then(|g| g.as_ref().map(|j| j.label.clone()))
}

pub fn current_heavy_job_for_session(sid: &Option<String>) -> Option<String> {
    HEAVY_JOB.lock().ok().and_then(|g| {
        let j = g.as_ref()?;
        if &j.owner_sid == sid {
            Some(j.label.clone())
        } else {
            None
        }
    })
}

pub fn is_heavy_job_owned_by(sid: &Option<String>) -> bool {
    HEAVY_JOB
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|j| &j.owner_sid == sid))
        .unwrap_or(false)
}

pub fn is_ffmpeg_available() -> bool {
    crate::core::ffmpeg_bin::find_ffmpeg().is_some()
}

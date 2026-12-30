use std::convert::Infallible;
use std::fs;
use std::path::Path;

use axum::http::StatusCode;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::Extension;
use axum::Json;
use futures_util::stream::{Stream, StreamExt};
use serde::{Deserialize, Serialize};
use tokio_stream::wrappers::BroadcastStream;
use walkdir::WalkDir;

use crate::core::exec::{
    assets_dir, cache_dir, current_heavy_job_for_session, exports_dir, projects_dir, uploads_dir,
};
use crate::core::ffmpeg_bin::{ffmpeg_version, find_ffmpeg, find_ffprobe};
use crate::core::job_control::cancel_active_job;
use crate::core::session::{
    current_sid, free_disk_bytes, max_session_bytes, max_upload_bytes, min_free_disk_bytes,
    session_ttl_secs, session_used_bytes, spawn_blocking_in_session, try_acquire_sse_slot,
    ClientIp,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthResponse {
    pub status: &'static str,
    pub service: &'static str,
    pub version: &'static str,
    pub ffmpeg_available: bool,
    pub ffprobe_available: bool,
    pub ffmpeg_version: Option<String>,
    pub writable: bool,
    pub disk_low: bool,
    pub active_job: Option<String>,
}

fn check_data_dir_writable() -> bool {
    let probe = crate::core::exec::data_dir().join(".health_write_check");
    match fs::write(&probe, b"ok") {
        Ok(()) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

pub async fn health_check() -> Json<HealthResponse> {
    let ff = find_ffmpeg().is_some();
    let fp = find_ffprobe().is_some();
    let ff_ver = if ff { ffmpeg_version() } else { None };
    let sid = current_sid();
    let (writable, disk_low) = tokio::task::spawn_blocking(|| {
        let w = check_data_dir_writable();
        let low = free_disk_bytes()
            .map(|free| free < min_free_disk_bytes())
            .unwrap_or(false);
        (w, low)
    })
    .await
    .unwrap_or((false, false));
    let status = if ff && writable && !disk_low { "ok" } else { "degraded" };
    Json(HealthResponse {
        status,
        service: "DORY Rust Backend",
        version: env!("CARGO_PKG_VERSION"),
        ffmpeg_available: ff,
        ffprobe_available: fp,
        ffmpeg_version: ff_ver,
        writable,
        disk_low,
        active_job: current_heavy_job_for_session(&sid),
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfoResponse {
    pub session_id: String,
    pub used_bytes: u64,
    pub max_session_bytes: u64,
    pub free_disk_bytes: Option<u64>,
    pub max_upload_bytes: u64,
    pub ttl_days: u64,
}

pub async fn session_info() -> Json<SessionInfoResponse> {
    let sid = current_sid().unwrap_or_default();
    let short = sid.chars().take(8).collect::<String>();
    let info = spawn_blocking_in_session(move || {
        let used_bytes = if sid.is_empty() { 0 } else { session_used_bytes(&sid) };
        let free = free_disk_bytes();
        SessionInfoResponse {
            session_id: short,
            used_bytes,
            max_session_bytes: max_session_bytes(),
            free_disk_bytes: free,
            max_upload_bytes: max_upload_bytes(),
            ttl_days: session_ttl_secs() / 86_400,
        }
    })
    .await
    .unwrap_or(SessionInfoResponse {
        session_id: String::new(),
        used_bytes: 0,
        max_session_bytes: max_session_bytes(),
        free_disk_bytes: None,
        max_upload_bytes: max_upload_bytes(),
        ttl_days: session_ttl_secs() / 86_400,
    });
    Json(info)
}

pub async fn sse_events(
    Extension(ClientIp(ip)): Extension<ClientIp>,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, (StatusCode, String)> {
    let slot = try_acquire_sse_slot(&ip)?;
    let my_sid = current_sid();
    let rx = crate::state::event_tx().subscribe();
    let stream = BroadcastStream::new(rx).filter_map(move |msg| {
        let _keep_alive_slot = &slot;
        let sid_filter = my_sid.clone();
        async move {
            match msg {
                Ok(ev) => {
                    // Deliver session-scoped events exclusively to the owning session
                    if ev.sid.is_some() && ev.sid != sid_filter {
                        return None;
                    }
                    let data = serde_json::to_string(&ev.payload).unwrap_or_default();
                    Some(Ok(Event::default().event(ev.event).data(data)))
                }
                Err(_) => None,
            }
        }
    });
    Ok(Sse::new(stream).keep_alive(KeepAlive::default()))
}

pub async fn cancel_job() -> Json<serde_json::Value> {
    let msg = cancel_active_job();
    Json(serde_json::json!({ "cancelled": msg.is_some(), "message": msg }))
}

fn dir_stats(path: &Path) -> (u64, u64) {
    let mut bytes = 0u64;
    let mut files = 0u64;
    if path.is_dir() {
        for entry in WalkDir::new(path).into_iter().filter_map(Result::ok) {
            if entry.file_type().is_file() {
                if let Ok(m) = entry.metadata() {
                    bytes += m.len();
                    files += 1;
                }
            }
        }
    }
    (bytes, files)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheBucket {
    pub id: String,
    pub label: String,
    pub bytes: u64,
    pub files: u64,
    pub path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheStats {
    pub total_bytes: u64,
    pub buckets: Vec<CacheBucket>,
}

pub async fn get_cache_stats() -> Json<CacheStats> {
    let stats = spawn_blocking_in_session(|| {
        let defs = [
            ("cache", "Caché temporal de video", cache_dir()),
            ("uploads", "Archivos multimedia subidos", uploads_dir()),
            ("exports", "Videos y archivos exportados", exports_dir()),
            ("assets", "Voces, fondos, congelados y SFX", assets_dir()),
            ("projects", "Proyectos guardados", projects_dir()),
        ];
        let mut total = 0u64;
        let buckets = defs
            .into_iter()
            .map(|(id, label, path)| {
                let (bytes, files) = dir_stats(&path);
                total += bytes;
                CacheBucket {
                    id: id.to_string(),
                    label: label.to_string(),
                    bytes,
                    files,
                    path: id.to_string(),
                }
            })
            .collect();
        CacheStats {
            total_bytes: total,
            buckets,
        }
    })
    .await
    .unwrap_or(CacheStats {
        total_bytes: 0,
        buckets: Vec::new(),
    });
    Json(stats)
}

#[derive(Deserialize)]
pub struct ClearCacheReq {
    pub ids: Vec<String>,
}

pub async fn clear_cache(
    Json(req): Json<ClearCacheReq>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let sid = current_sid();
    if let Some(job) = current_heavy_job_for_session(&sid) {
        return Err((
            StatusCode::CONFLICT,
            format!("Hay un trabajo activo ({job}). Espera a que termine o cancélalo antes de limpiar archivos."),
        ));
    }
    let freed = spawn_blocking_in_session(move || {
        let mut freed = 0u64;
        for id in req.ids {
            let target = match id.as_str() {
                "cache" => Some(cache_dir()),
                "exports" => Some(exports_dir()),
                "uploads" => Some(uploads_dir()),
                _ => None,
            };
            let Some(dir) = target else { continue };
            let (bytes, _) = dir_stats(&dir);
            if fs::remove_dir_all(&dir).is_ok() {
                let _ = fs::create_dir_all(&dir);
                freed += bytes;
            }
        }
        freed
    })
    .await
    .unwrap_or(0);
    Ok(Json(serde_json::json!({ "freedBytes": freed })))
}

pub async fn list_system_fonts() -> Json<Vec<String>> {
    let fonts = spawn_blocking_in_session(|| {
        let mut set = std::collections::BTreeSet::new();
        for base in [
            "DejaVu Sans",
            "Liberation Sans",
            "Noto Sans",
            "Inter",
            "Plus Jakarta Sans",
            "JetBrains Mono",
            "Roboto",
            "Open Sans",
            "Montserrat",
            "Poppins",
            "Oswald",
            "Arial",
            "Georgia",
        ] {
            set.insert(base.to_string());
        }
        #[cfg(not(windows))]
        {
            if let Ok(out) = crate::core::exec::silent_command("fc-list")
                .args([":", "family"])
                .output()
            {
                if out.status.success() {
                    for line in String::from_utf8_lossy(&out.stdout).lines() {
                        let fam = line.split(',').next().unwrap_or("").trim();
                        if !fam.is_empty() && fam.len() <= 48 {
                            set.insert(fam.to_string());
                        }
                    }
                }
            }
        }
        set.into_iter().collect::<Vec<_>>()
    })
    .await
    .unwrap_or_default();
    Json(fonts)
}

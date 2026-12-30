use std::fs;
use std::time::UNIX_EPOCH;

use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::core::exec::{
    current_heavy_job_for_session, exports_dir, resolve_sandboxed_path, to_relative_key,
};
use crate::core::session::current_sid;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportItem {
    pub name: String,
    pub path: String,
    pub url: String,
    pub size_bytes: u64,
    pub modified_at: u64,
}

pub async fn list_exports() -> Json<Vec<ExportItem>> {
    let items = crate::core::session::spawn_blocking_in_session(|| {
        let dir = exports_dir();
        let mut out = Vec::new();
        if let Ok(entries) = fs::read_dir(&dir) {
            for e in entries.filter_map(Result::ok) {
                let p = e.path();
                if !p.is_file() {
                    continue;
                }
                let meta = e.metadata().ok();
                let size_bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
                let modified_at = meta
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                let name = p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_string();
                let rel = to_relative_key(&p);
                let url = format!("/api/media/file?path={}&download=true", crate::routes::media::encode_query(&rel));
                out.push(ExportItem {
                    name,
                    path: rel,
                    url,
                    size_bytes,
                    modified_at,
                });
            }
        }
        out.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
        out
    })
    .await
    .unwrap_or_default();
    Json(items)
}

#[derive(Deserialize)]
pub struct DeleteExportReq {
    pub path: String,
}

pub async fn delete_export(
    Json(req): Json<DeleteExportReq>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let sid = current_sid();
    if let Some(job) = current_heavy_job_for_session(&sid) {
        return Err((
            StatusCode::CONFLICT,
            format!("Hay un trabajo activo ({job}). Espera a que termine o cancélalo antes de eliminar exportaciones."),
        ));
    }
    let path_str = req.path;
    crate::core::session::spawn_blocking_in_session(move || -> Result<(), (StatusCode, String)> {
        let canon = resolve_sandboxed_path(&path_str).map_err(|e| (StatusCode::NOT_FOUND, e))?;
        let exp = fs::canonicalize(exports_dir()).unwrap_or_else(|_| exports_dir());
        if !canon.starts_with(&exp) {
            return Err((
                StatusCode::FORBIDDEN,
                "Solo se pueden borrar archivos de la carpeta de exportaciones.".to_string(),
            ));
        }
        fs::remove_file(&canon)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("No se pudo eliminar: {e}")))?;
        Ok(())
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))??;
    Ok(Json(serde_json::json!({ "ok": true })))
}

use std::fs;
use std::time::UNIX_EPOCH;

use axum::Json;
use serde::Serialize;

use crate::core::exec::{exports_dir, to_relative_key};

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

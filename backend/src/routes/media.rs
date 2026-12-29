use std::fs;
use std::io::SeekFrom;
use std::path::Path;
use std::time::UNIX_EPOCH;

use axum::body::Body;
use axum::extract::{Multipart, Query};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio_util::io::ReaderStream;

use crate::core::exec::{resolve_sandboxed_path, to_relative_key, uploads_dir};
use crate::core::job_control::{sanitize_filename_stem, unique_output_path};
use crate::studio::editor_extras::probe_video_info_sync;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadedMedia {
    pub path: String,
    pub url: String,
    pub name: String,
    pub size_bytes: u64,
    pub kind: String,
}

fn detect_kind(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "mp4" | "mov" | "mkv" | "webm" | "avi" | "m4v" => "video",
        "mp3" | "wav" | "m4a" | "aac" | "flac" | "ogg" | "opus" => "audio",
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "svg" => "image",
        "srt" | "vtt" => "srt",
        "cube" => "lut",
        _ => "video",
    }
}

pub async fn upload_media(mut multipart: Multipart) -> Result<Json<UploadedMedia>, (StatusCode, String)> {
    let dir = uploads_dir();
    while let Some(mut field) = multipart
        .next_field()
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, format!("Carga inválida: {e}")))?
    {
        if field.name() != Some("file") && field.file_name().is_none() {
            continue;
        }
        let orig_name = field
            .file_name()
            .unwrap_or("archivo.mp4")
            .to_string();
        let p = Path::new(&orig_name);
        let stem = p
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("media");
        let ext = p
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("mp4")
            .to_ascii_lowercase();
        let safe_stem = sanitize_filename_stem(stem, "media");
        let safe_ext = ext
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .take(10)
            .collect::<String>();
        let final_ext = if safe_ext.is_empty() { "bin".to_string() } else { safe_ext };
        let dest = unique_output_path(&dir, &safe_stem, &final_ext);

        let mut file = tokio::fs::File::create(&dest)
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error creando archivo: {e}")))?;

        let mut total = 0u64;
        while let Some(chunk) = field
            .chunk()
            .await
            .map_err(|e| (StatusCode::BAD_REQUEST, format!("Error leyendo archivo: {e}")))?
        {
            total += chunk.len() as u64;
            file.write_all(&chunk)
                .await
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error escribiendo archivo: {e}")))?;
        }
        let _ = file.flush().await;

        let rel = to_relative_key(&dest);
        let name = dest
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&orig_name)
            .to_string();
        let url = format!("/api/media/file?path={}", encode_query(&rel));
        return Ok(Json(UploadedMedia {
            path: rel,
            url,
            name,
            size_bytes: total,
            kind: detect_kind(&final_ext).to_string(),
        }));
    }
    Err((StatusCode::BAD_REQUEST, "No se recibió ningún archivo.".to_string()))
}

pub fn encode_query(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~' | b'/') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

pub async fn list_media() -> Json<Vec<UploadedMedia>> {
    let items = tokio::task::spawn_blocking(|| {
        let dir = uploads_dir();
        let mut out = Vec::new();
        if let Ok(entries) = fs::read_dir(&dir) {
            for e in entries.filter_map(Result::ok) {
                let p = e.path();
                if !p.is_file() {
                    continue;
                }
                let size_bytes = e.metadata().map(|m| m.len()).unwrap_or(0);
                let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
                let ext = p.extension().and_then(|n| n.to_str()).unwrap_or("");
                let rel = to_relative_key(&p);
                let url = format!("/api/media/file?path={}", encode_query(&rel));
                out.push(UploadedMedia {
                    path: rel,
                    url,
                    name,
                    size_bytes,
                    kind: detect_kind(ext).to_string(),
                });
            }
        }
        out.sort_by(|a, b| a.name.cmp(&b.name));
        out
    })
    .await
    .unwrap_or_default();
    Json(items)
}

#[derive(Deserialize)]
pub struct FileQuery {
    pub path: String,
    #[serde(default)]
    pub download: bool,
}

/// Serves sandboxed media files with full HTTP Range (206 Partial Content) support
/// so HTML5 <video> and <audio> scrubbing in the editor is instant.
pub async fn serve_media_file(
    Query(q): Query<FileQuery>,
    headers: HeaderMap,
) -> Result<Response, (StatusCode, String)> {
    let canon = resolve_sandboxed_path(&q.path)
        .map_err(|e| (StatusCode::NOT_FOUND, e))?;
    if !canon.is_file() {
        return Err((StatusCode::NOT_FOUND, "Archivo no encontrado.".to_string()));
    }

    let meta = fs::metadata(&canon)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error leyendo archivo: {e}")))?;
    let total_len = meta.len();
    let mime = mime_guess::from_path(&canon)
        .first_or_octet_stream()
        .to_string();

    let range_header = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    let (status, start, end) = if let Some(rh) = range_header {
        if let Some(spec) = rh.strip_prefix("bytes=") {
            // Only parse the first byte range spec
            let first_spec = spec.split(',').next().unwrap_or("").trim();
            let mut parts = first_spec.split('-');
            let s_str = parts.next().unwrap_or("").trim();
            let e_str = parts.next().unwrap_or("").trim();
            let max_chunk = 8 * 1024 * 1024u64; // 8 MB slice cap for responsive scrubbing
            if s_str.is_empty() && !e_str.is_empty() {
                // Suffix byte range: bytes=-500 -> last 500 bytes of the file
                let suffix_len = e_str.parse::<u64>().unwrap_or(0);
                if suffix_len == 0 || total_len == 0 {
                    return Err((StatusCode::RANGE_NOT_SATISFIABLE, "Rango inválido.".to_string()));
                }
                let start = total_len.saturating_sub(suffix_len);
                let end = total_len.saturating_sub(1);
                (StatusCode::PARTIAL_CONTENT, start, end)
            } else {
                let start = match s_str.parse::<u64>() {
                    Ok(v) => v,
                    Err(_) => return Err((StatusCode::RANGE_NOT_SATISFIABLE, "Rango inválido.".to_string())),
                };
                let end = if !e_str.is_empty() {
                    e_str.parse::<u64>().unwrap_or(total_len.saturating_sub(1))
                } else {
                    (start + max_chunk).min(total_len.saturating_sub(1))
                }
                .min(total_len.saturating_sub(1));
                if start >= total_len || start > end {
                    return Err((StatusCode::RANGE_NOT_SATISFIABLE, "Rango inválido.".to_string()));
                }
                (StatusCode::PARTIAL_CONTENT, start, end)
            }
        } else {
            (StatusCode::OK, 0, total_len.saturating_sub(1))
        }
    } else {
        (StatusCode::OK, 0, total_len.saturating_sub(1))
    };

    let read_len = if total_len == 0 { 0 } else { end - start + 1 };
    let mut file = tokio::fs::File::open(&canon)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error abriendo archivo: {e}")))?;
    if start > 0 {
        file.seek(SeekFrom::Start(start))
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error posicionando archivo: {e}")))?;
    }
    // Stream in 64 KB chunks instead of buffering the entire file/range in RAM
    let stream = ReaderStream::with_capacity(file.take(read_len), 64 * 1024);

    let mut resp = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, read_len.to_string())
        .header(header::CACHE_CONTROL, "public, max-age=3600");

    if status == StatusCode::PARTIAL_CONTENT {
        resp = resp.header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{end}/{total_len}"),
        );
    }
    if q.download {
        if let Some(name) = Path::new(&q.path).file_name().and_then(|n| n.to_str()) {
            if let Ok(hv) = HeaderValue::from_str(&format!("attachment; filename=\"{name}\"")) {
                resp = resp.header(header::CONTENT_DISPOSITION, hv);
            }
        }
    }

    Ok(resp.body(Body::from_stream(stream)).unwrap().into_response())
}

#[derive(Deserialize)]
pub struct ExistsReq {
    pub paths: Vec<String>,
}

pub async fn check_files_exist(Json(req): Json<ExistsReq>) -> Json<Vec<String>> {
    let existing = req
        .paths
        .into_iter()
        .filter(|p| resolve_sandboxed_path(p).map(|c| c.is_file()).unwrap_or(false))
        .collect::<Vec<_>>();
    Json(existing)
}

#[derive(Deserialize)]
pub struct PathReq {
    pub path: String,
}

pub async fn get_file_mtime(Json(req): Json<PathReq>) -> Result<Json<u64>, (StatusCode, String)> {
    let canon = resolve_sandboxed_path(&req.path).map_err(|e| (StatusCode::NOT_FOUND, e))?;
    let mtime = fs::metadata(&canon)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Ok(Json(mtime))
}

pub async fn delete_media(Json(req): Json<PathReq>) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let canon = resolve_sandboxed_path(&req.path).map_err(|e| (StatusCode::NOT_FOUND, e))?;
    let up = fs::canonicalize(uploads_dir()).unwrap_or_else(|_| uploads_dir());
    if !canon.starts_with(&up) {
        return Err((StatusCode::FORBIDDEN, "Solo se pueden borrar archivos subidos.".to_string()));
    }
    fs::remove_file(&canon)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("No se pudo eliminar: {e}")))?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn probe_media(Json(req): Json<PathReq>) -> Result<Json<crate::core::models::VideoInfo>, (StatusCode, String)> {
    let canon = resolve_sandboxed_path(&req.path).map_err(|e| (StatusCode::NOT_FOUND, e))?;
    let canon_str = canon.to_string_lossy().to_string();
    let orig = req.path.clone();
    let mut info = tokio::task::spawn_blocking(move || probe_video_info_sync(&canon_str))
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    info.path = orig;
    Ok(Json(info))
}

pub async fn upload_voiceover(
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let ext_hint = headers
        .get("x-file-ext")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| matches!(s.as_str(), "m4a" | "mp4" | "ogg" | "wav" | "webm" | "aac"))
        .or_else(|| {
            let ct = headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok())?;
            if ct.contains("mp4") || ct.contains("aac") {
                Some("m4a".to_string())
            } else if ct.contains("ogg") {
                Some("ogg".to_string())
            } else if ct.contains("wav") {
                Some("wav".to_string())
            } else {
                None
            }
        })
        .unwrap_or_else(|| "webm".to_string());
    let saved = crate::studio::studio_media::save_voiceover_file(body.to_vec(), ext_hint)
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let rel = to_relative_key(Path::new(&saved));
    Ok(Json(serde_json::json!({ "path": rel })))
}

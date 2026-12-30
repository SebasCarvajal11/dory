use std::collections::HashMap;
use std::fs;
use std::io::SeekFrom;
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::UNIX_EPOCH;

use axum::body::Body;
use axum::extract::{Multipart, Query};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Extension;
use axum::Json;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio_util::io::ReaderStream;

use crate::core::exec::{cache_dir, resolve_sandboxed_path, to_relative_key, uploads_dir};
use crate::core::job_control::{sanitize_filename_stem, unique_output_path, unique_stamp};
use crate::core::session::{
    check_storage_budget_async, current_sid, max_upload_bytes, max_voiceover_bytes,
    spawn_blocking_in_session, try_acquire_probe_permit, try_acquire_upload_slot, ClientIp,
};
use crate::core::sha256::sha256_file_head_hex;
use crate::studio::editor_extras::probe_video_info_sync;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadedMedia {
    pub path: String,
    pub url: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub original_name: Option<String>,
    pub size_bytes: u64,
    pub kind: String,
    #[serde(default)]
    pub deduplicated: bool,
}

fn files_bytes_equal(a: &Path, b: &Path) -> bool {
    use std::io::Read;
    let (Ok(mut fa), Ok(mut fb)) = (fs::File::open(a), fs::File::open(b)) else {
        return false;
    };
    let mut ba = [0u8; 64 * 1024];
    let mut bb = [0u8; 64 * 1024];
    loop {
        let na = match fa.read(&mut ba) {
            Ok(n) => n,
            Err(_) => return false,
        };
        if na == 0 {
            return matches!(fb.read(&mut bb), Ok(0));
        }
        let mut filled = 0usize;
        while filled < na {
            match fb.read(&mut bb[filled..na]) {
                Ok(0) => return false,
                Ok(n) => filled += n,
                Err(_) => return false,
            }
        }
        if ba[..na] != bb[..na] {
            return false;
        }
    }
}

fn find_identical_upload(
    dir: &Path,
    safe_stem: &str,
    ext: &str,
    size_bytes: u64,
    tmp_path: &Path,
) -> Option<std::path::PathBuf> {
    let clean_ext = ext.trim_start_matches('.');
    let mut candidates = vec![dir.join(format!("{safe_stem}.{clean_ext}"))];
    // Also inspect numbered variants `{safe_stem}_N.{ext}` if present
    let prefix = format!("{safe_stem}_");
    let suffix = format!(".{clean_ext}");
    if let Ok(entries) = fs::read_dir(dir) {
        let mut numbered = Vec::new();
        for e in entries.filter_map(Result::ok) {
            let p = e.path();
            if !p.is_file() || p == tmp_path {
                continue;
            }
            let Some(fname) = p.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if let Some(mid) = fname.strip_prefix(&prefix).and_then(|s| s.strip_suffix(&suffix)) {
                if !mid.is_empty() && mid.bytes().all(|b| b.is_ascii_digit()) {
                    numbered.push(p);
                }
            }
        }
        numbered.sort();
        candidates.extend(numbered);
    }
    for cand in candidates {
        if !cand.is_file() || cand == tmp_path {
            continue;
        }
        let Ok(meta) = fs::metadata(&cand) else {
            continue;
        };
        if meta.len() != size_bytes {
            continue;
        }
        if files_bytes_equal(&cand, tmp_path) {
            return Some(cand);
        }
    }
    None
}

fn is_allowed_extension(ext: &str) -> bool {
    matches!(
        ext,
        "mp4" | "mov" | "mkv" | "webm" | "avi" | "m4v" | "3gp"
            | "mp3" | "wav" | "m4a" | "aac" | "flac" | "ogg" | "opus"
            | "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "heic" | "heif"
            | "srt" | "vtt" | "cube"
    )
}

fn detect_kind(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "mp4" | "mov" | "mkv" | "webm" | "avi" | "m4v" | "3gp" => "video",
        "mp3" | "wav" | "m4a" | "aac" | "flac" | "ogg" | "opus" => "audio",
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "heic" | "heif" => "image",
        "srt" | "vtt" => "srt",
        "cube" => "lut",
        _ => "video",
    }
}

/// Validates leading magic bytes so clearly spoofed files (HTML, scripts, executables)
/// renamed with a media extension are rejected before reaching FFmpeg or Python.
fn check_magic_bytes(head: &[u8], kind: &str) -> Result<(), &'static str> {
    if head.is_empty() {
        return Err("El archivo está vacío.");
    }
    // Reject obvious executables / scripts regardless of claimed extension
    if head.starts_with(b"\x7fELF")
        || head.starts_with(b"MZ")
        || head.starts_with(b"#!")
        || head.starts_with(b"<!DOCTYPE")
        || head.starts_with(b"<!doctype")
        || head.starts_with(b"<html")
        || head.starts_with(b"<HTML")
        || head.starts_with(b"<script")
        || head.starts_with(b"<?php")
    {
        return Err("El contenido del archivo no coincide con un archivo multimedia válido.");
    }
    match kind {
        "image" => {
            let is_png = head.starts_with(b"\x89PNG\r\n\x1a\n");
            let is_jpg = head.len() >= 3 && head[0] == 0xff && head[1] == 0xd8 && head[2] == 0xff;
            let is_gif = head.starts_with(b"GIF87a") || head.starts_with(b"GIF89a");
            let is_webp = head.len() >= 12 && &head[0..4] == b"RIFF" && &head[8..12] == b"WEBP";
            let is_bmp = head.starts_with(b"BM");
            let is_heif = head.len() >= 12 && &head[4..8] == b"ftyp";
            if is_png || is_jpg || is_gif || is_webp || is_bmp || is_heif {
                Ok(())
            } else {
                Err("La imagen está dañada o su formato no coincide con la extensión.")
            }
        }
        "video" => {
            let is_isobmff = head.len() >= 8 && (&head[4..8] == b"ftyp" || &head[4..8] == b"moov" || &head[4..8] == b"mdat" || &head[4..8] == b"wide");
            let is_ebml = head.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]);
            let is_avi = head.len() >= 12 && &head[0..4] == b"RIFF" && &head[8..12] == b"AVI ";
            let is_ts = head[0] == 0x47;
            if is_isobmff || is_ebml || is_avi || is_ts || head.len() < 12 {
                Ok(())
            } else {
                Err("El archivo de video está dañado o su formato no es válido.")
            }
        }
        "audio" => {
            let is_id3 = head.starts_with(b"ID3");
            let is_mp3_sync = head.len() >= 2 && head[0] == 0xff && (head[1] & 0xe0) == 0xe0;
            let is_wav = head.len() >= 12 && &head[0..4] == b"RIFF" && &head[8..12] == b"WAVE";
            let is_flac = head.starts_with(b"fLaC");
            let is_ogg = head.starts_with(b"OggS");
            let is_m4a = head.len() >= 8 && &head[4..8] == b"ftyp";
            let is_webm = head.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]);
            if is_id3 || is_mp3_sync || is_wav || is_flac || is_ogg || is_m4a || is_webm || head.len() < 12 {
                Ok(())
            } else {
                Err("El archivo de audio está dañado o su formato no es válido.")
            }
        }
        _ => Ok(()),
    }
}

fn validate_file_magic_and_probe(path: &Path, kind: &str) -> Result<(), (StatusCode, String)> {
    use std::io::Read;
    let mut f = fs::File::open(path)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error leyendo archivo: {e}")))?;
    let mut head = [0u8; 64];
    let n = f.read(&mut head).unwrap_or(0);
    check_magic_bytes(&head[..n], kind)
        .map_err(|msg| (StatusCode::UNSUPPORTED_MEDIA_TYPE, msg.to_string()))?;
    // Verify container integrity with ffprobe when available for video/audio
    if matches!(kind, "video" | "audio") && crate::core::ffmpeg_bin::find_ffprobe().is_some() {
        let path_str = path.to_string_lossy().to_string();
        if let Err(err) = probe_video_info_sync(&path_str) {
            return Err((
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                format!("No se pudo validar el archivo multimedia: {err}"),
            ));
        }
    }
    Ok(())
}

/// Fast pre-upload duplicate check: matches by sanitized stem + extension + exact sizeBytes,
/// and optionally verifies partial SHA-256 of the first 2 MiB.
pub const PRECHECK_HEAD_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrecheckReq {
    pub name: String,
    pub size_bytes: u64,
    #[serde(default)]
    pub head_sha256: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrecheckResp {
    pub exists: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub existing: Option<UploadedMedia>,
}

pub async fn precheck_media(
    Json(req): Json<PrecheckReq>,
) -> Result<Json<PrecheckResp>, (StatusCode, String)> {
    let raw_name = req
        .name
        .rsplit(['/', '\\'])
        .next()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("")
        .to_string();
    let p = Path::new(&raw_name);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("media");
    let ext = p
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !is_allowed_extension(&ext) || req.size_bytes == 0 {
        return Ok(Json(PrecheckResp {
            exists: false,
            existing: None,
        }));
    }
    let safe_stem = sanitize_filename_stem(stem, "media");
    let size_bytes = req.size_bytes;
    let head_sha = req.head_sha256.map(|s| s.trim().to_ascii_lowercase());
    let dir = uploads_dir();

    let found = spawn_blocking_in_session(move || {
        let clean_ext = ext.trim_start_matches('.');
        let mut candidates = vec![dir.join(format!("{safe_stem}.{clean_ext}"))];
        let prefix = format!("{safe_stem}_");
        let suffix = format!(".{clean_ext}");
        if let Ok(entries) = fs::read_dir(&dir) {
            let mut numbered = Vec::new();
            for e in entries.filter_map(Result::ok) {
                let ep = e.path();
                if !ep.is_file() {
                    continue;
                }
                let Some(fname) = ep.file_name().and_then(|n| n.to_str()) else {
                    continue;
                };
                if let Some(mid) = fname.strip_prefix(&prefix).and_then(|s| s.strip_suffix(&suffix)) {
                    if !mid.is_empty() && mid.bytes().all(|b| b.is_ascii_digit()) {
                        numbered.push(ep);
                    }
                }
            }
            numbered.sort();
            candidates.extend(numbered);
        }
        for cand in candidates {
            let Ok(meta) = fs::metadata(&cand) else {
                continue;
            };
            if !meta.is_file() || meta.len() != size_bytes {
                continue;
            }
            if let Some(ref want_hash) = head_sha {
                if want_hash.len() == 64 {
                    let Ok(got) = sha256_file_head_hex(&cand, PRECHECK_HEAD_BYTES) else {
                        continue;
                    };
                    if &got != want_hash {
                        continue;
                    }
                } else {
                    continue;
                }
            } else {
                // Without a content hash, never falsely deduplicate a file that could have different bytes
                continue;
            }
            let rel = to_relative_key(&cand);
            let name = cand
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(&raw_name)
                .to_string();
            let url = format!("/api/media/file?path={}", encode_query(&rel));
            return Some(UploadedMedia {
                path: rel,
                url,
                name,
                original_name: Some(raw_name),
                size_bytes,
                kind: detect_kind(&ext).to_string(),
                deduplicated: true,
            });
        }
        None
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(PrecheckResp {
        exists: found.is_some(),
        existing: found,
    }))
}

fn is_valid_upload_id(id: &str) -> bool {
    (8..=64).contains(&id.len())
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Accepts a raw binary chunk for resumable large uploads (50-500 MB over flaky Wi-Fi).
pub async fn upload_media_chunk(
    Extension(ClientIp(ip)): Extension<ClientIp>,
    headers: HeaderMap,
    body: Body,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let _slot = try_acquire_upload_slot(&ip)?;
    let sid = current_sid().ok_or_else(|| (StatusCode::BAD_REQUEST, "Sesión no inicializada.".to_string()))?;
    let upload_id = headers
        .get("x-upload-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| is_valid_upload_id(s))
        .ok_or_else(|| (StatusCode::BAD_REQUEST, "Identificador de subida inválido.".to_string()))?
        .to_string();
    let index: u32 = headers
        .get("x-chunk-index")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse().ok())
        .ok_or_else(|| (StatusCode::BAD_REQUEST, "Índice de fragmento inválido.".to_string()))?;
    let total_chunks: u32 = headers
        .get("x-chunk-total")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse().ok())
        .filter(|&n: &u32| n >= 1 && n <= 2000)
        .ok_or_else(|| (StatusCode::BAD_REQUEST, "Total de fragmentos inválido.".to_string()))?;
    if index >= total_chunks {
        return Err((StatusCode::BAD_REQUEST, "Índice fuera de rango.".to_string()));
    }

    let chunk_dir = uploads_dir().join(".chunks").join(&upload_id);
    tokio::fs::create_dir_all(&chunk_dir)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error preparando subida: {e}")))?;
    let part_path = chunk_dir.join(format!("{index:06}.part"));
    let mut guard = PartialFileGuard {
        path: part_path.clone(),
        committed: false,
    };

    check_storage_budget_async(sid, 0).await?;

    let mut file = tokio::fs::File::create(&part_path)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error creando fragmento: {e}")))?;
    let mut stream = body.into_data_stream();
    let mut written = 0u64;
    let max_chunk_bytes = 24 * 1024 * 1024u64;
    while let Some(item) = stream.next().await {
        let bytes = item.map_err(|e| (StatusCode::BAD_REQUEST, format!("Error leyendo fragmento: {e}")))?;
        written = written.saturating_add(bytes.len() as u64);
        if written > max_chunk_bytes {
            return Err((StatusCode::PAYLOAD_TOO_LARGE, "Fragmento demasiado grande.".to_string()));
        }
        file.write_all(&bytes)
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error escribiendo fragmento: {e}")))?;
    }
    file.flush()
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error finalizando fragmento: {e}")))?;
    guard.committed = true;

    Ok(Json(serde_json::json!({
        "ok": true,
        "uploadId": upload_id,
        "index": index,
        "bytes": written,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompleteChunkUploadReq {
    pub upload_id: String,
    pub file_name: String,
    pub total_chunks: u32,
}

pub async fn complete_media_chunk_upload(
    Json(req): Json<CompleteChunkUploadReq>,
) -> Result<Json<UploadedMedia>, (StatusCode, String)> {
    if !is_valid_upload_id(&req.upload_id) || req.total_chunks == 0 || req.total_chunks > 2000 {
        return Err((StatusCode::BAD_REQUEST, "Parámetros de subida inválidos.".to_string()));
    }
    let sid = current_sid().ok_or_else(|| (StatusCode::BAD_REQUEST, "Sesión no inicializada.".to_string()))?;
    let orig_name = req
        .file_name
        .rsplit(['/', '\\'])
        .next()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("archivo.mp4")
        .to_string();
    let p = Path::new(&orig_name);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("media");
    let ext = p
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !is_allowed_extension(&ext) {
        return Err((
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            format!("Tipo de archivo no permitido (.{ext})."),
        ));
    }
    let kind = detect_kind(&ext).to_string();
    let kind_ret = kind.clone();
    let safe_stem = sanitize_filename_stem(stem, "media");
    let dir = uploads_dir();
    let chunk_dir = dir.join(".chunks").join(&req.upload_id);
    let max_file = max_upload_bytes();

    check_storage_budget_async(sid, 0).await?;

    let (final_dest, total_bytes, deduplicated) = spawn_blocking_in_session(move || -> Result<(std::path::PathBuf, u64, bool), (StatusCode, String)> {
        use std::io::{Read, Write};
        let tmp_dest = dir.join(format!(".upload_{}.{}.part", unique_stamp(), ext));
        let mut out = fs::File::create(&tmp_dest)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error creando archivo final: {e}")))?;
        let mut total = 0u64;
        let mut buf = [0u8; 64 * 1024];
        for i in 0..req.total_chunks {
            let part = chunk_dir.join(format!("{i:06}.part"));
            if !part.is_file() {
                drop(out);
                let _ = fs::remove_file(&tmp_dest);
                return Err((StatusCode::BAD_REQUEST, format!("Falta el fragmento {i}.")));
            }
            let mut pf = fs::File::open(&part)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error abriendo fragmento {i}: {e}")))?;
            loop {
                let n = pf.read(&mut buf).map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
                if n == 0 {
                    break;
                }
                total = total.saturating_add(n as u64);
                if total > max_file {
                    drop(out);
                    let _ = fs::remove_file(&tmp_dest);
                    let _ = fs::remove_dir_all(&chunk_dir);
                    return Err((
                        StatusCode::PAYLOAD_TOO_LARGE,
                        format!("El archivo supera el límite máximo de {} MB.", max_file / (1024 * 1024)),
                    ));
                }
                out.write_all(&buf[..n])
                    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
            }
        }
        out.flush().map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        drop(out);
        let _ = fs::remove_dir_all(&chunk_dir);

        if let Err(err) = validate_file_magic_and_probe(&tmp_dest, &kind) {
            let _ = fs::remove_file(&tmp_dest);
            return Err(err);
        }
        if let Some(existing) = find_identical_upload(&dir, &safe_stem, &ext, total, &tmp_dest) {
            let _ = fs::remove_file(&tmp_dest);
            return Ok((existing, total, true));
        }
        let target = unique_output_path(&dir, &safe_stem, &ext);
        fs::rename(&tmp_dest, &target)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error guardando archivo: {e}")))?;
        Ok((target, total, false))
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))??;

    let rel = to_relative_key(&final_dest);
    let name = final_dest
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(&orig_name)
        .to_string();
    let url = format!("/api/media/file?path={}", encode_query(&rel));
    Ok(Json(UploadedMedia {
        path: rel,
        url,
        name,
        original_name: Some(orig_name),
        size_bytes: total_bytes,
        kind: kind_ret,
        deduplicated,
    }))
}

/// Deletes an aborted or failed chunked upload directory immediately so session quota is freed.
pub async fn abort_media_chunk_upload(
    axum::extract::Path(upload_id): axum::extract::Path<String>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    if !is_valid_upload_id(&upload_id) {
        return Err((StatusCode::BAD_REQUEST, "Identificador de subida inválido.".to_string()));
    }
    let chunk_dir = uploads_dir().join(".chunks").join(&upload_id);
    let removed = spawn_blocking_in_session(move || {
        if chunk_dir.is_dir() {
            fs::remove_dir_all(&chunk_dir).is_ok()
        } else {
            false
        }
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(serde_json::json!({ "ok": true, "removed": removed })))
}

struct PartialFileGuard {
    path: std::path::PathBuf,
    committed: bool,
}

impl Drop for PartialFileGuard {
    fn drop(&mut self) {
        if !self.committed {
            let _ = fs::remove_file(&self.path);
        }
    }
}

pub async fn upload_media(
    Extension(ClientIp(ip)): Extension<ClientIp>,
    mut multipart: Multipart,
) -> Result<Json<UploadedMedia>, (StatusCode, String)> {
    let _slot = try_acquire_upload_slot(&ip)?;
    let sid = current_sid().ok_or_else(|| (StatusCode::BAD_REQUEST, "Sesión no inicializada.".to_string()))?;
    let max_file = max_upload_bytes();
    let dir = uploads_dir();

    while let Some(mut field) = multipart
        .next_field()
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, format!("Carga inválida: {e}")))?
    {
        if field.name() != Some("file") && field.file_name().is_none() {
            continue;
        }
        let raw_orig_name = field
            .file_name()
            .unwrap_or("archivo.mp4")
            .to_string();
        // Strip any client-supplied directory prefix before echoing or parsing
        let orig_name = raw_orig_name
            .rsplit(['/', '\\'])
            .next()
            .filter(|s| !s.trim().is_empty())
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
            .unwrap_or("")
            .to_ascii_lowercase();
        if !is_allowed_extension(&ext) {
            return Err((
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                format!("Tipo de archivo no permitido (.{ext}). Sube video, audio, imagen, .srt o .cube."),
            ));
        }

        // Fast pre-flight quota check off the async runtime before writing bytes to disk
        check_storage_budget_async(sid.clone(), 0).await?;

        let safe_stem = sanitize_filename_stem(stem, "media");
        let tmp_dest = dir.join(format!(".upload_{}.{}.part", unique_stamp(), ext));
        let mut guard = PartialFileGuard {
            path: tmp_dest.clone(),
            committed: false,
        };

        let mut file = tokio::fs::File::create(&tmp_dest)
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error creando archivo: {e}")))?;

        let mut total = 0u64;
        let mut last_budget_check = 0u64;
        while let Some(chunk) = field
            .chunk()
            .await
            .map_err(|e| (StatusCode::BAD_REQUEST, format!("Error leyendo archivo: {e}")))?
        {
            total = total.saturating_add(chunk.len() as u64);
            if total > max_file {
                return Err((
                    StatusCode::PAYLOAD_TOO_LARGE,
                    format!("El archivo supera el límite máximo de {} MB.", max_file / (1024 * 1024)),
                ));
            }
            // Re-verify session, global quota, and free disk every ~16 MB
            if total.saturating_sub(last_budget_check) >= 16 * 1024 * 1024 {
                last_budget_check = total;
                check_storage_budget_async(sid.clone(), chunk.len() as u64).await?;
            }
            file.write_all(&chunk)
                .await
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error escribiendo archivo: {e}")))?;
        }
        if total == 0 {
            return Err((StatusCode::BAD_REQUEST, "El archivo está vacío.".to_string()));
        }
        file.flush()
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error finalizando archivo: {e}")))?;
        drop(file);

        // Validate magic bytes & container integrity before committing to uploads/
        let kind_for_check = detect_kind(&ext).to_string();
        let dir_clone = dir.clone();
        let stem_clone = safe_stem.clone();
        let ext_clone = ext.clone();
        let tmp_clone = tmp_dest.clone();
        let (final_dest, deduplicated) = spawn_blocking_in_session(move || -> Result<(std::path::PathBuf, bool), (StatusCode, String)> {
            validate_file_magic_and_probe(&tmp_clone, &kind_for_check)?;
            // Serialize dedup + unique path allocation + rename per upload directory
            // so concurrent uploads in the same session never overwrite or duplicate each other
            // without blocking unrelated sessions during byte comparison.
            static DIR_LOCKS: OnceLock<Mutex<HashMap<std::path::PathBuf, Arc<Mutex<()>>>>> = OnceLock::new();
            let dir_lock = {
                let mut map = DIR_LOCKS
                    .get_or_init(|| Mutex::new(HashMap::new()))
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                if map.len() > 256 {
                    map.retain(|_, m| Arc::strong_count(m) > 1);
                }
                Arc::clone(map.entry(dir_clone.clone()).or_insert_with(|| Arc::new(Mutex::new(()))))
            };
            let _lock = dir_lock.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(existing) = find_identical_upload(&dir_clone, &stem_clone, &ext_clone, total, &tmp_clone) {
                let _ = fs::remove_file(&tmp_clone);
                return Ok((existing, true));
            }
            let target = unique_output_path(&dir_clone, &stem_clone, &ext_clone);
            fs::rename(&tmp_clone, &target).map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error guardando archivo: {e}")))?;
            Ok((target, false))
        })
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))??;
        guard.committed = true;

        let rel = to_relative_key(&final_dest);
        let name = final_dest
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&orig_name)
            .to_string();
        let url = format!("/api/media/file?path={}", encode_query(&rel));
        return Ok(Json(UploadedMedia {
            path: rel,
            url,
            name,
            original_name: Some(orig_name),
            size_bytes: total,
            kind: detect_kind(&ext).to_string(),
            deduplicated,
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
    let items = spawn_blocking_in_session(|| {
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
                if name.starts_with('.') || name.ends_with(".part") || name.ends_with(".tmp") {
                    continue;
                }
                let ext = p.extension().and_then(|n| n.to_str()).unwrap_or("");
                let rel = to_relative_key(&p);
                let url = format!("/api/media/file?path={}", encode_query(&rel));
                out.push(UploadedMedia {
                    path: rel,
                    url,
                    name,
                    original_name: None,
                    size_bytes,
                    kind: detect_kind(ext).to_string(),
                    deduplicated: false,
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

/// Formats a Unix timestamp (seconds) as an RFC 9110 IMF-fixdate HTTP-date string.
fn format_http_date(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let sod = secs % 86_400;
    let hour = sod / 3600;
    let min = (sod % 3600) / 60;
    let sec = sod % 60;
    // Day of week: 1970-01-01 was Thursday (index 4 in Sun=0..Sat=6)
    let wday = ((days + 4).rem_euclid(7)) as usize;
    const WDAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const MONTHS: [&str; 12] = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun",
        "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    // Howard Hinnant's civil_from_days
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    format!(
        "{}, {:02} {} {:04} {:02}:{:02}:{:02} GMT",
        WDAYS[wday],
        d,
        MONTHS[(m - 1) as usize],
        year,
        hour,
        min,
        sec
    )
}

/// Parses an RFC 9110 IMF-fixdate HTTP-date string into Unix timestamp seconds.
fn parse_http_date(s: &str) -> Option<u64> {
    let s = s.trim();
    // Example: "Sun, 06 Nov 1994 08:49:37 GMT"
    let rest = s.split_once(',')?.1.trim();
    let mut parts = rest.split_whitespace();
    let day: u64 = parts.next()?.parse().ok()?;
    let mon_str = parts.next()?;
    let year: i64 = parts.next()?.parse().ok()?;
    let time_str = parts.next()?;
    let tz = parts.next()?;
    if tz != "GMT" || parts.next().is_some() {
        return None;
    }
    let month: u64 = match mon_str {
        "Jan" => 1, "Feb" => 2, "Mar" => 3, "Apr" => 4,
        "May" => 5, "Jun" => 6, "Jul" => 7, "Aug" => 8,
        "Sep" => 9, "Oct" => 10, "Nov" => 11, "Dec" => 12,
        _ => return None,
    };
    let mut tparts = time_str.split(':');
    let hour: u64 = tparts.next()?.parse().ok()?;
    let min: u64 = tparts.next()?.parse().ok()?;
    let sec: u64 = tparts.next()?.parse().ok()?;
    if tparts.next().is_some() || !(1..=31).contains(&day) || hour > 23 || min > 59 || sec > 60 {
        return None;
    }
    // Howard Hinnant's days_from_civil
    let y = year - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe as i64 - 719_468;
    if days < 0 {
        return None;
    }
    Some((days as u64) * 86_400 + hour * 3600 + min * 60 + sec)
}

fn etag_matches_weak(header_val: &str, etag: &str) -> bool {
    let target = etag.strip_prefix("W/").unwrap_or(etag);
    header_val.split(',').any(|tok| {
        let t = tok.trim();
        t == "*" || t.strip_prefix("W/").unwrap_or(t) == target
    })
}

fn if_range_allows_partial(if_range: &str, etag: &str, mtime_secs: u64) -> bool {
    let v = if_range.trim();
    if v.starts_with('"') || v.starts_with("W/\"") {
        // RFC 9110 §13.1.5: If-Range requires strong comparison
        !v.starts_with("W/") && v == etag
    } else if let Some(secs) = parse_http_date(v) {
        secs == mtime_secs
    } else {
        false
    }
}

fn is_immutable_cache_path(rel_path: &str) -> bool {
    let normalized = rel_path.replace('\\', "/");
    let trimmed = normalized.trim_start_matches('/');
    if let Some(rest) = trimmed.strip_prefix("cache/") {
        if rest.starts_with("proxies/")
            || rest.starts_with("wf_")
            || rest.starts_with("rev_aud_")
        {
            return true;
        }
        // Hashed filmstrip cache directories: cache/<16 hex chars>/...
        if let Some((dir, _)) = rest.split_once('/') {
            return dir.len() == 16 && dir.bytes().all(|b| b.is_ascii_hexdigit());
        }
    }
    false
}

fn parse_byte_range(rh: &str, total_len: u64) -> Option<Result<(u64, u64), ()>> {
    let spec = rh.strip_prefix("bytes=")?;
    let first_spec = spec.split(',').next().unwrap_or("").trim();
    let (s_str, e_str) = match first_spec.split_once('-') {
        Some((a, b)) => (a.trim(), b.trim()),
        None => return Some(Err(())),
    };
    let max_chunk = 8 * 1024 * 1024u64; // Exact 8 MB inclusive slice cap
    if total_len == 0 {
        return Some(Err(()));
    }
    if s_str.is_empty() && !e_str.is_empty() {
        let suffix_len = match e_str.parse::<u64>() {
            Ok(v) if v > 0 => v,
            _ => return Some(Err(())),
        };
        let start = total_len.saturating_sub(suffix_len);
        let end = total_len - 1;
        return Some(Ok((start, end)));
    }
    if s_str.is_empty() {
        return Some(Err(()));
    }
    let start = match s_str.parse::<u64>() {
        Ok(v) => v,
        Err(_) => return Some(Err(())),
    };
    if start >= total_len {
        return Some(Err(()));
    }
    let end = if !e_str.is_empty() {
        match e_str.parse::<u64>() {
            Ok(v) => v.min(total_len - 1),
            Err(_) => return Some(Err(())),
        }
    } else {
        start
            .saturating_add(max_chunk.saturating_sub(1))
            .min(total_len - 1)
    };
    if start > end {
        return Some(Err(()));
    }
    Some(Ok((start, end)))
}

fn range_not_satisfiable_response(total_len: u64, etag: &str, last_modified: &str) -> Response {
    Response::builder()
        .status(StatusCode::RANGE_NOT_SATISFIABLE)
        .header(header::CONTENT_RANGE, format!("bytes */{total_len}"))
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ETAG, etag)
        .header(header::LAST_MODIFIED, last_modified)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(Body::empty())
        .unwrap()
}

/// Serves sandboxed media files with full HTTP Range (206 Partial Content),
/// ETag/Last-Modified conditional 304 revalidation, If-Range, and RFC 9110 416 support
/// so HTML5 <video> and <audio> scrubbing in the editor is instant and cache-friendly.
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
    let mtime_dur = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .unwrap_or_default();
    let mtime_secs = mtime_dur.as_secs();
    let mtime_nanos = mtime_dur.as_nanos();
    let etag = format!("\"{total_len:x}-{mtime_nanos:x}\"");
    let last_modified = format_http_date(mtime_secs);
    let cache_control = if !q.download && is_immutable_cache_path(&q.path) {
        "private, max-age=86400, immutable"
    } else {
        "private, max-age=3600"
    };

    // Conditional requests: If-None-Match takes precedence over If-Modified-Since
    let not_modified = if let Some(inm) = headers.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) {
        etag_matches_weak(inm, &etag)
    } else if let Some(ims) = headers.get(header::IF_MODIFIED_SINCE).and_then(|v| v.to_str().ok()) {
        parse_http_date(ims).map(|ims_secs| mtime_secs <= ims_secs).unwrap_or(false)
    } else {
        false
    };
    if not_modified {
        return Ok(Response::builder()
            .status(StatusCode::NOT_MODIFIED)
            .header(header::ETAG, &etag)
            .header(header::LAST_MODIFIED, &last_modified)
            .header(header::CACHE_CONTROL, cache_control)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
            .body(Body::empty())
            .unwrap());
    }

    let mime = mime_guess::from_path(&canon)
        .first_or_octet_stream()
        .to_string();

    let range_header = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    let if_range_ok = headers
        .get(header::IF_RANGE)
        .and_then(|v| v.to_str().ok())
        .map(|ir| if_range_allows_partial(ir, &etag, mtime_secs))
        .unwrap_or(true);

    let (status, start, end) = if let (Some(rh), true) = (range_header, if_range_ok) {
        match parse_byte_range(rh, total_len) {
            Some(Ok((s, e))) => (StatusCode::PARTIAL_CONTENT, s, e),
            Some(Err(())) => return Ok(range_not_satisfiable_response(total_len, &etag, &last_modified)),
            None => (StatusCode::OK, 0, total_len.saturating_sub(1)),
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
        .header(header::CACHE_CONTROL, cache_control)
        .header(header::ETAG, &etag)
        .header(header::LAST_MODIFIED, &last_modified)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CONTENT_SECURITY_POLICY, "default-src 'none'; sandbox");

    if status == StatusCode::PARTIAL_CONTENT {
        resp = resp.header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{end}/{total_len}"),
        );
    }
    if q.download {
        if let Some(name) = Path::new(&q.path).file_name().and_then(|n| n.to_str()) {
            let cleaned: String = name
                .chars()
                .filter(|c| !matches!(c, '"' | '\\' | '\r' | '\n' | '\0'))
                .take(120)
                .collect();
            if !cleaned.is_empty() {
                // RFC 5987 filename* preserves Unicode accents/ñ while ASCII fallback stays safe
                let ascii_fallback: String = cleaned
                    .chars()
                    .map(|c| if c.is_ascii() && !c.is_ascii_control() { c } else { '_' })
                    .collect();
                let utf8_encoded = encode_rfc5987(&cleaned);
                let disp = format!("attachment; filename=\"{ascii_fallback}\"; filename*=UTF-8''{utf8_encoded}");
                if let Ok(hv) = HeaderValue::from_str(&disp) {
                    resp = resp.header(header::CONTENT_DISPOSITION, hv);
                }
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
    let existing = spawn_blocking_in_session(move || {
        req.paths
            .into_iter()
            .filter(|p| resolve_sandboxed_path(p).map(|c| c.is_file()).unwrap_or(false))
            .collect::<Vec<_>>()
    })
    .await
    .unwrap_or_default();
    Json(existing)
}

#[derive(Deserialize)]
pub struct PathReq {
    pub path: String,
}

pub async fn get_file_mtime(Json(req): Json<PathReq>) -> Result<Json<u64>, (StatusCode, String)> {
    let path_str = req.path;
    let mtime = spawn_blocking_in_session(move || -> Result<u64, (StatusCode, String)> {
        let canon = resolve_sandboxed_path(&path_str).map_err(|e| (StatusCode::NOT_FOUND, e))?;
        let mtime = fs::metadata(&canon)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        Ok(mtime)
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))??;
    Ok(Json(mtime))
}

pub fn encode_rfc5987(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

pub async fn delete_media(Json(req): Json<PathReq>) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let sid = current_sid();
    if let Some(job) = crate::core::exec::current_heavy_job_for_session(&sid) {
        return Err((
            StatusCode::CONFLICT,
            format!("Hay un trabajo activo ({job}). Espera a que termine o cancélalo antes de eliminar archivos."),
        ));
    }
    let path_str = req.path;
    spawn_blocking_in_session(move || -> Result<(), (StatusCode, String)> {
        let canon = resolve_sandboxed_path(&path_str).map_err(|e| (StatusCode::NOT_FOUND, e))?;
        let up = fs::canonicalize(uploads_dir()).unwrap_or_else(|_| uploads_dir());
        if !canon.starts_with(&up) {
            return Err((StatusCode::FORBIDDEN, "Solo se pueden borrar archivos subidos.".to_string()));
        }
        fs::remove_file(&canon)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("No se pudo eliminar: {e}")))?;
        Ok(())
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))??;
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn probe_media(Json(req): Json<PathReq>) -> Result<Json<crate::core::models::VideoInfo>, (StatusCode, String)> {
    let _permit = try_acquire_probe_permit()?;
    let canon = resolve_sandboxed_path(&req.path).map_err(|e| (StatusCode::NOT_FOUND, e))?;
    let canon_str = canon.to_string_lossy().to_string();
    let orig = req.path.clone();
    let mut info = spawn_blocking_in_session(move || probe_video_info_sync(&canon_str))
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    info.path = orig;
    Ok(Json(info))
}

pub async fn upload_voiceover(
    Extension(ClientIp(ip)): Extension<ClientIp>,
    headers: HeaderMap,
    body: Body,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let _slot = try_acquire_upload_slot(&ip)?;
    let sid = current_sid().ok_or_else(|| (StatusCode::BAD_REQUEST, "Sesión no inicializada.".to_string()))?;
    let max_voice = max_voiceover_bytes();
    check_storage_budget_async(sid.clone(), 0).await?;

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

    let raw_path = cache_dir().join(format!("voice_{}.{ext_hint}", unique_stamp()));
    let mut guard = PartialFileGuard {
        path: raw_path.clone(),
        committed: false,
    };
    let mut file = tokio::fs::File::create(&raw_path)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error creando audio temporal: {e}")))?;

    let mut stream = body.into_data_stream();
    let mut total = 0u64;
    while let Some(item) = stream.next().await {
        let chunk = item.map_err(|e| (StatusCode::BAD_REQUEST, format!("Error leyendo audio: {e}")))?;
        total = total.saturating_add(chunk.len() as u64);
        if total > max_voice {
            return Err((
                StatusCode::PAYLOAD_TOO_LARGE,
                format!("La grabación supera el límite de {} MB.", max_voice / (1024 * 1024)),
            ));
        }
        file.write_all(&chunk)
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error escribiendo audio: {e}")))?;
    }
    if total == 0 {
        return Err((StatusCode::BAD_REQUEST, "Audio vacío.".to_string()));
    }
    file.flush()
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("Error finalizando audio: {e}")))?;
    drop(file);

    check_storage_budget_async(sid, total).await?;
    guard.committed = true;
    let saved = crate::studio::studio_media::save_voiceover_from_path(raw_path)
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let rel = to_relative_key(Path::new(&saved));
    Ok(Json(serde_json::json!({ "path": rel })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn http_date_roundtrip_rfc9110() {
        assert_eq!(format_http_date(0), "Thu, 01 Jan 1970 00:00:00 GMT");
        assert_eq!(format_http_date(784_111_777), "Sun, 06 Nov 1994 08:49:37 GMT");
        assert_eq!(parse_http_date("Sun, 06 Nov 1994 08:49:37 GMT"), Some(784_111_777));
        assert_eq!(parse_http_date("Thu, 01 Jan 1970 00:00:00 GMT"), Some(0));
        assert_eq!(parse_http_date("invalid"), None);
    }

    #[test]
    fn etag_and_if_range_matching() {
        let etag = "\"abc-123\"";
        assert!(etag_matches_weak("\"abc-123\"", etag));
        assert!(etag_matches_weak("W/\"abc-123\"", etag));
        assert!(etag_matches_weak("\"other\", W/\"abc-123\"", etag));
        assert!(etag_matches_weak("*", etag));
        assert!(!etag_matches_weak("\"def-456\"", etag));

        assert!(if_range_allows_partial("\"abc-123\"", etag, 784_111_777));
        assert!(!if_range_allows_partial("W/\"abc-123\"", etag, 784_111_777));
        assert!(!if_range_allows_partial("\"other\"", etag, 784_111_777));
        assert!(if_range_allows_partial("Sun, 06 Nov 1994 08:49:37 GMT", etag, 784_111_777));
        assert!(!if_range_allows_partial("Sun, 06 Nov 1994 08:49:38 GMT", etag, 784_111_777));
    }

    #[test]
    fn parse_byte_range_exact_chunk_and_416_cases() {
        let total = 20 * 1024 * 1024u64;
        let max_chunk = 8 * 1024 * 1024u64;
        // Open-ended range caps at exact 8 MiB inclusive (end - start + 1 == 8 MiB)
        let (s, e) = parse_byte_range("bytes=0-", total).unwrap().unwrap();
        assert_eq!((s, e), (0, max_chunk - 1));
        assert_eq!(e - s + 1, max_chunk);

        let (s2, e2) = parse_byte_range("bytes=100-", total).unwrap().unwrap();
        assert_eq!(e2 - s2 + 1, max_chunk);

        // Suffix range
        assert_eq!(parse_byte_range("bytes=-500", total), Some(Ok((total - 500, total - 1))));
        assert_eq!(parse_byte_range("bytes=-0", total), Some(Err(())));

        // Out-of-bounds & malformed ranges -> 416
        assert_eq!(parse_byte_range("bytes=999999999-", total), Some(Err(())));
        assert_eq!(parse_byte_range("bytes=10-5", total), Some(Err(())));
        assert_eq!(parse_byte_range("bytes=0-abc", total), Some(Err(())));
        assert_eq!(parse_byte_range("bytes=0-10-20", total), Some(Err(())));
        assert_eq!(parse_byte_range("bytes=0-", 0), Some(Err(())));
        assert_eq!(parse_byte_range("items=0-1", total), None);
    }

    #[test]
    fn immutable_cache_path_detection() {
        assert!(is_immutable_cache_path("cache/proxies/px_0123456789abcdef.mp4"));
        assert!(is_immutable_cache_path("cache/wf_0123456789abcdef.json"));
        assert!(is_immutable_cache_path("cache/rev_aud_0123456789abcdef.m4a"));
        assert!(is_immutable_cache_path("cache/0123456789abcdef/thumb_001.jpg"));
        assert!(!is_immutable_cache_path("uploads/video.mp4"));
        assert!(!is_immutable_cache_path("exports/final.mp4"));
        assert!(!is_immutable_cache_path("cache/voice_123.webm"));
    }

    #[test]
    fn serve_416_includes_content_range() {
        let resp = range_not_satisfiable_response(1234, "\"abc-1\"", "Thu, 01 Jan 1970 00:00:00 GMT");
        assert_eq!(resp.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(
            resp.headers().get(header::CONTENT_RANGE).and_then(|v| v.to_str().ok()),
            Some("bytes */1234")
        );
    }

    #[test]
    fn find_identical_upload_deduplicates_only_exact_content() {
        let dir = std::env::temp_dir().join(format!(
            "dory_dedup_test_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let existing = dir.join("clip.mp4");
        let existing_v1 = dir.join("clip_1.mp4");
        fs::write(&existing, b"hello-video-A").unwrap();
        fs::write(&existing_v1, b"hello-video-B").unwrap();

        let tmp_match_base = dir.join(".tmp_a.part");
        fs::write(&tmp_match_base, b"hello-video-A").unwrap();
        assert_eq!(
            find_identical_upload(&dir, "clip", "mp4", 13, &tmp_match_base),
            Some(existing.clone())
        );

        let tmp_match_v1 = dir.join(".tmp_b.part");
        fs::write(&tmp_match_v1, b"hello-video-B").unwrap();
        assert_eq!(
            find_identical_upload(&dir, "clip", "mp4", 13, &tmp_match_v1),
            Some(existing_v1.clone())
        );

        // Same size (13 bytes) but different bytes -> must NOT match
        let tmp_diff = dir.join(".tmp_c.part");
        fs::write(&tmp_diff, b"hello-video-C").unwrap();
        assert_eq!(find_identical_upload(&dir, "clip", "mp4", 13, &tmp_diff), None);

        // Different size -> must NOT match
        let tmp_short = dir.join(".tmp_d.part");
        fs::write(&tmp_short, b"short").unwrap();
        assert_eq!(find_identical_upload(&dir, "clip", "mp4", 5, &tmp_short), None);

        // Different stem -> must NOT match
        assert_eq!(find_identical_upload(&dir, "other", "mp4", 13, &tmp_match_base), None);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn magic_bytes_reject_spoofed_media_and_accept_valid_headers() {
        assert!(check_magic_bytes(b"\x89PNG\r\n\x1a\n0000", "image").is_ok());
        assert!(check_magic_bytes(b"\xff\xd8\xff\xe0\x00\x10JFIF", "image").is_ok());
        assert!(check_magic_bytes(b"RIFF\x10\x00\x00\x00WEBP", "image").is_ok());
        assert!(check_magic_bytes(b"\x00\x00\x00\x18ftypmp42", "video").is_ok());
        assert!(check_magic_bytes(&[0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0], "video").is_ok());
        assert!(check_magic_bytes(b"ID3\x04\x00\x00\x00\x00\x00\x00\x00\x00", "audio").is_ok());
        assert!(check_magic_bytes(b"fLaC\x00\x00\x00\x22\x00\x00\x00\x00", "audio").is_ok());

        // Spoofed scripts/executables must be rejected
        assert!(check_magic_bytes(b"<!DOCTYPE html><html>", "video").is_err());
        assert!(check_magic_bytes(b"\x7fELF\x02\x01\x01\x00\x00\x00\x00\x00", "video").is_err());
        assert!(check_magic_bytes(b"#!/bin/sh\nrm -rf /", "audio").is_err());
        assert!(check_magic_bytes(b"not-a-real-image-data", "image").is_err());
    }
}

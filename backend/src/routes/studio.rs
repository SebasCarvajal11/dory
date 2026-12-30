use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::core::exec::{
    autosave_path, map_job_error_to_http, projects_dir, recents_path, resolve_sandboxed_path,
    to_relative_key,
};
use crate::core::job_control::{sanitize_filename_stem, unique_output_path};
use crate::core::models::SubtitleCue;
use crate::core::studio_models::{ExportEncoderInfo, StudioExportResult, StudioProject};
use crate::studio::editor_extras::{detect_silence_smart_sync, format_srt, parse_srt_text};

fn recents_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn err_400(msg: impl Into<String>) -> (StatusCode, String) {
    (StatusCode::BAD_REQUEST, msg.into())
}

pub struct JobHttpError {
    status: StatusCode,
    message: String,
    retry_after_secs: Option<u32>,
}

impl IntoResponse for JobHttpError {
    fn into_response(self) -> Response {
        let mut resp = (self.status, self.message).into_response();
        if let Some(secs) = self.retry_after_secs {
            if let Ok(hv) = HeaderValue::from_str(&secs.to_string()) {
                resp.headers_mut().insert(header::RETRY_AFTER, hv);
            }
        }
        resp
    }
}

impl From<(StatusCode, String)> for JobHttpError {
    fn from((status, message): (StatusCode, String)) -> Self {
        let retry_after_secs = match status {
            StatusCode::SERVICE_UNAVAILABLE | StatusCode::TOO_MANY_REQUESTS => Some(5),
            _ => None,
        };
        Self { status, message, retry_after_secs }
    }
}

fn job_err(msg: String) -> JobHttpError {
    let (status, clean) = map_job_error_to_http(msg);
    let retry_after_secs = match status {
        StatusCode::SERVICE_UNAVAILABLE | StatusCode::TOO_MANY_REQUESTS => Some(5),
        _ => None,
    };
    JobHttpError {
        status,
        message: clean,
        retry_after_secs,
    }
}

fn sandbox_err(msg: String) -> (StatusCode, String) {
    let status = if msg.starts_with("Acceso denegado") {
        StatusCode::FORBIDDEN
    } else {
        StatusCode::BAD_REQUEST
    };
    (status, msg)
}

fn write_file_atomic(dest: &Path, content: &[u8]) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let tmp_name = format!(
        "{}.{}.tmp",
        dest.file_name().and_then(|n| n.to_str()).unwrap_or("file"),
        crate::core::job_control::unique_stamp()
    );
    let tmp = dest.with_file_name(tmp_name);
    if let Err(e) = fs::write(&tmp, content) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Error escribiendo archivo temporal: {e}"));
    }
    if let Err(e) = fs::rename(&tmp, dest) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Error guardando archivo: {e}"));
    }
    Ok(())
}

fn resolve_in_subdir_with_exts(
    raw: &str,
    subdir: &Path,
    allowed_exts: &[&str],
    label: &str,
) -> Result<PathBuf, (StatusCode, String)> {
    let canon = resolve_sandboxed_path(raw).map_err(sandbox_err)?;
    let base = fs::canonicalize(subdir).unwrap_or_else(|_| subdir.to_path_buf());
    if !canon.starts_with(&base) {
        return Err((
            StatusCode::FORBIDDEN,
            format!("Acceso denegado: {label} debe estar dentro de su carpeta permitida."),
        ));
    }
    let fname_lower = canon
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !allowed_exts.iter().any(|ext| fname_lower.ends_with(ext)) {
        return Err((
            StatusCode::BAD_REQUEST,
            format!("Extensión no permitida para {label}."),
        ));
    }
    Ok(canon)
}

fn resolve_with_exts(raw: &str, allowed_exts: &[&str], label: &str) -> Result<PathBuf, (StatusCode, String)> {
    let canon = resolve_sandboxed_path(raw).map_err(sandbox_err)?;
    let fname_lower = canon
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !allowed_exts.iter().any(|ext| fname_lower.ends_with(ext)) {
        return Err((
            StatusCode::BAD_REQUEST,
            format!("Extensión no permitida para {label}."),
        ));
    }
    Ok(canon)
}

fn decode_text_utf8_or_latin1(bytes: &[u8]) -> String {
    match String::from_utf8(bytes.to_vec()) {
        Ok(s) => s,
        Err(_) => bytes.iter().map(|&b| b as char).collect(),
    }
}

fn remap_project_paths(mut project: StudioProject) -> Result<StudioProject, (StatusCode, String)> {
    for clip in &mut project.clips {
        if !clip.src.trim().is_empty() {
            let canon = resolve_sandboxed_path(&clip.src).map_err(|e| {
                let st = if e.starts_with("Acceso denegado") {
                    StatusCode::FORBIDDEN
                } else {
                    StatusCode::BAD_REQUEST
                };
                (
                    st,
                    format!(
                        "El archivo del clip '{}' no es accesible en tu sesión ({e})",
                        clip.name
                    ),
                )
            })?;
            clip.src = canon.to_string_lossy().to_string();
        }
        if let Some(mask) = clip.bg_mask_path.clone() {
            if !mask.trim().is_empty() {
                let canon = resolve_sandboxed_path(&mask).map_err(|e| {
                    let st = if e.starts_with("Acceso denegado") {
                        StatusCode::FORBIDDEN
                    } else {
                        StatusCode::BAD_REQUEST
                    };
                    (
                        st,
                        format!(
                            "La máscara de fondo del clip '{}' no es accesible en tu sesión ({e})",
                            clip.name
                        ),
                    )
                })?;
                clip.bg_mask_path = Some(canon.to_string_lossy().to_string());
            }
        }
    }
    if let Some(lut) = project.lut_path.clone() {
        if !lut.trim().is_empty() {
            let canon = resolve_with_exts(&lut, &[".cube"], "LUT")?;
            project.lut_path = Some(canon.to_string_lossy().to_string());
        }
    }
    if let Some(wm) = project.watermark.as_mut() {
        if wm.enabled && !wm.path.trim().is_empty() {
            let canon = resolve_sandboxed_path(&wm.path).map_err(|e| {
                let st = if e.starts_with("Acceso denegado") {
                    StatusCode::FORBIDDEN
                } else {
                    StatusCode::BAD_REQUEST
                };
                (st, format!("La marca de agua no es accesible en tu sesión ({e})"))
            })?;
            wm.path = canon.to_string_lossy().to_string();
        } else if !wm.path.trim().is_empty() {
            // Even if disabled, reject traversal/cross-session paths
            let canon = resolve_sandboxed_path(&wm.path).map_err(sandbox_err)?;
            wm.path = canon.to_string_lossy().to_string();
        }
    }
    if let Some(opts) = project.export_options.as_mut() {
        // Always keep exports inside the server's sandboxed exports_dir
        opts.output_dir = None;
    }
    Ok(project)
}

fn relativize_export_result(mut res: StudioExportResult) -> StudioExportResult {
    let rel = to_relative_key(Path::new(&res.path));
    res.path = rel;
    res
}

pub async fn encoder_info() -> Result<Json<ExportEncoderInfo>, (StatusCode, String)> {
    let info = crate::studio::studio_export::get_export_encoder_info()
        .await
        .map_err(err_400)?;
    Ok(Json(info))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathReq {
    pub path: String,
}

pub async fn generate_proxy(Json(req): Json<PathReq>) -> Result<Json<String>, JobHttpError> {
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let out = crate::studio::studio_media::generate_preview_proxy(canon.to_string_lossy().to_string())
        .await
        .map_err(job_err)?;
    Ok(Json(to_relative_key(Path::new(&out))))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathsReq {
    pub paths: Vec<String>,
}

pub async fn lookup_proxies(Json(req): Json<PathsReq>) -> Json<std::collections::HashMap<String, String>> {
    let found = crate::core::session::spawn_blocking_in_session(move || {
        let mut map = std::collections::HashMap::new();
        for p in req.paths {
            let Ok(canon) = resolve_sandboxed_path(&p) else {
                continue;
            };
            if let Some(out) = crate::studio::studio_media::lookup_existing_proxy(&canon.to_string_lossy()) {
                map.insert(p, to_relative_key(Path::new(&out)));
            }
        }
        map
    })
    .await
    .unwrap_or_default();
    Json(found)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneCutsReq {
    pub path: String,
    pub source_start: Option<f64>,
    pub source_duration: Option<f64>,
    pub threshold: Option<f64>,
}

pub async fn detect_scene_cuts(Json(req): Json<SceneCutsReq>) -> Result<Json<Vec<f64>>, JobHttpError> {
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let cuts = crate::studio::studio_media::detect_scene_cuts(
        canon.to_string_lossy().to_string(),
        req.source_start,
        req.source_duration,
        req.threshold,
    )
    .await
    .map_err(job_err)?;
    Ok(Json(cuts))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReverseAudioReq {
    pub path: String,
    pub source_start: f64,
    pub source_duration: f64,
}

pub async fn extract_reversed_audio(Json(req): Json<ReverseAudioReq>) -> Result<Json<String>, (StatusCode, String)> {
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let out = crate::studio::studio_media::extract_reversed_audio(
        canon.to_string_lossy().to_string(),
        req.source_start,
        req.source_duration,
    )
    .await
    .map_err(err_400)?;
    Ok(Json(to_relative_key(Path::new(&out))))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WaveformReq {
    pub path: String,
    pub samples: Option<u32>,
}

pub async fn extract_waveform(Json(req): Json<WaveformReq>) -> Result<Json<Vec<f32>>, (StatusCode, String)> {
    let _permit = crate::core::session::try_acquire_probe_permit()?;
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let peaks = crate::studio::studio_media::extract_waveform(
        canon.to_string_lossy().to_string(),
        req.samples,
    )
    .await
    .map_err(err_400)?;
    Ok(Json(peaks))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilmstripReq {
    pub path: String,
    pub duration: f64,
    pub count: Option<u32>,
}

pub async fn extract_filmstrip(Json(req): Json<FilmstripReq>) -> Result<Json<Vec<String>>, (StatusCode, String)> {
    let _permit = crate::core::session::try_acquire_probe_permit()?;
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let frames = crate::studio::studio_media::extract_filmstrip(
        canon.to_string_lossy().to_string(),
        req.duration,
        req.count,
    )
    .await
    .map_err(err_400)?;
    let rels = frames
        .into_iter()
        .map(|f| to_relative_key(Path::new(&f)))
        .collect();
    Ok(Json(rels))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreezeReq {
    pub path: String,
    pub time_sec: f64,
}

pub async fn extract_freeze_frame(Json(req): Json<FreezeReq>) -> Result<Json<String>, (StatusCode, String)> {
    let _permit = crate::core::session::try_acquire_probe_permit()?;
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let out = crate::studio::studio_media::extract_freeze_frame(
        canon.to_string_lossy().to_string(),
        req.time_sec,
    )
    .await
    .map_err(err_400)?;
    Ok(Json(to_relative_key(Path::new(&out))))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BeatsReq {
    pub path: String,
    pub source_start: Option<f64>,
    pub source_duration: Option<f64>,
}

pub async fn detect_beats(Json(req): Json<BeatsReq>) -> Result<Json<Vec<f64>>, JobHttpError> {
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let beats = crate::studio::studio_media::detect_beats(
        canon.to_string_lossy().to_string(),
        req.source_start,
        req.source_duration,
    )
    .await
    .map_err(job_err)?;
    Ok(Json(beats))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HookReq {
    pub path: String,
    pub source_start: f64,
    pub source_duration: f64,
    pub window_sec: Option<f64>,
}

pub async fn detect_hook_window(Json(req): Json<HookReq>) -> Result<Json<crate::studio::studio_media::HookWindow>, (StatusCode, String)> {
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let res = crate::studio::studio_media::detect_hook_window(
        canon.to_string_lossy().to_string(),
        req.source_start,
        req.source_duration,
        req.window_sec,
    )
    .await
    .map_err(err_400)?;
    Ok(Json(res))
}

#[derive(Deserialize)]
pub struct SfxReq {
    pub kind: String,
}

pub async fn generate_sfx(Json(req): Json<SfxReq>) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let asset = crate::studio::studio_sfx::generate_sfx_asset(req.kind)
        .await
        .map_err(err_400)?;
    let rel = to_relative_key(Path::new(&asset.path));
    Ok(Json(serde_json::json!({
        "path": rel,
        "duration": asset.duration,
        "label": asset.label
    })))
}

pub async fn load_lut(Json(req): Json<PathReq>) -> Result<Json<crate::studio::studio_filters::LutCubeData>, (StatusCode, String)> {
    let canon = resolve_with_exts(&req.path, &[".cube"], "el archivo LUT")?;
    let data = crate::studio::studio_filters::load_lut_cube(canon.to_string_lossy().to_string())
        .await
        .map_err(err_400)?;
    Ok(Json(data))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SilenceReq {
    pub path: String,
    pub trim_start: f64,
    pub trim_end: f64,
    pub noise_db: Option<f64>,
    pub min_silence: Option<f64>,
    pub lead_pad: Option<f64>,
    pub tail_pad: Option<f64>,
    pub min_keep: Option<f64>,
    #[serde(default = "default_true")]
    pub auto_threshold: bool,
    pub fps: Option<f64>,
}

fn default_true() -> bool {
    true
}

pub async fn detect_silence_smart(Json(req): Json<SilenceReq>) -> Result<Json<crate::studio::editor_extras::SmartSilenceResult>, JobHttpError> {
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let res = crate::core::session::spawn_blocking_in_session(move || {
        detect_silence_smart_sync(
            &canon.to_string_lossy(),
            req.trim_start,
            req.trim_end,
            req.noise_db,
            req.min_silence,
            req.lead_pad,
            req.tail_pad,
            req.min_keep,
            req.auto_threshold,
            req.fps,
        )
    })
    .await
    .map_err(|e| err_400(e.to_string()))?
    .map_err(job_err)?;
    Ok(Json(res))
}

pub async fn import_srt(Json(req): Json<PathReq>) -> Result<Json<Vec<SubtitleCue>>, (StatusCode, String)> {
    let path_str = req.path;
    let cues = crate::core::session::spawn_blocking_in_session(move || -> Result<Vec<SubtitleCue>, (StatusCode, String)> {
        let canon = resolve_with_exts(&path_str, &[".srt", ".vtt"], "el archivo de subtítulos")?;
        let bytes = fs::read(&canon).map_err(|e| err_400(format!("Error leyendo SRT: {e}")))?;
        let content = decode_text_utf8_or_latin1(&bytes);
        Ok(parse_srt_text(&content))
    })
    .await
    .map_err(|e| err_400(e.to_string()))??;
    Ok(Json(cues))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSrtReq {
    pub cues: Vec<SubtitleCue>,
    pub suggested_name: Option<String>,
}

pub async fn export_srt(Json(req): Json<ExportSrtReq>) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let (rel, content) = crate::core::session::spawn_blocking_in_session(move || -> Result<(String, String), (StatusCode, String)> {
        let content = format_srt(&req.cues);
        let stem = sanitize_filename_stem(req.suggested_name.as_deref().unwrap_or("Dory_Subtitulos"), "Dory_Subtitulos");
        let out = unique_output_path(&crate::core::exec::exports_dir(), &stem, "srt");
        fs::write(&out, &content).map_err(|e| err_400(format!("Error guardando SRT: {e}")))?;
        let rel = to_relative_key(&out);
        Ok((rel, content))
    })
    .await
    .map_err(|e| err_400(e.to_string()))??;
    Ok(Json(serde_json::json!({
        "ok": true,
        "message": format!("SRT guardado: {rel}"),
        "path": rel,
        "content": content
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportVideoReq {
    pub project: StudioProject,
}

pub async fn export_video(Json(req): Json<ExportVideoReq>) -> Result<Json<StudioExportResult>, JobHttpError> {
    let project = remap_project_paths(req.project)?;
    let res = crate::studio::studio_export::export_studio_project(project)
        .await
        .map_err(job_err)?;
    Ok(Json(relativize_export_result(res)))
}

pub async fn export_gif(Json(req): Json<ExportVideoReq>) -> Result<Json<StudioExportResult>, JobHttpError> {
    let project = remap_project_paths(req.project)?;
    let res = crate::studio::studio_export::export_studio_gif(project)
        .await
        .map_err(job_err)?;
    Ok(Json(relativize_export_result(res)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportAudioReq {
    pub project: StudioProject,
    pub format: String,
}

pub async fn export_audio(Json(req): Json<ExportAudioReq>) -> Result<Json<StudioExportResult>, JobHttpError> {
    let project = remap_project_paths(req.project)?;
    let res = crate::studio::studio_export::export_studio_audio(project, req.format)
        .await
        .map_err(job_err)?;
    Ok(Json(relativize_export_result(res)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportThumbReq {
    pub project: StudioProject,
    pub time_sec: f64,
}

pub async fn export_thumbnail(Json(req): Json<ExportThumbReq>) -> Result<Json<StudioExportResult>, JobHttpError> {
    let project = remap_project_paths(req.project)?;
    let res = crate::studio::studio_export::export_studio_thumbnail(project, req.time_sec)
        .await
        .map_err(job_err)?;
    Ok(Json(relativize_export_result(res)))
}

// ── Projects & Autosave ──────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RecentProject {
    pub path: String,
    pub name: String,
    pub updated_at: u64,
}

pub async fn read_autosave() -> Json<Option<String>> {
    let txt = crate::core::session::spawn_blocking_in_session(|| {
        let p = autosave_path();
        if p.is_file() {
            fs::read_to_string(&p).ok()
        } else {
            None
        }
    })
    .await
    .unwrap_or(None);
    Json(txt)
}

#[derive(Deserialize)]
pub struct JsonBody {
    pub json: String,
}

pub async fn write_autosave(Json(req): Json<JsonBody>) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let max_len = crate::core::session::max_project_bytes() as usize;
    if req.json.len() > max_len {
        return Err((StatusCode::PAYLOAD_TOO_LARGE, "El proyecto supera el tamaño máximo permitido (10 MB).".to_string()));
    }
    if serde_json::from_str::<serde_json::Value>(&req.json).is_err() {
        return Err(err_400("JSON de proyecto inválido."));
    }
    let json = req.json;
    crate::core::session::spawn_blocking_in_session(move || {
        write_file_atomic(&autosave_path(), json.as_bytes())
    })
    .await
    .map_err(|e| err_400(e.to_string()))?
    .map_err(err_400)?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn clear_autosave() -> Json<serde_json::Value> {
    let _ = crate::core::session::spawn_blocking_in_session(|| {
        let _ = fs::remove_file(autosave_path());
    })
    .await;
    Json(serde_json::json!({ "ok": true }))
}

fn load_recents_list() -> Vec<RecentProject> {
    let p = recents_path();
    let Ok(txt) = fs::read_to_string(&p) else {
        return Vec::new();
    };
    serde_json::from_str(&txt).unwrap_or_default()
}

fn save_recents_list(list: &[RecentProject]) {
    if let Ok(txt) = serde_json::to_string_pretty(list) {
        let _ = write_file_atomic(&recents_path(), txt.as_bytes());
    }
}

fn upsert_recent_locked(rel: String, name: String, updated_at: u64) -> Vec<RecentProject> {
    let _guard = recents_lock().lock().unwrap_or_else(|e| e.into_inner());
    let mut list = load_recents_list();
    list.retain(|r| r.path != rel);
    list.insert(0, RecentProject { path: rel, name, updated_at });
    list.truncate(12);
    save_recents_list(&list);
    list
}

pub async fn list_recents() -> Json<Vec<RecentProject>> {
    let list = crate::core::session::spawn_blocking_in_session(|| {
        let _guard = recents_lock().lock().unwrap_or_else(|e| e.into_inner());
        load_recents_list()
            .into_iter()
            .filter(|r| {
                resolve_in_subdir_with_exts(&r.path, &projects_dir(), &[".dory.json", ".json"], "el proyecto")
                    .map(|c| c.is_file())
                    .unwrap_or(false)
            })
            .collect::<Vec<_>>()
    })
    .await
    .unwrap_or_default();
    Json(list)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveProjectReq {
    pub json: String,
    pub current_path: Option<String>,
    pub suggested_name: Option<String>,
}

fn is_internal_project_file(path: &Path) -> bool {
    let fname = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    fname.eq_ignore_ascii_case("_autosave.dory.json") || fname.eq_ignore_ascii_case("_recents.json")
}

pub async fn save_project(Json(req): Json<SaveProjectReq>) -> Result<Json<String>, (StatusCode, String)> {
    let max_len = crate::core::session::max_project_bytes() as usize;
    if req.json.len() > max_len {
        return Err((StatusCode::PAYLOAD_TOO_LARGE, "El proyecto supera el tamaño máximo permitido (10 MB).".to_string()));
    }
    if serde_json::from_str::<serde_json::Value>(&req.json).is_err() {
        return Err(err_400("JSON de proyecto inválido."));
    }
    let proj_dir = projects_dir();
    let dest = if let Some(cp) = req.current_path.as_deref().filter(|s| !s.trim().is_empty()) {
        let canon = resolve_in_subdir_with_exts(cp, &proj_dir, &[".dory.json"], "el proyecto")?;
        if is_internal_project_file(&canon) {
            return Err((
                StatusCode::FORBIDDEN,
                "No se puede sobrescribir un archivo interno de sesión.".to_string(),
            ));
        }
        canon
    } else {
        let stem = sanitize_filename_stem(
            req.suggested_name.as_deref().unwrap_or("Proyecto_Dory"),
            "Proyecto_Dory",
        );
        unique_output_path(&proj_dir, &stem, "dory.json")
    };
    let json = req.json;
    let rel = crate::core::session::spawn_blocking_in_session(move || -> Result<String, String> {
        write_file_atomic(&dest, json.as_bytes())?;
        let rel = to_relative_key(&dest);
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let raw_name = dest
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("Proyecto.dory.json");
        let name = raw_name
            .strip_suffix(".dory.json")
            .unwrap_or(raw_name)
            .to_string();
        upsert_recent_locked(rel.clone(), name, now);
        Ok(rel)
    })
    .await
    .map_err(|e| err_400(e.to_string()))?
    .map_err(err_400)?;
    Ok(Json(rel))
}

pub async fn open_project(Json(req): Json<PathReq>) -> Result<Json<String>, (StatusCode, String)> {
    let path_str = req.path;
    let txt = crate::core::session::spawn_blocking_in_session(move || -> Result<String, (StatusCode, String)> {
        let canon = resolve_in_subdir_with_exts(&path_str, &projects_dir(), &[".dory.json", ".json"], "el proyecto")?;
        if canon
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.eq_ignore_ascii_case("_recents.json"))
        {
            return Err((
                StatusCode::FORBIDDEN,
                "No se puede abrir un archivo interno de sesión.".to_string(),
            ));
        }
        fs::read_to_string(&canon).map_err(|e| err_400(format!("Error abriendo proyecto: {e}")))
    })
    .await
    .map_err(|e| err_400(e.to_string()))??;
    Ok(Json(txt))
}

#[derive(Deserialize)]
pub struct RecordRecentReq {
    pub path: String,
    pub name: String,
}

pub async fn record_recent(Json(req): Json<RecordRecentReq>) -> Json<Vec<RecentProject>> {
    let list = crate::core::session::spawn_blocking_in_session(move || {
        let Ok(canon) = resolve_in_subdir_with_exts(&req.path, &projects_dir(), &[".dory.json", ".json"], "el proyecto") else {
            let _guard = recents_lock().lock().unwrap_or_else(|e| e.into_inner());
            return load_recents_list();
        };
        if is_internal_project_file(&canon) {
            let _guard = recents_lock().lock().unwrap_or_else(|e| e.into_inner());
            return load_recents_list();
        }
        let rel = to_relative_key(&canon);
        let safe_name = sanitize_filename_stem(&req.name, "Proyecto");
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        upsert_recent_locked(rel, safe_name, now)
    })
    .await
    .unwrap_or_default();
    Json(list)
}

pub async fn delete_project(Json(req): Json<PathReq>) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let path_str = req.path;
    crate::core::session::spawn_blocking_in_session(move || -> Result<(), (StatusCode, String)> {
        let canon = resolve_in_subdir_with_exts(&path_str, &projects_dir(), &[".dory.json", ".json"], "el proyecto")?;
        if is_internal_project_file(&canon) {
            return Err((StatusCode::FORBIDDEN, "No se puede borrar un archivo interno de sesión.".to_string()));
        }
        let rel = to_relative_key(&canon);
        fs::remove_file(&canon).map_err(|e| err_400(format!("Error eliminando proyecto: {e}")))?;
        let _guard = recents_lock().lock().unwrap_or_else(|e| e.into_inner());
        let mut list = load_recents_list();
        list.retain(|r| r.path != rel);
        save_recents_list(&list);
        Ok(())
    })
    .await
    .map_err(|e| err_400(e.to_string()))??;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct RenameProjectReq {
    pub path: String,
    pub name: String,
}

pub async fn rename_project(Json(req): Json<RenameProjectReq>) -> Result<Json<RecentProject>, (StatusCode, String)> {
    let trimmed = req.name.trim().to_string();
    if trimmed.is_empty() {
        return Err(err_400("El nombre del proyecto no puede estar vacío."));
    }
    let display_name: String = trimmed.chars().take(120).collect();
    let path_str = req.path;
    let updated = crate::core::session::spawn_blocking_in_session(move || -> Result<RecentProject, (StatusCode, String)> {
        let canon = resolve_in_subdir_with_exts(&path_str, &projects_dir(), &[".dory.json", ".json"], "el proyecto")?;
        if is_internal_project_file(&canon) {
            return Err((StatusCode::FORBIDDEN, "No se puede renombrar un archivo interno de sesión.".to_string()));
        }
        let raw = fs::read_to_string(&canon)
            .map_err(|e| err_400(format!("Error leyendo proyecto: {e}")))?;
        let mut val: serde_json::Value = serde_json::from_str(&raw)
            .map_err(|_| err_400("El archivo de proyecto no contiene JSON válido."))?;
        if let Some(obj) = val.as_object_mut() {
            obj.insert("name".to_string(), serde_json::Value::String(display_name.clone()));
        } else {
            return Err(err_400("Formato de proyecto inválido."));
        }
        let out_json = serde_json::to_string(&val)
            .map_err(|e| err_400(format!("Error serializando proyecto: {e}")))?;
        write_file_atomic(&canon, out_json.as_bytes()).map_err(err_400)?;
        let rel = to_relative_key(&canon);
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _guard = recents_lock().lock().unwrap_or_else(|e| e.into_inner());
        let mut list = load_recents_list();
        list.retain(|r| r.path != rel);
        let entry = RecentProject { path: rel, name: display_name, updated_at: now };
        list.insert(0, entry.clone());
        list.truncate(12);
        save_recents_list(&list);
        Ok(entry)
    })
    .await
    .map_err(|e| err_400(e.to_string()))??;
    Ok(Json(updated))
}

pub async fn duplicate_project(Json(req): Json<PathReq>) -> Result<Json<RecentProject>, (StatusCode, String)> {
    let path_str = req.path;
    let created = crate::core::session::spawn_blocking_in_session(move || -> Result<RecentProject, (StatusCode, String)> {
        let proj_dir = projects_dir();
        let canon = resolve_in_subdir_with_exts(&path_str, &proj_dir, &[".dory.json", ".json"], "el proyecto")?;
        if is_internal_project_file(&canon) {
            return Err((StatusCode::FORBIDDEN, "No se puede duplicar un archivo interno de sesión.".to_string()));
        }
        let raw = fs::read_to_string(&canon)
            .map_err(|e| err_400(format!("Error leyendo proyecto: {e}")))?;
        let mut val: serde_json::Value = serde_json::from_str(&raw)
            .map_err(|_| err_400("El archivo de proyecto no contiene JSON válido."))?;
        let base_name = val
            .as_object()
            .and_then(|o| o.get("name"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| {
                let fname = canon.file_name().and_then(|n| n.to_str()).unwrap_or("Proyecto");
                fname
                    .strip_suffix(".dory.json")
                    .or_else(|| fname.strip_suffix(".json"))
                    .unwrap_or(fname)
                    .to_string()
            });
        let copy_name = format!("{} (copia)", base_name.chars().take(110).collect::<String>());
        if let Some(obj) = val.as_object_mut() {
            obj.insert("name".to_string(), serde_json::Value::String(copy_name.clone()));
        } else {
            return Err(err_400("Formato de proyecto inválido."));
        }
        let out_json = serde_json::to_string(&val)
            .map_err(|e| err_400(format!("Error serializando copia: {e}")))?;
        let stem = sanitize_filename_stem(&copy_name, "Proyecto_copia");
        let dest = unique_output_path(&proj_dir, &stem, "dory.json");
        write_file_atomic(&dest, out_json.as_bytes()).map_err(err_400)?;
        let rel = to_relative_key(&dest);
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let entry = RecentProject { path: rel.clone(), name: copy_name.clone(), updated_at: now };
        upsert_recent_locked(rel, copy_name, now);
        Ok(entry)
    })
    .await
    .map_err(|e| err_400(e.to_string()))??;
    Ok(Json(created))
}

// ── AI Engines (Whisper, OpenCV Auto-Reframe, ONNX U2Net Bg Remove) ─────────

pub async fn ai_status() -> Json<serde_json::Value> {
    let status = crate::core::session::spawn_blocking_in_session(|| {
        use crate::core::python_runtime::{
            available_ram_mb, find_onnx_model, find_vocal_model, probe_ai_runtime,
            recommended_whisper_model,
        };
        let probe = probe_ai_runtime();
        let py = probe.python_bin;
        let has_whisper = probe.has_whisper;
        let has_opencv = probe.has_opencv_haar;
        let has_onnx = probe.has_onnxruntime;
        let bg_model = find_onnx_model().is_some();
        let vocal_model = find_vocal_model().is_some();
        let free_ram_mb = available_ram_mb();
        let (rec_model, note) = recommended_whisper_model();
        serde_json::json!({
            "venvReady": py.is_some(),
            "venvPath": py.map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
            "hasWhisper": has_whisper,
            "hasVocalModel": vocal_model && has_onnx,
            "hasOpencv": has_opencv,
            "hasOnnxruntime": has_onnx,
            "hasBgModel": bg_model && has_onnx,
            "freeRamMb": free_ram_mb,
            "recommendedModel": rec_model,
            "note": note,
            "usingIsolatedVenv": true,
        })
    })
    .await
    .unwrap_or_else(|_| serde_json::json!({ "hasWhisper": false, "hasOpencv": false, "hasBgModel": false }));
    Json(status)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoSubsReq {
    pub clips: Vec<crate::studio::studio_whisper::WhisperClipInput>,
    #[serde(default = "default_es")]
    pub language: String,
    pub max_words: Option<u32>,
}

fn default_es() -> String { "es".to_string() }

pub async fn auto_subtitles_batch(
    Json(req): Json<AutoSubsReq>,
) -> Result<Json<Vec<crate::studio::studio_whisper::WhisperClipResult>>, JobHttpError> {
    let mut clips = Vec::with_capacity(req.clips.len());
    for mut c in req.clips {
        let canon = resolve_sandboxed_path(&c.path).map_err(err_400)?;
        c.path = canon.to_string_lossy().to_string();
        clips.push(c);
    }
    let res = crate::studio::studio_whisper::generate_auto_subtitles_batch(
        clips,
        req.language,
        req.max_words,
    )
    .await
    .map_err(job_err)?;
    Ok(Json(res))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReframeReq {
    pub path: String,
    pub source_start: f64,
    pub source_duration: f64,
    #[serde(default = "default_one_f64")]
    pub speed: f64,
    pub crop_x: Option<f64>,
    pub crop_y: Option<f64>,
    pub crop_w: Option<f64>,
    pub crop_h: Option<f64>,
    pub rotation: Option<i32>,
    pub flip_h: Option<bool>,
}

fn default_one_f64() -> f64 { 1.0 }

pub async fn reframe_faces(
    Json(req): Json<ReframeReq>,
) -> Result<Json<Vec<crate::studio::studio_reframe::ReframePoint>>, JobHttpError> {
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let res = crate::studio::studio_reframe::auto_reframe_faces(
        canon.to_string_lossy().to_string(),
        req.source_start,
        req.source_duration,
        req.speed,
        req.crop_x,
        req.crop_y,
        req.crop_w,
        req.crop_h,
        req.rotation,
        req.flip_h,
    )
    .await
    .map_err(job_err)?;
    Ok(Json(res))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BgRemoveReq {
    pub path: String,
    pub is_image: bool,
    #[serde(default)]
    pub source_start: f64,
    #[serde(default)]
    pub source_duration: f64,
}

pub async fn bg_remove(
    Json(req): Json<BgRemoveReq>,
) -> Result<Json<crate::studio::studio_bgremove::BgRemoveResult>, JobHttpError> {
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let mut res = crate::studio::studio_bgremove::remove_clip_background(
        canon.to_string_lossy().to_string(),
        req.is_image,
        req.source_start,
        req.source_duration,
    )
    .await
    .map_err(job_err)?;
    res.mask_path = to_relative_key(Path::new(&res.mask_path));
    Ok(Json(res))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BgCleanupReq {
    pub keep_paths: Vec<String>,
}

pub async fn bg_cleanup(
    Json(req): Json<BgCleanupReq>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let removed = crate::core::session::spawn_blocking_in_session(move || {
        crate::studio::studio_bgremove::cleanup_orphan_bg_masks(&req.keep_paths)
    })
    .await
    .map_err(|e| err_400(e.to_string()))?;
    Ok(Json(serde_json::json!({ "removed": removed })))
}

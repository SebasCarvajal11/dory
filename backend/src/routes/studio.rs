use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::core::exec::{
    autosave_path, projects_dir, recents_path, resolve_sandboxed_path, to_relative_key,
};
use crate::core::job_control::{sanitize_filename_stem, unique_output_path};
use crate::core::models::SubtitleCue;
use crate::core::studio_models::{ExportEncoderInfo, StudioExportResult, StudioProject};
use crate::studio::editor_extras::{detect_silence_smart_sync, format_srt, parse_srt_text};

fn err_400(msg: impl Into<String>) -> (StatusCode, String) {
    (StatusCode::BAD_REQUEST, msg.into())
}

fn remap_project_paths(mut project: StudioProject) -> StudioProject {
    for clip in &mut project.clips {
        if !clip.src.trim().is_empty() {
            if let Ok(canon) = resolve_sandboxed_path(&clip.src) {
                clip.src = canon.to_string_lossy().to_string();
            }
        }
        if let Some(mask) = clip.bg_mask_path.clone() {
            if let Ok(canon) = resolve_sandboxed_path(&mask) {
                clip.bg_mask_path = Some(canon.to_string_lossy().to_string());
            }
        }
    }
    if let Some(lut) = project.lut_path.clone() {
        if let Ok(canon) = resolve_sandboxed_path(&lut) {
            project.lut_path = Some(canon.to_string_lossy().to_string());
        }
    }
    if let Some(wm) = project.watermark.as_mut() {
        if let Ok(canon) = resolve_sandboxed_path(&wm.path) {
            wm.path = canon.to_string_lossy().to_string();
        }
    }
    if let Some(opts) = project.export_options.as_mut() {
        // Always keep exports inside the server's sandboxed exports_dir
        opts.output_dir = None;
    }
    project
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

pub async fn generate_proxy(Json(req): Json<PathReq>) -> Result<Json<String>, (StatusCode, String)> {
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let out = crate::studio::studio_media::generate_preview_proxy(canon.to_string_lossy().to_string())
        .await
        .map_err(err_400)?;
    Ok(Json(to_relative_key(Path::new(&out))))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneCutsReq {
    pub path: String,
    pub source_start: Option<f64>,
    pub source_duration: Option<f64>,
    pub threshold: Option<f64>,
}

pub async fn detect_scene_cuts(Json(req): Json<SceneCutsReq>) -> Result<Json<Vec<f64>>, (StatusCode, String)> {
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let cuts = crate::studio::studio_media::detect_scene_cuts(
        canon.to_string_lossy().to_string(),
        req.source_start,
        req.source_duration,
        req.threshold,
    )
    .await
    .map_err(err_400)?;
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

pub async fn detect_beats(Json(req): Json<BeatsReq>) -> Result<Json<Vec<f64>>, (StatusCode, String)> {
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let beats = crate::studio::studio_media::detect_beats(
        canon.to_string_lossy().to_string(),
        req.source_start,
        req.source_duration,
    )
    .await
    .map_err(err_400)?;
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
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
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

pub async fn detect_silence_smart(Json(req): Json<SilenceReq>) -> Result<Json<crate::studio::editor_extras::SmartSilenceResult>, (StatusCode, String)> {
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
    .map_err(err_400)?;
    Ok(Json(res))
}

pub async fn import_srt(Json(req): Json<PathReq>) -> Result<Json<Vec<SubtitleCue>>, (StatusCode, String)> {
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let content = fs::read_to_string(&canon).map_err(|e| err_400(format!("Error leyendo SRT: {e}")))?;
    Ok(Json(parse_srt_text(&content)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSrtReq {
    pub cues: Vec<SubtitleCue>,
    pub suggested_name: Option<String>,
}

pub async fn export_srt(Json(req): Json<ExportSrtReq>) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let content = format_srt(&req.cues);
    let stem = sanitize_filename_stem(req.suggested_name.as_deref().unwrap_or("Dory_Subtitulos"), "Dory_Subtitulos");
    let out = unique_output_path(&crate::core::exec::exports_dir(), &stem, "srt");
    fs::write(&out, &content).map_err(|e| err_400(format!("Error guardando SRT: {e}")))?;
    let rel = to_relative_key(&out);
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

pub async fn export_video(Json(req): Json<ExportVideoReq>) -> Result<Json<StudioExportResult>, (StatusCode, String)> {
    let res = crate::studio::studio_export::export_studio_project(remap_project_paths(req.project))
        .await
        .map_err(err_400)?;
    Ok(Json(relativize_export_result(res)))
}

pub async fn export_gif(Json(req): Json<ExportVideoReq>) -> Result<Json<StudioExportResult>, (StatusCode, String)> {
    let res = crate::studio::studio_export::export_studio_gif(remap_project_paths(req.project))
        .await
        .map_err(err_400)?;
    Ok(Json(relativize_export_result(res)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportAudioReq {
    pub project: StudioProject,
    pub format: String,
}

pub async fn export_audio(Json(req): Json<ExportAudioReq>) -> Result<Json<StudioExportResult>, (StatusCode, String)> {
    let res = crate::studio::studio_export::export_studio_audio(
        remap_project_paths(req.project),
        req.format,
    )
    .await
    .map_err(err_400)?;
    Ok(Json(relativize_export_result(res)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportThumbReq {
    pub project: StudioProject,
    pub time_sec: f64,
}

pub async fn export_thumbnail(Json(req): Json<ExportThumbReq>) -> Result<Json<StudioExportResult>, (StatusCode, String)> {
    let res = crate::studio::studio_export::export_studio_thumbnail(
        remap_project_paths(req.project),
        req.time_sec,
    )
    .await
    .map_err(err_400)?;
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
    let p = autosave_path();
    if p.is_file() {
        Json(fs::read_to_string(&p).ok())
    } else {
        Json(None)
    }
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
    fs::write(autosave_path(), &req.json)
        .map_err(|e| err_400(format!("Error guardando borrador: {e}")))?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn clear_autosave() -> Json<serde_json::Value> {
    let _ = fs::remove_file(autosave_path());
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
        let _ = fs::write(recents_path(), txt);
    }
}

pub async fn list_recents() -> Json<Vec<RecentProject>> {
    let list: Vec<RecentProject> = load_recents_list()
        .into_iter()
        .filter(|r| resolve_sandboxed_path(&r.path).map(|c| c.is_file()).unwrap_or(false))
        .collect();
    Json(list)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveProjectReq {
    pub json: String,
    pub current_path: Option<String>,
    pub suggested_name: Option<String>,
}

pub async fn save_project(Json(req): Json<SaveProjectReq>) -> Result<Json<String>, (StatusCode, String)> {
    let max_len = crate::core::session::max_project_bytes() as usize;
    if req.json.len() > max_len {
        return Err((StatusCode::PAYLOAD_TOO_LARGE, "El proyecto supera el tamaño máximo permitido (10 MB).".to_string()));
    }
    if serde_json::from_str::<serde_json::Value>(&req.json).is_err() {
        return Err(err_400("JSON de proyecto inválido."));
    }
    let dest = if let Some(cp) = req.current_path.as_deref().filter(|s| !s.trim().is_empty()) {
        if let Ok(canon) = resolve_sandboxed_path(cp) {
            canon
        } else {
            let stem = sanitize_filename_stem(req.suggested_name.as_deref().unwrap_or("Proyecto_Dory"), "Proyecto_Dory");
            projects_dir().join(format!("{stem}.dory.json"))
        }
    } else {
        let stem = sanitize_filename_stem(req.suggested_name.as_deref().unwrap_or("Proyecto_Dory"), "Proyecto_Dory");
        unique_output_path(&projects_dir(), &stem, "dory.json")
    };
    fs::write(&dest, &req.json).map_err(|e| err_400(format!("Error guardando proyecto: {e}")))?;
    let rel = to_relative_key(&dest);
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let name = dest
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Proyecto.dory.json")
        .trim_end_matches(".dory.json")
        .to_string();
    let mut list = load_recents_list();
    list.retain(|r| r.path != rel);
    list.insert(0, RecentProject { path: rel.clone(), name, updated_at: now });
    list.truncate(12);
    save_recents_list(&list);
    Ok(Json(rel))
}

pub async fn open_project(Json(req): Json<PathReq>) -> Result<Json<String>, (StatusCode, String)> {
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let txt = fs::read_to_string(&canon).map_err(|e| err_400(format!("Error abriendo proyecto: {e}")))?;
    Ok(Json(txt))
}

#[derive(Deserialize)]
pub struct RecordRecentReq {
    pub path: String,
    pub name: String,
}

pub async fn record_recent(Json(req): Json<RecordRecentReq>) -> Json<Vec<RecentProject>> {
    let Ok(canon) = resolve_sandboxed_path(&req.path) else {
        return Json(load_recents_list());
    };
    let rel = to_relative_key(&canon);
    let safe_name = sanitize_filename_stem(&req.name, "Proyecto");
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut list = load_recents_list();
    list.retain(|r| r.path != rel);
    list.insert(0, RecentProject { path: rel, name: safe_name, updated_at: now });
    list.truncate(12);
    save_recents_list(&list);
    Json(list)
}

// ── AI Engines (Whisper, OpenCV Auto-Reframe, ONNX U2Net Bg Remove) ─────────

pub async fn ai_status() -> Json<serde_json::Value> {
    let status = crate::core::session::spawn_blocking_in_session(|| {
        use crate::core::python_runtime::{
            available_ram_mb, find_onnx_model, find_python_bin, find_python_for_module,
            find_vocal_model, recommended_whisper_model,
        };
        let py = find_python_bin();
        let has_whisper = find_python_for_module("faster_whisper").is_some();
        let has_opencv = find_python_for_module("cv2").is_some();
        let has_onnx = find_python_for_module("onnxruntime").is_some();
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
) -> Result<Json<Vec<crate::studio::studio_whisper::WhisperClipResult>>, (StatusCode, String)> {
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
    .map_err(err_400)?;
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
) -> Result<Json<Vec<crate::studio::studio_reframe::ReframePoint>>, (StatusCode, String)> {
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
    .map_err(err_400)?;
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
) -> Result<Json<crate::studio::studio_bgremove::BgRemoveResult>, (StatusCode, String)> {
    let canon = resolve_sandboxed_path(&req.path).map_err(err_400)?;
    let mut res = crate::studio::studio_bgremove::remove_clip_background(
        canon.to_string_lossy().to_string(),
        req.is_image,
        req.source_start,
        req.source_duration,
    )
    .await
    .map_err(err_400)?;
    res.mask_path = to_relative_key(Path::new(&res.mask_path));
    Ok(Json(res))
}

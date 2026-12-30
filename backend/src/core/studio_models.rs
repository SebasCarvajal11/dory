use serde::{Deserialize, Serialize};

use crate::core::models::WordTiming;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioKeyframe {
    #[allow(dead_code)]
    #[serde(default)]
    pub id: String,
    pub time: f64,
    pub prop: String,
    pub value: f64,
    #[serde(default = "default_ease")]
    pub easing: String,
}

fn default_ease() -> String { "ease-in-out".to_string() }

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioTrack {
    pub id: String,
    #[allow(dead_code)]
    pub kind: String,
    pub muted: bool,
    #[serde(default)]
    pub solo: bool,
    #[serde(default = "default_one")]
    pub volume: f64,
    pub hidden: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioWatermark {
    pub path: String,
    #[serde(default = "default_wm_corner")]
    pub corner: String,
    #[serde(default = "default_wm_size")]
    pub size_pct: f64,
    #[serde(default = "default_wm_opacity")]
    pub opacity: f64,
    #[serde(default = "default_wm_margin")]
    pub margin_pct: f64,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

fn default_wm_corner() -> String { "tr".to_string() }
fn default_wm_size() -> f64 { 12.0 }
fn default_wm_opacity() -> f64 { 0.8 }
fn default_wm_margin() -> f64 { 3.5 }
fn default_true() -> bool { true }

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioBlurRegion {
    #[allow(dead_code)]
    #[serde(default)]
    pub id: String,
    #[allow(dead_code)]
    #[serde(default)]
    pub label: String,
    #[serde(default = "default_blur_mode")]
    pub mode: String,
    #[serde(default = "default_rect_shape")]
    pub shape: String,
    #[serde(default = "default_half")]
    pub pos_x: f64,
    #[serde(default = "default_half")]
    pub pos_y: f64,
    #[serde(default = "default_blur_dim")]
    pub width_pct: f64,
    #[serde(default = "default_blur_dim")]
    pub height_pct: f64,
    #[serde(default)]
    pub start: f64,
    #[serde(default = "default_blur_dur")]
    pub duration: f64,
    #[serde(default = "default_blur_strength")]
    pub strength: f64,
    #[serde(default)]
    pub color: Option<String>,
}

fn default_blur_mode() -> String { "blur".to_string() }
fn default_rect_shape() -> String { "rect".to_string() }
fn default_blur_dim() -> f64 { 24.0 }
fn default_blur_dur() -> f64 { 3.0 }
fn default_blur_strength() -> f64 { 6.0 }

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioClipColor {
    #[serde(default)]
    pub filter_preset: Option<String>,
    #[serde(default)]
    pub brightness: f64,
    #[serde(default = "default_one")]
    pub contrast: f64,
    #[serde(default = "default_one")]
    pub saturation: f64,
    #[serde(default)]
    pub temperature: f64,
    #[serde(default)]
    pub tint: f64,
    #[serde(default)]
    pub sharpness: f64,
    #[serde(default)]
    pub shadows: f64,
    #[serde(default)]
    pub highlights: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioChapter {
    #[allow(dead_code)]
    #[serde(default)]
    pub id: String,
    pub time: f64,
    #[serde(default)]
    pub label: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StudioExportOptions {
    #[serde(default = "default_codec")]
    pub codec: String, // "h264" | "hevc" | "av1" | "prores" | "copy"
    #[serde(default = "default_container")]
    pub container: String, // "mp4" | "mkv" | "mov"
    #[serde(default = "default_bit_depth")]
    pub bit_depth: u8, // 8 | 10
    #[serde(default = "default_audio_codec")]
    pub audio_codec: String, // "aac" | "opus" | "flac"
    #[serde(default = "default_audio_bitrate")]
    pub audio_bitrate_kbps: u32, // 128 | 192 | 256 | 320
    #[serde(default)]
    pub audio_sample_rate: Option<u32>, // None = match original (or 48000)
    #[serde(default)]
    pub video_bitrate_kbps: Option<u32>, // None = auto CRF/CQ/source-matched
    #[serde(default)]
    pub upscale_sharpen: bool,
    #[serde(default = "default_true")]
    pub include_chapters: bool,
    #[serde(default = "default_true")]
    pub match_source_color: bool,
    #[serde(default)]
    pub output_dir: Option<String>,
    #[serde(default)]
    pub file_stem: Option<String>,
    #[serde(default)]
    pub gif_fps: Option<u32>,
    #[serde(default)]
    pub gif_width: Option<u32>,
    #[serde(default)]
    pub gif_quality: Option<String>, // "standard" | "high"
    #[serde(default)]
    pub audio_export_bitrate_kbps: Option<u32>,
    #[serde(default)]
    pub two_pass_whatsapp: Option<bool>,
    #[serde(default)]
    pub max_size_mb: Option<f64>,
}

fn default_codec() -> String { "h264".to_string() }
fn default_container() -> String { "mp4".to_string() }
fn default_bit_depth() -> u8 { 8 }
fn default_audio_codec() -> String { "aac".to_string() }
fn default_audio_bitrate() -> u32 { 256 }

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StudioMediaFingerprint {
    #[serde(default)]
    pub original_name: Option<String>,
    #[serde(default)]
    pub size_bytes: Option<u64>,
    #[serde(default)]
    pub duration_sec: Option<f64>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioClip {
    #[allow(dead_code)]
    pub id: String,
    pub track_id: String,
    pub kind: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub src: String,
    #[serde(default)]
    pub text: String,
    pub timeline_start: f64,
    pub duration: f64,
    #[serde(default)]
    pub source_start: f64,
    #[serde(default)]
    pub source_duration: Option<f64>,
    #[serde(default)]
    pub source_width: Option<u32>,
    #[serde(default)]
    pub source_height: Option<u32>,
    #[serde(default)]
    pub source_fps: Option<f64>,
    #[serde(default)]
    pub source_video_bitrate_kbps: Option<u32>,
    #[serde(default)]
    pub source_audio_bitrate_kbps: Option<u32>,
    #[serde(default)]
    pub source_sample_rate: Option<u32>,
    #[allow(dead_code)]
    #[serde(default)]
    pub source_channels: Option<u32>,
    #[allow(dead_code)]
    #[serde(default)]
    pub source_video_codec: Option<String>,
    #[allow(dead_code)]
    #[serde(default)]
    pub source_audio_codec: Option<String>,
    #[serde(default)]
    pub source_pix_fmt: Option<String>,
    #[serde(default)]
    pub source_color_space: Option<String>,
    #[serde(default)]
    pub source_color_primaries: Option<String>,
    #[serde(default)]
    pub source_color_transfer: Option<String>,
    #[serde(default)]
    pub source_color_range: Option<String>,
    #[serde(default = "default_one")]
    pub speed: f64,
    #[serde(default = "default_one")]
    pub volume: f64,
    #[serde(default)]
    pub muted: bool,
    #[serde(default)]
    pub has_embedded_audio: bool,
    #[serde(default)]
    pub is_voice: bool,
    #[serde(default)]
    pub is_sfx: bool,
    #[serde(default)]
    pub audio_role: Option<String>,
    #[serde(default = "default_one")]
    pub scale: f64,
    #[serde(default = "default_half")]
    pub pos_x: f64,
    #[serde(default = "default_half")]
    pub pos_y: f64,
    #[serde(default = "default_one")]
    pub opacity: f64,
    #[serde(default)]
    pub color: String,
    #[serde(default = "default_font_size")]
    pub font_size: u32,
    #[serde(default)]
    pub font_family: Option<String>,
    #[serde(default)]
    pub font_weight: Option<u32>,
    #[serde(default)]
    #[allow(dead_code)]
    pub text_align: Option<String>,
    #[serde(default)]
    pub bg_color: Option<String>,
    #[serde(default)]
    pub bg_opacity: Option<f64>,
    #[serde(default)]
    pub emphasis_words: Vec<String>,
    #[serde(default)]
    pub words: Vec<WordTiming>,
    #[serde(default)]
    pub crop_x: f64,
    #[serde(default)]
    pub crop_y: f64,
    #[serde(default = "default_one")]
    pub crop_w: f64,
    #[serde(default = "default_one")]
    pub crop_h: f64,
    #[serde(default = "default_none")]
    pub transition_in: String,
    #[serde(default = "default_half_sec")]
    pub transition_dur: f64,
    #[serde(default)]
    pub fade_in: f64,
    #[serde(default)]
    pub fade_out: f64,
    #[serde(default)]
    pub rotation: i32,
    #[serde(default)]
    pub flip_h: bool,
    #[serde(default = "default_none")]
    pub motion: String,
    #[serde(default)]
    pub reversed: bool,
    #[serde(default = "default_none")]
    pub mask: String,
    #[serde(default)]
    pub chroma_enabled: bool,
    #[serde(default = "default_green")]
    pub chroma_color: String,
    #[serde(default = "default_sim")]
    pub chroma_similarity: f64,
    #[serde(default = "default_blend")]
    pub chroma_blend: f64,
    #[serde(default = "default_none")]
    pub voice_eq: String,
    #[serde(default = "default_none")]
    pub voice_effect: String,
    #[serde(default)]
    pub keyframes: Vec<StudioKeyframe>,
    #[serde(default)]
    pub bg_mask_path: Option<String>,
    #[serde(default)]
    pub bg_mask_source_start: Option<f64>,
    #[serde(default)]
    pub bg_mask_source_duration: Option<f64>,
    #[serde(default)]
    pub color_adjust: Option<StudioClipColor>,
    #[serde(default)]
    pub stabilize: bool,
    #[allow(dead_code)]
    #[serde(default)]
    pub fingerprint: Option<StudioMediaFingerprint>,
}

fn default_one() -> f64 { 1.0 }
fn default_half() -> f64 { 50.0 }
fn default_font_size() -> u32 { 32 }
fn default_none() -> String { "none".to_string() }
fn default_half_sec() -> f64 { 0.5 }
fn default_res() -> String { "original".to_string() }
fn default_fps() -> f64 { 30.0 }
fn default_fps_mode() -> String { "original".to_string() }
fn default_green() -> String { "#00FF00".to_string() }
fn default_sim() -> f64 { 0.22 }
fn default_blend() -> f64 { 0.08 }

impl StudioClip {
    /// Classifies SFX audio clips using explicit metadata first, with legacy `"SFX ·"` name fallback.
    pub fn is_sfx_clip(&self) -> bool {
        if self.kind != "audio" {
            return false;
        }
        self.is_sfx
            || self
                .audio_role
                .as_deref()
                .is_some_and(|r| r.eq_ignore_ascii_case("sfx"))
            || self.name.starts_with("SFX ·")
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioSubStyle {
    pub font_family: String,
    pub font_size: u32,
    pub text_color: String,
    pub highlight_color: String,
    pub outline_color: String,
    pub outline_width: u32,
    pub bg_box: bool,
    pub bold: bool,
    pub uppercase: bool,
    pub position: String,
    pub karaoke: bool,
    pub animation: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioProject {
    #[serde(default)]
    pub name: Option<String>,
    pub aspect: String,
    pub fit_mode: String,
    pub quality: String,
    pub filter_preset: String,
    pub brightness: f64,
    pub contrast: f64,
    pub saturation: f64,
    pub vignette: bool,
    #[serde(default)]
    pub temperature: f64,
    #[serde(default)]
    pub tint: f64,
    #[serde(default)]
    pub sharpness: f64,
    #[serde(default)]
    pub shadows: f64,
    #[serde(default)]
    pub highlights: f64,
    #[serde(default)]
    pub lut_path: Option<String>,
    pub enhance_voice: bool,
    pub normalize_lufs: bool,
    #[serde(default)]
    pub auto_ducking: bool,
    #[serde(default = "default_res")]
    pub resolution: String,
    #[serde(default = "default_fps")]
    pub fps: f64,
    #[serde(default = "default_fps_mode")]
    pub fps_mode: String,
    #[serde(default)]
    pub range_in: Option<f64>,
    #[serde(default)]
    pub range_out: Option<f64>,
    #[serde(default)]
    pub chapters: Vec<StudioChapter>,
    #[serde(default)]
    pub blur_regions: Vec<StudioBlurRegion>,
    #[serde(default)]
    pub watermark: Option<StudioWatermark>,
    #[serde(default)]
    pub export_options: Option<StudioExportOptions>,
    pub subtitle_style: StudioSubStyle,
    pub tracks: Vec<StudioTrack>,
    pub clips: Vec<StudioClip>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioExportResult {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
    pub duration_seconds: f64,
    pub codec_label: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportEncoderInfo {
    pub label: String,
    pub is_hardware: bool,
    pub warning: Option<String>,
    pub codecs: Vec<String>,
    pub hw_hevc: bool,
    pub hw_av1: bool,
    pub has_prores: bool,
    pub has_libx265: bool,
    pub has_svt_av1: bool,
}

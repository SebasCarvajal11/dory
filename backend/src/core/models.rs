use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemOverview {
    pub host_name: String,
    pub os_name: String,
    pub os_version: String,
    pub kernel_version: String,
    pub cpu_brand: String,
    pub cpu_cores: usize,
    pub cpu_usage: f32,
    pub memory_total: u64,
    pub memory_used: u64,
    pub swap_total: u64,
    pub swap_used: u64,
    pub uptime_seconds: u64,
    pub process_count: usize,
    pub is_admin: bool,
    pub primary_disk_total: u64,
    pub primary_disk_used: u64,
    pub net_rx_bytes: u64,
    pub net_tx_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskInfo {
    pub name: String,
    pub mount_point: String,
    pub file_system: String,
    pub disk_kind: String,
    pub total_space: u64,
    pub available_space: u64,
    pub used_space: u64,
    pub is_removable: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageSegment {
    pub id: String,
    pub label: String,
    pub color: String,
    pub size_bytes: u64,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LargeFileItem {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
    pub extension: String,
    pub modified_ts: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub hash: String,
    pub size_each: u64,
    pub wasted_bytes: u64,
    pub files: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanerCategory {
    pub id: String,
    pub name: String,
    pub description: String,
    pub group: String,
    pub safety: String,
    pub size_bytes: u64,
    pub file_count: u64,
    pub paths: Vec<String>,
    pub requires_admin: bool,
    pub default_selected: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanReport {
    pub freed_bytes: u64,
    pub removed_files: u64,
    pub skipped_files: u64,
    pub details: Vec<CleanCategoryResult>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanCategoryResult {
    pub id: String,
    pub name: String,
    pub freed_bytes: u64,
    pub removed_files: u64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledApp {
    pub id: String,
    pub name: String,
    pub publisher: String,
    pub version: String,
    pub install_date: String,
    pub size_bytes: u64,
    pub uninstall_string: String,
    pub install_location: String,
    pub app_type: String,
    pub bloat_level: String,
    pub category: String,
    pub is_removable: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LeftoverFolder {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupItem {
    pub id: String,
    pub name: String,
    pub command: String,
    pub source: String,
    pub enabled: bool,
    pub hive: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessInfo {
    pub pid: u32,
    pub name: String,
    pub cpu_usage: f32,
    pub memory_bytes: u64,
    pub exe_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkInterfaceInfo {
    pub name: String,
    pub rx_bytes: u64,
    pub tx_bytes: u64,
    pub total_rx: u64,
    pub total_tx: u64,
    pub mac_address: String,
    pub ip_addresses: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerPlan {
    pub guid: String,
    pub name: String,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowsTweaks {
    pub apps_dark_mode: bool,
    pub system_dark_mode: bool,
    pub transparency_enabled: bool,
    pub taskbar_left: bool,
    pub taskbar_search_mode: u32,
    pub taskbar_widgets: bool,
    pub taskbar_task_view: bool,
    pub taskbar_seconds: bool,
    pub show_file_extensions: bool,
    pub show_hidden_files: bool,
    pub explorer_this_pc: bool,
    pub classic_context_menu: bool,
    pub window_animations: bool,
    pub start_bing_search: bool,
    pub start_recommendations: bool,
    pub clipboard_history: bool,
    pub accent_color_hex: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionResult {
    pub ok: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WingetUpgradeItem {
    pub name: String,
    pub id: String,
    pub current_version: String,
    pub available_version: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrivacyTweaks {
    pub advertising_id: bool,
    pub sync_provider_ads: bool,
    pub settings_suggestions: bool,
    pub lock_screen_tips: bool,
    pub welcome_experience: bool,
    pub feedback_prompts: bool,
    pub tailored_experiences: bool,
    pub copilot_button: bool,
    pub copilot_disabled: bool,
    pub track_apps_launched: bool,
    pub background_apps_disabled: bool,
    pub bing_search: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestorePoint {
    pub sequence_number: u64,
    pub description: String,
    pub creation_time: String,
    pub event_type: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RamOptimizeResult {
    pub before_bytes: u64,
    pub after_bytes: u64,
    pub freed_bytes: u64,
    pub trimmed_processes: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskHealthInfo {
    pub friendly_name: String,
    pub media_type: String,
    pub bus_type: String,
    pub health_status: String,
    pub size_bytes: u64,
    pub temperature_c: Option<i64>,
    pub wear_percent: Option<i64>,
    pub power_on_hours: Option<u64>,
    pub trim_enabled: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrokenShortcut {
    pub name: String,
    pub path: String,
    pub target: String,
    pub location: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartCareReport {
    pub junk_freed_bytes: u64,
    pub junk_removed_files: u64,
    pub ram_freed_bytes: u64,
    pub ram_trimmed_processes: u32,
    pub dns_flushed: bool,
    pub broken_shortcuts_found: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacosTweaks {
    pub hide_shortcut_suffix: bool,
    pub taskbar_auto_hide: bool,
    pub hide_explorer_gallery: bool,
    pub hide_explorer_home: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StacksReport {
    pub moved_count: usize,
    pub folders_used: Vec<String>,
    pub can_undo: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioEndpoint {
    pub id: String,
    pub name: String,
    pub flow: String,
    pub is_default: bool,
    pub is_default_comm: bool,
    pub is_bluetooth: bool,
    pub is_hands_free: bool,
    pub is_airpods: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BluetoothAudioProfile {
    pub friendly_name: String,
    pub class_name: String,
    pub status: String,
    pub instance_id: String,
    pub profile_kind: String,
    pub is_disabled: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioSnapshot {
    pub outputs: Vec<AudioEndpoint>,
    pub inputs: Vec<AudioEndpoint>,
    pub bluetooth_profiles: Vec<BluetoothAudioProfile>,
    pub hands_free_blocked: bool,
    pub btag_service_status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecorderCapabilities {
    pub ffmpeg_found: bool,
    pub ffmpeg_path: String,
    pub has_h264_nvenc: bool,
    pub has_hevc_nvenc: bool,
    pub has_libx264: bool,
    pub has_libx265: bool,
    pub has_ddagrab: bool,
    pub nvidia_driver: String,
    pub microphones: Vec<String>,
    pub output_dir: String,
    pub note: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecorderConfig {
    pub audio_mode: String,
    pub mic_name: Option<String>,
    pub area_mode: String,
    pub region_x: Option<u32>,
    pub region_y: Option<u32>,
    pub region_w: Option<u32>,
    pub region_h: Option<u32>,
    pub resolution: String,
    pub fps: u32,
    pub quality: String,
    pub container: String,
    pub draw_mouse: bool,
    pub output_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecorderStatus {
    pub is_recording: bool,
    pub is_finalizing: bool,
    pub elapsed_seconds: u64,
    pub active_encoder: String,
    pub active_file: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingItem {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
    pub modified_ts: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoInfo {
    pub path: String,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub duration_seconds: f64,
    pub fps: f64,
    pub has_audio: bool,
    pub size_bytes: u64,
    pub video_bitrate_kbps: Option<u32>,
    pub audio_bitrate_kbps: Option<u32>,
    pub audio_sample_rate: Option<u32>,
    pub audio_channels: Option<u32>,
    pub video_codec: Option<String>,
    pub audio_codec: Option<String>,
    pub pix_fmt: Option<String>,
    pub color_space: Option<String>,
    pub color_primaries: Option<String>,
    pub color_transfer: Option<String>,
    pub color_range: Option<String>,
    pub rotation: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WordTiming {
    pub word: String,
    pub start: f64,
    pub end: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleCue {
    pub id: String,
    pub start: f64,
    pub end: f64,
    pub text: String,
    #[serde(default)]
    pub words: Vec<WordTiming>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditSegment {
    pub id: String,
    pub start: f64,
    pub end: f64,
}

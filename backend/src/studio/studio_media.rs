use std::collections::{HashMap, VecDeque};
use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};


use crate::studio::editor_extras::find_ffmpeg_bin;
use crate::core::job_control::{clear_active_pid, is_cancelled, set_active_pid, studio_media_subdir, unique_output_path, unique_stamp};
use crate::core::exec::silent_command;

struct LruWaveformCache {
    map: HashMap<(String, u64, u32), Vec<f32>>,
    order: VecDeque<(String, u64, u32)>,
}

impl LruWaveformCache {
    fn new() -> Self {
        Self { map: HashMap::new(), order: VecDeque::new() }
    }
    fn get(&mut self, key: &(String, u64, u32)) -> Option<Vec<f32>> {
        let val = self.map.get(key)?.clone();
        self.order.retain(|k| k != key);
        self.order.push_back(key.clone());
        Some(val)
    }
    fn insert(&mut self, key: (String, u64, u32), value: Vec<f32>) {
        if self.map.contains_key(&key) {
            self.order.retain(|k| k != &key);
        } else if self.map.len() >= 64 {
            if let Some(oldest) = self.order.pop_front() {
                self.map.remove(&oldest);
            }
        }
        self.order.push_back(key.clone());
        self.map.insert(key, value);
    }
}

static WAVEFORM_CACHE: OnceLock<Mutex<LruWaveformCache>> = OnceLock::new();
static PRUNE_ONCE: OnceLock<()> = OnceLock::new();
static MEDIA_SLOTS: OnceLock<(Mutex<usize>, Condvar)> = OnceLock::new();

const MAX_PARALLEL_MEDIA_JOBS: usize = 2;

struct MediaSlotGuard;
impl Drop for MediaSlotGuard {
    fn drop(&mut self) {
        if let Some((lock, cv)) = MEDIA_SLOTS.get() {
            if let Ok(mut active) = lock.lock() {
                *active = active.saturating_sub(1);
                cv.notify_one();
            }
        }
    }
}

fn acquire_media_slot() -> MediaSlotGuard {
    let (lock, cv) = MEDIA_SLOTS.get_or_init(|| (Mutex::new(0), Condvar::new()));
    let mut active = lock.lock().unwrap_or_else(|e| e.into_inner());
    while *active >= MAX_PARALLEL_MEDIA_JOBS {
        active = cv.wait(active).unwrap_or_else(|e| e.into_inner());
    }
    *active += 1;
    MediaSlotGuard
}

fn studio_cache_root() -> PathBuf {
    crate::core::exec::cache_dir()
}

fn prune_stale_cache(cache_root: &Path) {
    PRUNE_ONCE.get_or_init(|| {
        let dir_cutoff = Duration::from_secs(14 * 24 * 3600);
        let tmp_cutoff = Duration::from_secs(24 * 3600);
        let Ok(entries) = fs::read_dir(cache_root) else { return };
        for entry in entries.filter_map(Result::ok) {
            let p = entry.path();
            let age = fs::metadata(&p)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| SystemTime::now().duration_since(t).ok());
            let Some(age) = age else { continue };
            if p.is_dir() {
                if p.file_name().and_then(|n| n.to_str()) == Some("proxies") {
                    if let Ok(sub_entries) = fs::read_dir(&p) {
                        for sub in sub_entries.filter_map(Result::ok) {
                            let sp = sub.path();
                            let sp_age = fs::metadata(&sp)
                                .and_then(|m| m.modified())
                                .ok()
                                .and_then(|t| SystemTime::now().duration_since(t).ok());
                            if sp.is_file() && sp_age.map(|a| a > dir_cutoff).unwrap_or(false) {
                                let _ = fs::remove_file(&sp);
                            }
                        }
                    }
                } else if age > dir_cutoff {
                    let _ = fs::remove_dir_all(&p);
                }
            } else if p.is_file() {
                let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
                let is_temp = name.starts_with("voice_")
                    || name.starts_with("rev_aud_") && name.ends_with(".m4a")
                    || name.starts_with("sub_tmp_")
                    || name.starts_with("sub_")
                    || name.starts_with("wf_") && name.ends_with(".json");
                let cutoff = if name.starts_with("wf_") { dir_cutoff } else { tmp_cutoff };
                if is_temp && age > cutoff {
                    let _ = fs::remove_file(&p);
                }
            }
        }
    });
}

fn file_mtime_secs(path: &str) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn cache_dir_for(path: &str, mtime: u64, count: u32) -> PathBuf {
    let mut hasher = DefaultHasher::new();
    path.hash(&mut hasher);
    mtime.hash(&mut hasher);
    count.hash(&mut hasher);
    studio_cache_root().join(format!("{:016x}", hasher.finish()))
}

pub fn proxy_cache_path_for(path: &str) -> PathBuf {
    let mtime = file_mtime_secs(path);
    let mut hasher = DefaultHasher::new();
    "px_v2".hash(&mut hasher);
    path.hash(&mut hasher);
    mtime.hash(&mut hasher);
    studio_cache_root()
        .join("proxies")
        .join(format!("px_{:016x}.mp4", hasher.finish()))
}

pub fn lookup_existing_proxy(path: &str) -> Option<String> {
    if !Path::new(path).exists() {
        return None;
    }
    let out_path = proxy_cache_path_for(path);
    if out_path.is_file() && fs::metadata(&out_path).map(|m| m.len() > 4096).unwrap_or(false) {
        Some(out_path.to_string_lossy().to_string())
    } else {
        None
    }
}

pub async fn generate_preview_proxy(path: String) -> Result<String, String> {
    crate::core::session::spawn_blocking_in_session(move || {
        if !Path::new(&path).exists() {
            return Err("El archivo de video no existe.".to_string());
        }
        let out_path = proxy_cache_path_for(&path);
        if let Some(proxy_dir) = out_path.parent() {
            let _ = fs::create_dir_all(proxy_dir);
        }
        if out_path.exists() && fs::metadata(&out_path).map(|m| m.len() > 4096).unwrap_or(false) {
            return Ok(out_path.to_string_lossy().to_string());
        }
        let ffmpeg = find_ffmpeg_bin().ok_or("FFmpeg no está instalado.")?;
        let _guard = crate::core::exec::try_acquire_heavy_job("Creando copia ligera")?;
        let hw = crate::core::hw_caps::hw_caps(&ffmpeg);
        let enc_args: Vec<&str> = if hw.has_h264_nvenc {
            vec!["-c:v", "h264_nvenc", "-preset", "p1", "-rc", "vbr", "-cq", "30", "-b:v", "0"]
        } else if hw.has_h264_qsv {
            vec!["-c:v", "h264_qsv", "-preset", "veryfast", "-global_quality", "30"]
        } else if hw.has_h264_amf {
            vec!["-c:v", "h264_amf", "-quality", "speed", "-qp_i", "30", "-qp_p", "30"]
        } else {
            vec!["-c:v", "libx264", "-preset", "ultrafast", "-crf", "28", "-sc_threshold", "0"]
        };
        let used_hw = enc_args[1] != "libx264";
        let tmp_path = out_path.with_extension("mp4.tmp");
        let run_proxy = |v_args: &[&str]| -> Result<std::process::ExitStatus, String> {
            let mut args = vec![
                "-y", "-hide_banner", "-loglevel", "error",
                "-i", &path,
                // Cap long side to 854 px (480p 16:9 / 480x854 9:16), cap FPS to 30 without upsampling lower FPS
                "-vf", "scale='min(iw,854)':'min(ih,854)':force_original_aspect_ratio=decrease:force_divisible_by=2,fps='min(30,source_fps)'",
            ];
            args.extend_from_slice(v_args);
            args.extend([
                "-bf", "0",
                "-g", "15",
                "-maxrate", "1500k",
                "-bufsize", "3000k",
                "-pix_fmt", "yuv420p",
                "-c:a", "aac",
                "-b:a", "96k",
                "-movflags", "+faststart",
                "-f", "mp4",
            ]);
            let mut child = crate::core::exec::low_priority_command(&ffmpeg)
                .args(&args)
                .arg(&tmp_path)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| format!("Error creando copia ligera: {e}"))?;
            if !set_active_pid(child.id()) {
                let _ = child.wait();
                return Err(std::io::Error::new(std::io::ErrorKind::Interrupted, "Cancelado").to_string());
            }
            let st = child.wait().map_err(|e| format!("Error creando copia ligera: {e}"))?;
            clear_active_pid();
            Ok(st)
        };
        let mut status = run_proxy(&enc_args)?;
        if used_hw && !is_cancelled() && (!status.success() || !tmp_path.exists()) {
            let _ = fs::remove_file(&tmp_path);
            status = run_proxy(&["-c:v", "libx264", "-preset", "ultrafast", "-crf", "28", "-sc_threshold", "0"])?;
        }
        if is_cancelled() {
            let _ = fs::remove_file(&tmp_path);
            return Err("Creación de copia ligera cancelada.".to_string());
        }
        if !status.success() || !tmp_path.exists() {
            let _ = fs::remove_file(&tmp_path);
            return Err("No se pudo crear la copia ligera del video.".to_string());
        }
        let _ = fs::remove_file(&out_path);
        fs::rename(&tmp_path, &out_path).map_err(|e| format!("Error guardando copia ligera: {e}"))?;
        Ok(out_path.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn detect_scene_cuts(
    path: String,
    source_start: Option<f64>,
    source_duration: Option<f64>,
    threshold: Option<f64>,
) -> Result<Vec<f64>, String> {
    crate::core::session::spawn_blocking_in_session(move || {
        if !Path::new(&path).exists() {
            return Err("El archivo de video no existe.".to_string());
        }
        let ffmpeg = find_ffmpeg_bin().ok_or("FFmpeg no está instalado.")?;
        let th = threshold.unwrap_or(0.32).clamp(0.15, 0.85);
        let mut args = vec!["-hide_banner".to_string(), "-loglevel".to_string(), "info".to_string()];
        let offset = source_start.unwrap_or(0.0).max(0.0);
        if offset > 0.01 {
            args.extend(["-ss".into(), format!("{offset:.3}")]);
        }
        if let Some(dur) = source_duration.filter(|v| *v > 0.5) {
            args.extend(["-t".into(), format!("{dur:.3}")]);
        }
        let filter = format!("scale=320:-2,select='gt(scene,{th:.2})',showinfo");
        args.extend([
            "-i".into(), path,
            "-an".into(),
            "-vf".into(), filter,
            "-f".into(), "null".into(),
            "-".into(),
        ]);
        let _guard = crate::core::exec::try_acquire_heavy_job("Analizando escenas")?;
        let child = crate::core::exec::low_priority_command(&ffmpeg)
            .args(&args)
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Error analizando escenas: {e}"))?;
        if !set_active_pid(child.id()) {
            let _ = child.wait_with_output();
            return Err("Análisis de escenas cancelado.".to_string());
        }
        let output = child.wait_with_output().map_err(|e| format!("Error analizando escenas: {e}"))?;
        clear_active_pid();
        if is_cancelled() {
            return Err("Análisis de escenas cancelado.".to_string());
        }
        let stderr = String::from_utf8_lossy(&output.stderr);
        let mut cuts: Vec<f64> = Vec::new();
        for line in stderr.lines() {
            if let Some(pos) = line.find("pts_time:") {
                let tail = &line[pos + 9..];
                let num_str = tail.split_whitespace().next().unwrap_or("");
                if let Ok(t) = num_str.parse::<f64>() {
                    if t >= 0.8 && cuts.last().map(|&prev| t - prev >= 0.8).unwrap_or(true) {
                        cuts.push((t * 100.0).round() / 100.0);
                    }
                }
            }
        }
        Ok(cuts)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn extract_reversed_audio(
    path: String,
    source_start: f64,
    source_duration: f64,
) -> Result<String, String> {
    crate::core::session::spawn_blocking_in_session(move || {
        if !Path::new(&path).exists() {
            return Err("El archivo de audio no existe.".to_string());
        }
        if source_duration > 45.0 {
            return Err("El audio en reversa supera los 45 s máximos permitidos. Divide el clip en tramos más cortos.".to_string());
        }
        let safe_dur = source_duration.max(0.1);
        let mtime = file_mtime_secs(&path);
        let mut hasher = DefaultHasher::new();
        path.hash(&mut hasher);
        mtime.hash(&mut hasher);
        ((source_start * 100.0).round() as i64).hash(&mut hasher);
        ((safe_dur * 100.0).round() as i64).hash(&mut hasher);
        let out_path = studio_cache_root().join(format!("rev_aud_{:016x}.m4a", hasher.finish()));
        if out_path.exists() && fs::metadata(&out_path).map(|m| m.len() > 256).unwrap_or(false) {
            return Ok(out_path.to_string_lossy().to_string());
        }
        let ffmpeg = find_ffmpeg_bin().ok_or("FFmpeg no está instalado.")?;
        let tmp_path = studio_cache_root().join(format!("rev_aud_{:016x}.tmp.m4a", hasher.finish()));
        let tmp_str = tmp_path.to_string_lossy().to_string();
        let out_str = out_path.to_string_lossy().to_string();
        let mut args = vec!["-y".to_string(), "-hide_banner".to_string(), "-loglevel".to_string(), "error".to_string()];
        if source_start > 0.01 {
            args.extend(["-ss".into(), format!("{source_start:.3}")]);
        }
        args.extend([
            "-t".into(), format!("{safe_dur:.3}"),
            "-i".into(), path,
            "-vn".into(),
            "-af".into(), "areverse".into(),
            "-c:a".into(), "aac".into(),
            "-b:a".into(), "128k".into(),
            "-f".into(), "mp4".into(),
            tmp_str,
        ]);
        let status = crate::core::exec::low_priority_command(&ffmpeg)
            .args(&args)
            .status()
            .map_err(|e| {
                let _ = fs::remove_file(&tmp_path);
                format!("Error generando audio inverso: {e}")
            })?;
        if !status.success() || !tmp_path.exists() {
            let _ = fs::remove_file(&tmp_path);
            return Err("No se pudo invertir el audio del clip.".to_string());
        }
        let _ = fs::remove_file(&out_path);
        fs::rename(&tmp_path, &out_path).map_err(|e| {
            let _ = fs::remove_file(&tmp_path);
            format!("Error guardando audio inverso: {e}")
        })?;
        Ok(out_str)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn extract_waveform(path: String, samples: Option<u32>) -> Result<Vec<f32>, String> {
    crate::core::session::spawn_blocking_in_session(move || extract_waveform_sync(&path, samples))
        .await
        .map_err(|e| e.to_string())?
}

fn extract_waveform_sync(path: &str, samples: Option<u32>) -> Result<Vec<f32>, String> {
    if !Path::new(path).exists() {
        return Ok(Vec::new());
    }
    let bins = samples.unwrap_or(240).clamp(32, 1024);
    let mtime = file_mtime_secs(path);
    let key = (path.to_string(), mtime, bins);

    let cache = WAVEFORM_CACHE.get_or_init(|| Mutex::new(LruWaveformCache::new()));
    if let Ok(mut guard) = cache.lock() {
        if let Some(hit) = guard.get(&key) {
            return Ok(hit);
        }
    }

    // Persistent disk cache (~1.4 KB JSON) avoids re-decoding audio when reopening projects
    let wf_disk_path = {
        let mut hasher = DefaultHasher::new();
        path.hash(&mut hasher);
        mtime.hash(&mut hasher);
        bins.hash(&mut hasher);
        studio_cache_root().join(format!("wf_{:016x}.json", hasher.finish()))
    };
    if let Ok(raw) = fs::read_to_string(&wf_disk_path) {
        if let Ok(peaks) = serde_json::from_str::<Vec<f32>>(&raw) {
            if peaks.len() == bins as usize {
                if let Ok(mut guard) = cache.lock() {
                    guard.insert(key, peaks.clone());
                }
                return Ok(peaks);
            }
        }
    }

    let _slot = acquire_media_slot();
    let ffmpeg = find_ffmpeg_bin().ok_or("FFmpeg no está instalado.")?;
    let mut child = crate::core::exec::low_priority_command(&ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-i", path, "-vn", "-ac", "1", "-ar", "4000", "-f", "s16le", "pipe:1"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("No se pudo leer onda de audio: {e}"))?;

    // Stream PCM in fixed 8 KB chunks with 50 ms peak windows for crisp transient resolution
    let mut raw_peaks: Vec<f32> = Vec::with_capacity(4096);
    let mut buf = [0u8; 8192];
    let mut global_max = 0.0_f32;
    let window_samples = 200usize;
    let mut cur_max = 0.0_f32;
    let mut cur_count = 0usize;
    let mut carry: Option<u8> = None;

    if let Some(mut stdout) = child.stdout.take() {
        while let Ok(n) = stdout.read(&mut buf) {
            if n == 0 { break; }
            let mut i = 0usize;
            if let Some(prev) = carry.take() {
                let val = (i16::from_le_bytes([prev, buf[0]]) as f32).abs() / 32768.0;
                if val > cur_max { cur_max = val; }
                cur_count += 1;
                i = 1;
            }
            while i + 1 < n {
                let val = (i16::from_le_bytes([buf[i], buf[i + 1]]) as f32).abs() / 32768.0;
                if val > cur_max { cur_max = val; }
                cur_count += 1;
                if cur_count >= window_samples {
                    if cur_max > global_max { global_max = cur_max; }
                    raw_peaks.push(cur_max);
                    cur_max = 0.0;
                    cur_count = 0;
                }
                i += 2;
            }
            if i < n { carry = Some(buf[i]); }
        }
    }
    if cur_count > 0 {
        if cur_max > global_max { global_max = cur_max; }
        raw_peaks.push(cur_max);
    }
    let status = child.wait().map_err(|e| format!("Error finalizando waveform: {e}"))?;
    if raw_peaks.is_empty() {
        // Silent or video-only files have no audio stream; return empty waveform gracefully
        return Ok(Vec::new());
    }
    if !status.success() {
        return Err("FFmpeg no pudo extraer la forma de onda.".to_string());
    }

    let mut peaks = Vec::with_capacity(bins as usize);
    for b in 0..bins as usize {
        let lo = (b * raw_peaks.len()) / bins as usize;
        let hi = (((b + 1) * raw_peaks.len()) / bins as usize).max(lo + 1).min(raw_peaks.len());
        let max_amp = raw_peaks[lo..hi].iter().copied().fold(0.0_f32, f32::max);
        let norm = if global_max > 0.001 { max_amp / global_max } else { 0.0 };
        peaks.push((norm * 100.0).round() / 100.0);
    }

    if let Ok(json) = serde_json::to_string(&peaks) {
        let tmp = wf_disk_path.with_extension("json.tmp");
        if fs::write(&tmp, json).is_ok() && fs::rename(&tmp, &wf_disk_path).is_err() {
            let _ = fs::remove_file(&tmp);
        }
    }
    if let Ok(mut guard) = cache.lock() {
        guard.insert(key, peaks.clone());
    }
    Ok(peaks)
}

pub async fn extract_filmstrip(
    path: String,
    duration: f64,
    count: Option<u32>,
) -> Result<Vec<String>, String> {
    crate::core::session::spawn_blocking_in_session(move || extract_filmstrip_sync(&path, duration, count))
        .await
        .map_err(|e| e.to_string())?
}

fn collect_sorted_frames(dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(dir) else { return Vec::new() };
    let mut files: Vec<String> = entries
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.extension().and_then(|x| x.to_str()) == Some("jpg"))
        .map(|p| p.to_string_lossy().to_string())
        .collect();
    files.sort();
    files
}

fn extract_filmstrip_sync(path: &str, duration: f64, count: Option<u32>) -> Result<Vec<String>, String> {
    if !Path::new(path).exists() || duration < 0.2 {
        return Ok(Vec::new());
    }
    let n = count.unwrap_or(16).clamp(3, 36);
    let mtime = file_mtime_secs(path);
    let dir = cache_dir_for(path, mtime, n);
    if let Some(root) = dir.parent() {
        prune_stale_cache(root);
    }

    let fps = (n as f64 / duration.max(0.5)).clamp(0.02, 4.0);
    let expected = ((duration * fps).floor() as usize).clamp(1, n as usize);
    let done_marker = dir.join(".done");
    let cached = collect_sorted_frames(&dir);
    let all_non_empty = cached.iter().all(|f| fs::metadata(f).map(|m| m.len() > 200).unwrap_or(false));
    if !cached.is_empty() && all_non_empty && (cached.len() >= expected || done_marker.exists()) {
        return Ok(cached);
    }

    let _slot = acquire_media_slot();
    fs::create_dir_all(&dir).map_err(|e| format!("No se pudo crear caché de miniaturas: {e}"))?;
    let ffmpeg = find_ffmpeg_bin().ok_or("FFmpeg no está instalado.")?;
    let pattern = dir.join("f_%02d.jpg").to_string_lossy().to_string();

    // Fast path: keyframe-only decode avoids decoding every frame on long/high-fps recordings
    let fast_status = crate::core::exec::low_priority_command(&ffmpeg)
        .args([
            "-y", "-hide_banner", "-loglevel", "error",
            "-skip_frame", "nokey",
            "-i", path,
            "-vf", &format!("fps={fps:.4},scale=128:-2"),
            "-frames:v", &n.to_string(),
            "-q:v", "6",
            &pattern,
        ])
        .status()
        .map_err(|e| format!("Error extrayendo miniaturas: {e}"))?;

    let fast_frames = if fast_status.success() { collect_sorted_frames(&dir) } else { Vec::new() };
    if fast_frames.len() >= expected || (fast_frames.len() >= 1 && duration < 3.0) {
        let _ = fs::write(&done_marker, "fast");
        return Ok(fast_frames);
    }

    // Fallback: full decode for clips with very sparse/single keyframes (long GOP)
    for f in &fast_frames {
        let _ = fs::remove_file(f);
    }
    let status = crate::core::exec::low_priority_command(&ffmpeg)
        .args([
            "-y", "-hide_banner", "-loglevel", "error",
            "-i", path,
            "-vf", &format!("fps={fps:.4},scale=128:-2"),
            "-frames:v", &n.to_string(),
            "-q:v", "6",
            &pattern,
        ])
        .status()
        .map_err(|e| format!("Error extrayendo miniaturas: {e}"))?;

    if !status.success() {
        for f in collect_sorted_frames(&dir) {
            let _ = fs::remove_file(f);
        }
        return Ok(Vec::new());
    }
    let full_frames = collect_sorted_frames(&dir);
    if !full_frames.is_empty() {
        let _ = fs::write(&done_marker, "full");
    }
    Ok(full_frames)
}

pub async fn extract_freeze_frame(path: String, time_sec: f64) -> Result<String, String> {
    crate::core::session::spawn_blocking_in_session(move || {
        if !Path::new(&path).exists() {
            return Err("El video no existe.".to_string());
        }
        let dir = studio_media_subdir("freeze");
        let out_path = unique_output_path(&dir, &format!("freeze_{}", unique_stamp()), "png");
        let ffmpeg = find_ffmpeg_bin().ok_or("FFmpeg no está instalado.")?;
        let out_str = out_path.to_string_lossy().to_string();

        let status = silent_command(&ffmpeg)
            .args([
                "-y", "-hide_banner", "-loglevel", "error",
                "-ss", &format!("{:.3}", time_sec.max(0.0)),
                "-i", &path, "-frames:v", "1", &out_str,
            ])
            .status()
            .map_err(|e| format!("Error extrayendo fotograma: {e}"))?;

        if !status.success() || !out_path.exists() {
            return Err("No se pudo congelar el fotograma en esa posición.".to_string());
        }
        Ok(out_str)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn save_voiceover_file(bytes: Vec<u8>, ext: String) -> Result<String, String> {
    crate::core::session::spawn_blocking_in_session(move || {
        if bytes.len() < 64 {
            return Err("La grabación de voz está vacía.".to_string());
        }
        let safe_ext = match ext.as_str() {
            "m4a" | "mp4" | "ogg" | "wav" | "aac" | "webm" => ext.as_str(),
            _ => "webm",
        };
        let cache_dir = studio_cache_root();
        let media_dir = studio_media_subdir("voiceovers");
        let stamp = unique_stamp();
        let raw_path = cache_dir.join(format!("voice_{stamp}.{safe_ext}"));
        let out_path = unique_output_path(&media_dir, &format!("voiceover_{stamp}"), "m4a");
        fs::write(&raw_path, &bytes).map_err(|e| format!("No se pudo guardar audio temporal: {e}"))?;

        let ffmpeg = find_ffmpeg_bin().ok_or("FFmpeg no está instalado.")?;
        let raw_str = raw_path.to_string_lossy().to_string();
        let out_str = out_path.to_string_lossy().to_string();
        let status = silent_command(&ffmpeg)
            .args(["-y", "-hide_banner", "-loglevel", "error", "-i", &raw_str, "-c:a", "aac", "-b:a", "192k", "-ar", "48000", &out_str])
            .status()
            .map_err(|e| format!("Error convirtiendo voz en off: {e}"))?;
        let _ = fs::remove_file(&raw_path);

        if !status.success() || !out_path.exists() {
            let _ = fs::remove_file(&out_path);
            return Err("No se pudo procesar la grabación de voz en off.".to_string());
        }
        Ok(out_str)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn detect_beats(
    path: String,
    source_start: Option<f64>,
    source_duration: Option<f64>,
) -> Result<Vec<f64>, String> {
    crate::core::session::spawn_blocking_in_session(move || detect_beats_sync(&path, source_start, source_duration))
        .await
        .map_err(|e| e.to_string())?
}

fn detect_beats_sync(path: &str, source_start: Option<f64>, source_duration: Option<f64>) -> Result<Vec<f64>, String> {
    if !Path::new(path).exists() {
        return Err("El archivo de audio no existe.".to_string());
    }
    let ffmpeg = find_ffmpeg_bin().ok_or("FFmpeg no está instalado.")?;
    let mut args = vec!["-hide_banner".to_string(), "-loglevel".to_string(), "error".to_string()];
    let offset = source_start.unwrap_or(0.0).max(0.0);
    if offset > 0.01 {
        args.extend(["-ss".into(), format!("{offset:.3}")]);
    }
    if let Some(dur) = source_duration.filter(|v| *v > 0.5) {
        args.extend(["-t".into(), format!("{dur:.3}")]);
    }
    args.extend(["-i".into(), path.to_string(), "-vn".into(), "-ac".into(), "1".into(), "-ar".into(), "8000".into(), "-f".into(), "s16le".into(), "pipe:1".into()]);

    let _guard = crate::core::exec::try_acquire_heavy_job("Detección de ritmo")?;
    let mut child = crate::core::exec::low_priority_command(&ffmpeg)
        .args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Error leyendo audio para Beat Sync: {e}"))?;
    if !set_active_pid(child.id()) {
        let _ = child.wait();
        return Err("Detección de ritmo cancelada.".to_string());
    }

    // Stream PCM in fixed chunks to keep memory O(1) for long files
    let win = 400usize; // 50 ms at 8 kHz
    let mut energies = Vec::with_capacity(2048);
    let mut buf = [0u8; 8192];
    let mut sum_sq = 0.0_f64;
    let mut win_count = 0usize;
    let mut carry: Option<u8> = None;

    if let Some(mut stdout) = child.stdout.take() {
        while let Ok(n) = stdout.read(&mut buf) {
            if n == 0 || is_cancelled() { break; }
            let mut i = 0usize;
            if let Some(prev) = carry.take() {
                let s = i16::from_le_bytes([prev, buf[0]]) as f64 / 32768.0;
                sum_sq += s * s;
                win_count += 1;
                i = 1;
            }
            while i + 1 < n {
                let s = i16::from_le_bytes([buf[i], buf[i + 1]]) as f64 / 32768.0;
                sum_sq += s * s;
                win_count += 1;
                if win_count >= win {
                    energies.push((sum_sq / win as f64).sqrt());
                    sum_sq = 0.0;
                    win_count = 0;
                }
                i += 2;
            }
            if i < n { carry = Some(buf[i]); }
        }
    }
    if win_count > 0 && !is_cancelled() {
        energies.push((sum_sq / win_count as f64).sqrt());
    }
    let status = child.wait().map_err(|e| format!("Error finalizando Beat Sync: {e}"))?;
    clear_active_pid();
    if is_cancelled() {
        return Err("Detección de ritmo cancelada.".to_string());
    }
    if !status.success() || energies.len() < 10 {
        return Ok(Vec::new());
    }

    let num_wins = energies.len();
    let mut flux = vec![0.0_f64; num_wins];
    for i in 1..num_wins {
        flux[i] = (energies[i] - energies[i - 1]).max(0.0);
    }

    let mut beats = Vec::new();
    let half_ctx = 12usize;
    let min_gap = 0.32_f64;
    let mut last_beat = -1.0_f64;

    for i in 1..num_wins.saturating_sub(1) {
        if flux[i] < flux[i - 1] || flux[i] < flux[i + 1] { continue; }
        let lo = i.saturating_sub(half_ctx);
        let hi = (i + half_ctx + 1).min(num_wins);
        let slice = &flux[lo..hi];
        let mean = slice.iter().sum::<f64>() / slice.len() as f64;
        let var = slice.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / slice.len() as f64;
        let threshold = mean + 1.45 * var.sqrt();
        if flux[i] > threshold && flux[i] > 0.015 {
            let t = offset + i as f64 * 0.05;
            if t - last_beat >= min_gap {
                beats.push((t * 100.0).round() / 100.0);
                last_beat = t;
                if beats.len() >= 4000 { break; }
            }
        }
    }
    Ok(beats)
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HookWindow {
    pub start_offset: f64,
    pub end_offset: f64,
    pub score: f64,
}

pub async fn detect_hook_window(
    path: String,
    source_start: f64,
    source_duration: f64,
    window_sec: Option<f64>,
) -> Result<HookWindow, String> {
    crate::core::session::spawn_blocking_in_session(move || {
        detect_hook_sync(&path, source_start, source_duration, window_sec.unwrap_or(3.0))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn detect_hook_sync(
    path: &str,
    source_start: f64,
    source_duration: f64,
    window_sec: f64,
) -> Result<HookWindow, String> {
    if !Path::new(path).exists() {
        return Err("El archivo no existe.".to_string());
    }
    let ffmpeg = find_ffmpeg_bin().ok_or("FFmpeg no está instalado.")?;
    let scan_dur = source_duration.max(1.0);
    let win = window_sec.clamp(1.5, 6.0).min(scan_dur);
    let mut args = vec![
        "-y".into(), "-hide_banner".into(), "-loglevel".into(), "error".into(),
    ];
    if source_start > 0.01 {
        args.extend(["-ss".into(), format!("{source_start:.3}")]);
    }
    args.extend([
        "-t".into(), format!("{scan_dur:.3}"),
        "-i".into(), path.to_string(),
        // Focus on articulated human speech band (300Hz-3.4kHz) rather than raw sub-bass/mic bumps
        "-vn".into(), "-af".into(), "highpass=f=300,lowpass=f=3400".into(),
        "-ac".into(), "1".into(), "-ar".into(), "8000".into(),
        "-f".into(), "s16le".into(), "pipe:1".into(),
    ]);

    let mut child = silent_command(&ffmpeg)
        .args(&args)
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Error analizando hook: {e}"))?;

    let mut energies: Vec<f64> = Vec::new();
    let samples_per_win = 1600usize; // 200ms @ 8kHz
    let mut sum_sq = 0.0_f64;
    let mut count = 0usize;
    let mut carry: Option<u8> = None;

    if let Some(mut stdout) = child.stdout.take() {
        let mut buf = [0u8; 8192];
        loop {
            let n = stdout.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 { break; }
            let mut i = 0usize;
            if let Some(prev) = carry.take() {
                let sample = i16::from_le_bytes([prev, buf[0]]) as f64 / 32768.0;
                sum_sq += sample * sample;
                count += 1;
                i = 1;
            }
            while i + 1 < n {
                let sample = i16::from_le_bytes([buf[i], buf[i + 1]]) as f64 / 32768.0;
                sum_sq += sample * sample;
                count += 1;
                if count >= samples_per_win {
                    energies.push((sum_sq / count as f64).sqrt());
                    sum_sq = 0.0;
                    count = 0;
                }
                i += 2;
            }
            if i < n { carry = Some(buf[i]); }
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    if !status.success() || energies.is_empty() {
        return Err("No se encontró audio suficiente para detectar el hook.".to_string());
    }

    let win_buckets = ((win / 0.2).round() as usize).clamp(1, energies.len());
    let mut best_idx = 0usize;
    let mut best_sum = -1.0_f64;
    let mut cur_sum = 0.0_f64;
    for (i, &e) in energies.iter().enumerate() {
        let prev = if i > 0 { energies[i - 1] } else { e };
        let dyn_score = e * 0.6 + (e - prev).abs() * 1.4;
        cur_sum += dyn_score;
        if i >= win_buckets {
            let pe = energies[i - win_buckets];
            let pprev = if i - win_buckets > 0 { energies[i - win_buckets - 1] } else { pe };
            cur_sum -= pe * 0.6 + (pe - pprev).abs() * 1.4;
        }
        if i + 1 >= win_buckets {
            let score = cur_sum / win_buckets as f64;
            if score > best_sum {
                best_sum = score;
                best_idx = i + 1 - win_buckets;
            }
        }
    }

    let start_offset = ((best_idx as f64) * 0.2 * 100.0).round() / 100.0;
    let end_offset = ((start_offset + win).min(scan_dur) * 100.0).round() / 100.0;
    let score = (best_sum.clamp(0.0, 1.0) * 100.0).round() / 100.0;
    Ok(HookWindow { start_offset, end_offset, score })
}

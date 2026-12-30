use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde::Serialize;

use crate::core::exec::{low_priority_command, silent_command, try_acquire_heavy_job};
use crate::core::ffmpeg_bin::{find_ffmpeg, find_ffprobe};
use crate::core::job_control::{clear_active_pid, is_cancelled, set_active_pid};
use crate::core::models::{EditSegment, SubtitleCue, VideoInfo};

pub fn find_ffmpeg_bin() -> Option<String> {
    find_ffmpeg()
}

pub fn exports_dir() -> PathBuf {
    crate::core::exec::exports_dir()
}

fn parse_rate_opt(rate: &str) -> Option<f64> {
    let mut parts = rate.split('/');
    let num = parts.next()?.trim().parse::<f64>().ok()?;
    let den = parts.next().unwrap_or("1").trim().parse::<f64>().ok()?;
    if num > 0.0 && den > 0.0 {
        let v = num / den;
        if v.is_finite() && (1.0..=240.0).contains(&v) {
            return Some((v * 1000.0).round() / 1000.0);
        }
    }
    None
}

pub fn probe_video_info_sync(path: &str) -> Result<VideoInfo, String> {
    let p = Path::new(path);
    if !p.exists() {
        return Err("El archivo de video no existe.".to_string());
    }
    let size_bytes = p.metadata().map(|m| m.len()).unwrap_or(0);
    let name = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("video")
        .to_string();
    let ffprobe = find_ffprobe().ok_or("ffprobe no está disponible.")?;

    let out = silent_command(&ffprobe)
        .args([
            "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path,
        ])
        .output()
        .map_err(|e| format!("No se pudo leer el video: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("No se pudo inspeccionar el archivo: {}", err.trim()));
    }
    let val: serde_json::Value =
        serde_json::from_slice(&out.stdout).map_err(|e| format!("Metadata inválida: {e}"))?;

    let streams = val["streams"].as_array().cloned().unwrap_or_default();
    let vstream = streams.iter().find(|s| {
        s["codec_type"] == "video" && s["disposition"]["attached_pic"].as_i64().unwrap_or(0) != 1
    });
    let astream = streams.iter().find(|s| s["codec_type"] == "audio");
    let has_audio = astream.is_some();
    let raw_width = vstream.and_then(|v| v["width"].as_u64()).unwrap_or(0) as u32;
    let raw_height = vstream.and_then(|v| v["height"].as_u64()).unwrap_or(0) as u32;

    let rotation = vstream
        .and_then(|v| {
            let from_tag = v["tags"]["rotate"]
                .as_str()
                .and_then(|s| s.trim().parse::<i32>().ok());
            if from_tag.is_some() {
                return from_tag;
            }
            v["side_data_list"].as_array().and_then(|arr| {
                arr.iter().find_map(|sd| {
                    sd["rotation"]
                        .as_i64()
                        .map(|r| r as i32)
                        .or_else(|| sd["rotation"].as_f64().map(|r| r.round() as i32))
                })
            })
        })
        .map(|r| ((r % 360) + 360) % 360);

    let swap_dims = matches!(rotation, Some(90) | Some(270));
    let (width, height) = if swap_dims {
        (raw_height, raw_width)
    } else {
        (raw_width, raw_height)
    };

    let duration_seconds = val["format"]["duration"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0);
    let avg_fps = vstream
        .and_then(|v| v["avg_frame_rate"].as_str())
        .and_then(parse_rate_opt);
    let r_fps = vstream
        .and_then(|v| v["r_frame_rate"].as_str())
        .and_then(parse_rate_opt);
    let fps = avg_fps
        .filter(|&f| (1.0..=240.0).contains(&f))
        .or_else(|| r_fps.filter(|&f| (1.0..=240.0).contains(&f)))
        .unwrap_or(30.0);

    let parse_kbps = |v: &serde_json::Value| -> Option<u32> {
        let bps = v
            .as_str()
            .and_then(|s| s.trim().parse::<f64>().ok())
            .or_else(|| v.as_f64())?;
        if bps.is_finite() && bps > 0.0 {
            Some((bps / 1000.0).round() as u32)
        } else {
            None
        }
    };
    let fmt_kbps = parse_kbps(&val["format"]["bit_rate"]).or_else(|| {
        if duration_seconds > 0.1 && size_bytes > 0 {
            Some(((size_bytes as f64 * 8.0) / duration_seconds / 1000.0).round() as u32)
        } else {
            None
        }
    });
    let audio_bitrate_kbps = astream.and_then(|a| parse_kbps(&a["bit_rate"]));
    let video_bitrate_kbps = vstream
        .and_then(|v| parse_kbps(&v["bit_rate"]))
        .or_else(|| {
            fmt_kbps
                .map(|t| t.saturating_sub(audio_bitrate_kbps.unwrap_or(0)))
                .filter(|&v| v > 50)
        });

    let audio_sample_rate = astream
        .and_then(|a| a["sample_rate"].as_str())
        .and_then(|s| s.parse::<u32>().ok());
    let audio_channels = astream
        .and_then(|a| a["channels"].as_u64())
        .map(|c| c as u32);
    let opt_str = |obj: Option<&serde_json::Value>, key: &str| -> Option<String> {
        obj.and_then(|o| o[key].as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty() && s != "unknown")
    };

    Ok(VideoInfo {
        path: path.to_string(),
        name,
        width,
        height,
        duration_seconds,
        fps,
        has_audio,
        size_bytes,
        video_bitrate_kbps,
        audio_bitrate_kbps,
        audio_sample_rate,
        audio_channels,
        video_codec: opt_str(vstream, "codec_name"),
        audio_codec: opt_str(astream, "codec_name"),
        pix_fmt: opt_str(vstream, "pix_fmt"),
        color_space: opt_str(vstream, "color_space"),
        color_primaries: opt_str(vstream, "color_primaries"),
        color_transfer: opt_str(vstream, "color_transfer"),
        color_range: opt_str(vstream, "color_range"),
        rotation: rotation.filter(|&r| r != 0),
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartSilenceResult {
    pub segments: Vec<EditSegment>,
    pub detected_db: f64,
    pub dynamic_range_db: f64,
    pub flat_audio_warning: Option<String>,
}

fn measure_voice_band_threshold(
    ffmpeg: &str,
    path: &str,
    trim_start: f64,
    trim_end: f64,
) -> Result<Option<(f64, f64)>, String> {
    let mut child = low_priority_command(ffmpeg)
        .args([
            "-hide_banner", "-loglevel", "error",
            "-ss", &format!("{:.3}", trim_start.max(0.0)),
            "-to", &format!("{:.3}", trim_end.max(trim_start + 0.5)),
            "-i", path, "-vn",
            "-af", "highpass=f=120,lowpass=f=3400",
            "-ac", "1", "-ar", "8000",
            "-f", "s16le", "pipe:1",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Error midiendo nivel de voz: {e}"))?;
    if !set_active_pid(child.id()) {
        let _ = child.wait();
        return Err("Análisis de silencios cancelado.".to_string());
    }

    let win = 400usize;
    let mut rms_db: Vec<f64> = Vec::with_capacity(2048);
    let mut buf = [0u8; 8192];
    let mut sum_sq = 0.0_f64;
    let mut cnt = 0usize;
    let mut carry: Option<u8> = None;

    if let Some(mut stdout) = child.stdout.take() {
        while let Ok(n) = stdout.read(&mut buf) {
            if n == 0 || is_cancelled() {
                break;
            }
            let mut i = 0usize;
            if let Some(prev) = carry.take() {
                let s = i16::from_le_bytes([prev, buf[0]]) as f64 / 32768.0;
                sum_sq += s * s;
                cnt += 1;
                i = 1;
            }
            while i + 1 < n {
                let s = i16::from_le_bytes([buf[i], buf[i + 1]]) as f64 / 32768.0;
                sum_sq += s * s;
                cnt += 1;
                if cnt >= win {
                    let rms = (sum_sq / win as f64).sqrt().max(1e-5);
                    rms_db.push((20.0 * rms.log10()).clamp(-80.0, 0.0));
                    sum_sq = 0.0;
                    cnt = 0;
                }
                i += 2;
            }
            if i < n {
                carry = Some(buf[i]);
            }
        }
    }
    let _ = child.wait();
    clear_active_pid();
    if is_cancelled() {
        return Err("Análisis de silencios cancelado.".to_string());
    }
    if rms_db.len() < 12 {
        return Ok(None);
    }
    rms_db.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let p15 = rms_db[(rms_db.len() as f64 * 0.15) as usize];
    let p85 = rms_db[((rms_db.len() as f64 * 0.85) as usize).min(rms_db.len() - 1)];
    let dyn_range = (p85 - p15).max(0.0);
    let threshold = (p15 + dyn_range * 0.32).clamp(-48.0, -18.0);
    Ok(Some((
        (threshold * 10.0).round() / 10.0,
        (dyn_range * 10.0).round() / 10.0,
    )))
}

fn format_silence_error(stderr: &str) -> String {
    let lower = stderr.to_ascii_lowercase();
    if lower.contains("does not contain any stream")
        || lower.contains("matches no streams")
        || lower.contains("cannot find a matching stream")
    {
        return "Este clip no tiene pista de audio.".to_string();
    }
    if lower.contains("invalid data found when processing input")
        || lower.contains("moov atom not found")
        || lower.contains("could not find codec")
        || lower.contains("end of file")
    {
        return "El archivo de audio o video está dañado o no es válido.".to_string();
    }
    let raw = stderr
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("Error desconocido")
        .trim();
    // Avoid leaking internal server filesystem paths (e.g. /data/sessions/<sid>/uploads/...)
    let detail = if raw.contains(": ") && (raw.starts_with('/') || raw.contains("/sessions/")) {
        raw.rsplit(": ").next().unwrap_or("Error desconocido").trim()
    } else {
        raw
    };
    format!("No se pudieron analizar los silencios: {detail}")
}

#[allow(clippy::too_many_arguments)]
pub fn detect_silence_smart_sync(
    path: &str,
    trim_start: f64,
    trim_end: f64,
    noise_db: Option<f64>,
    min_silence: Option<f64>,
    lead_pad: Option<f64>,
    tail_pad: Option<f64>,
    min_keep: Option<f64>,
    auto_threshold: bool,
    fps: Option<f64>,
) -> Result<SmartSilenceResult, String> {
    if !Path::new(path).exists() {
        return Err("El archivo no existe.".to_string());
    }
    let ffmpeg = find_ffmpeg_bin().ok_or("FFmpeg no está instalado.")?;
    let _guard = try_acquire_heavy_job("Buscando silencios")?;

    let safe_start = trim_start.max(0.0);
    let safe_end = trim_end.max(safe_start + 0.5);
    let safe_fps = fps.unwrap_or(30.0).clamp(12.0, 120.0);
    let min_d = min_silence.unwrap_or(0.50).clamp(0.18, 4.0);
    let pad_lead = lead_pad.unwrap_or(0.09).clamp(0.02, 0.45);
    let pad_tail = tail_pad.unwrap_or(0.17).clamp(0.04, 0.60);
    let keep_min = min_keep.unwrap_or(0.40).clamp(0.18, 1.5);
    let snap = |t: f64| -> f64 {
        let s = (t * safe_fps).round() / safe_fps;
        ((s.clamp(safe_start, safe_end)) * 1000.0).round() / 1000.0
    };

    let mut flat_warning: Option<String> = None;
    let mut dynamic_range = 0.0;
    let db = if auto_threshold {
        if let Some((auto_db, dyn_r)) =
            measure_voice_band_threshold(&ffmpeg, path, safe_start, safe_end)?
        {
            dynamic_range = dyn_r;
            if dyn_r < 7.0 {
                flat_warning = Some(
                    "Audio muy constante (posible música de fondo). Se aplicó detección conservadora."
                        .to_string(),
                );
            }
            auto_db
        } else {
            noise_db.unwrap_or(-32.0).clamp(-55.0, -12.0)
        }
    } else {
        noise_db.unwrap_or(-32.0).clamp(-55.0, -12.0)
    };

    let filter = format!("highpass=f=120,lowpass=f=3400,silencedetect=noise={db:.1}dB:d={min_d:.2}");
    let mut child = low_priority_command(&ffmpeg)
        .args([
            "-hide_banner",
            "-ss", &format!("{safe_start:.3}"),
            "-to", &format!("{safe_end:.3}"),
            "-i", path, "-vn", "-ac", "1",
            "-af", &filter, "-f", "null", "-",
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Error analizando silencios: {e}"))?;
    if !set_active_pid(child.id()) {
        let _ = child.wait();
        return Err("Análisis de silencios cancelado.".to_string());
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("Error analizando silencios: {e}"))?;
    clear_active_pid();
    if is_cancelled() {
        return Err("Análisis de silencios cancelado.".to_string());
    }
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format_silence_error(&err));
    }

    let stderr = String::from_utf8_lossy(&out.stderr);
    let mut silences: Vec<(f64, f64)> = Vec::new();
    let mut current_start: Option<f64> = None;
    for line in stderr.lines() {
        if let Some(pos) = line.find("silence_start:") {
            if let Some(v) = line[pos + 14..]
                .split_whitespace()
                .next()
                .and_then(|s| s.parse::<f64>().ok())
            {
                current_start = Some(safe_start + v.max(0.0));
            }
        } else if let Some(pos) = line.find("silence_end:") {
            if let Some(v) = line[pos + 12..]
                .split_whitespace()
                .next()
                .and_then(|s| s.parse::<f64>().ok())
            {
                let s = current_start.take().unwrap_or(safe_start);
                let e = (safe_start + v).min(safe_end);
                if e > s {
                    silences.push((s, e));
                }
            }
        }
    }
    if let Some(s) = current_start {
        if safe_end > s {
            silences.push((s, safe_end));
        }
    }

    let mut raw: Vec<(f64, f64)> = Vec::new();
    let mut cursor = safe_start;
    for (ss, se) in silences {
        if ss > cursor {
            let ks = (cursor - pad_lead).max(safe_start);
            let ke = (ss + pad_tail).min(safe_end);
            if ke - ks >= keep_min {
                raw.push((snap(ks), snap(ke)));
            }
        }
        cursor = se;
    }
    if safe_end > cursor {
        let ks = (cursor - pad_lead).max(safe_start);
        if safe_end - ks >= keep_min {
            raw.push((snap(ks), snap(safe_end)));
        }
    }

    let mut merged: Vec<(f64, f64)> = Vec::new();
    for (s, e) in raw {
        if let Some(last) = merged.last_mut() {
            if s <= last.1 + 0.16 {
                last.1 = last.1.max(e);
                continue;
            }
        }
        merged.push((s, e));
    }
    let segments = merged
        .into_iter()
        .enumerate()
        .map(|(i, (start, end))| EditSegment {
            id: format!("seg_{i}"),
            start,
            end,
        })
        .collect();

    Ok(SmartSilenceResult {
        segments,
        detected_db: db,
        dynamic_range_db: dynamic_range,
        flat_audio_warning: flat_warning,
    })
}

pub fn parse_srt_text(content: &str) -> Vec<SubtitleCue> {
    let parse_ts = |ts: &str| -> Option<f64> {
        let clean = ts.trim().replace(',', ".");
        let parts: Vec<&str> = clean.split(':').collect();
        match parts.len() {
            3 => {
                let h: f64 = parts[0].parse().ok()?;
                let m: f64 = parts[1].parse().ok()?;
                let s: f64 = parts[2].parse().ok()?;
                Some(h * 3600.0 + m * 60.0 + s)
            }
            2 => {
                let m: f64 = parts[0].parse().ok()?;
                let s: f64 = parts[1].parse().ok()?;
                Some(m * 60.0 + s)
            }
            _ => None,
        }
    };
    let strip_inline_tags = |s: &str| -> String {
        let mut out = String::with_capacity(s.len());
        let mut in_tag = false;
        for ch in s.chars() {
            if ch == '<' {
                in_tag = true;
            } else if ch == '>' {
                in_tag = false;
            } else if !in_tag {
                out.push(ch);
            }
        }
        out.trim().to_string()
    };
    let mut cues = Vec::new();
    let normalized = content
        .trim_start_matches('\u{FEFF}')
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    for block in normalized.split("\n\n") {
        let lines: Vec<&str> = block.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).collect();
        if lines.is_empty() {
            continue;
        }
        let first_upper = lines[0].to_ascii_uppercase();
        if first_upper.starts_with("WEBVTT")
            || first_upper.starts_with("NOTE")
            || first_upper.starts_with("STYLE")
            || first_upper.starts_with("REGION")
        {
            continue;
        }
        if lines.len() < 2 {
            continue;
        }
        let time_idx = lines.iter().position(|l| l.contains("-->"));
        let Some(ti) = time_idx else { continue };
        let mut sides = lines[ti].split("-->");
        let Some(start) = sides.next().and_then(parse_ts) else { continue };
        let Some(end) = sides.next().and_then(|s| s.split_whitespace().next()).and_then(parse_ts) else { continue };
        let text = lines[ti + 1..]
            .iter()
            .map(|l| strip_inline_tags(l))
            .filter(|l| !l.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        if text.is_empty() || end <= start {
            continue;
        }
        cues.push(SubtitleCue {
            id: format!("srt_{}", cues.len()),
            start,
            end,
            text,
            words: Vec::new(),
        });
    }
    cues
}

pub fn format_srt(cues: &[SubtitleCue]) -> String {
    let fmt = |sec: f64| -> String {
        let total_ms = (sec.max(0.0) * 1000.0).round() as u64;
        let h = total_ms / 3_600_000;
        let m = (total_ms / 60_000) % 60;
        let secs = (total_ms / 1_000) % 60;
        let ms = total_ms % 1_000;
        format!("{h:02}:{m:02}:{secs:02},{ms:03}")
    };
    cues.iter()
        .enumerate()
        .map(|(i, c)| format!("{}\n{} --> {}\n{}\n", i + 1, fmt(c.start), fmt(c.end), c.text))
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::format_silence_error;

    #[test]
    fn formats_missing_audio_stream_in_plain_spanish() {
        let ffmpeg_err = "Stream mapping:\nOutput file #0 does not contain any stream\n";
        assert_eq!(
            format_silence_error(ffmpeg_err),
            "Este clip no tiene pista de audio."
        );
        assert_eq!(
            format_silence_error("Stream specifier ':a' matches no streams."),
            "Este clip no tiene pista de audio."
        );
    }

    #[test]
    fn keeps_last_non_empty_line_for_other_silence_errors() {
        assert_eq!(
            format_silence_error(
                "/data/sessions/5887f883/uploads/corrupt.mp4: Invalid data found when processing input\n"
            ),
            "El archivo de audio o video está dañado o no es válido."
        );
        assert_eq!(
            format_silence_error("/data/sessions/5887f883/uploads/x.mp4: Permission denied\n\n"),
            "No se pudieron analizar los silencios: Permission denied"
        );
        assert_eq!(
            format_silence_error("   \n"),
            "No se pudieron analizar los silencios: Error desconocido"
        );
    }
}

use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::Stdio;


use crate::studio::editor_extras::{exports_dir, find_ffmpeg_bin};
use crate::core::job_control::{
    clear_active_pid, is_cancelled, sanitize_filename_stem, set_active_pid, unique_output_path,
    unique_stamp,
};
use crate::core::hw_caps::{
    available_export_codecs, encoder_diagnostic, hw_caps, select_studio_video_encoder,
};
use crate::studio::studio_ass::write_studio_ass;
use crate::studio::studio_emojis::{ensure_emoji_png, extract_emojis_and_strip};
use crate::studio::studio_keyframes::{build_keyframe_expr, has_kf};
use crate::studio::studio_filters::{
    build_duck_expr, chroma_filter_for, color_eq, crop_filter_for, effective_clip_color_eq,
    escape_filter_path, free_motion_exprs, geom_filter_for, has_clip_color_adjust,
    motion_filter_for, normalized_crop_rect, post_color_only, push_blur_regions_stage,
    push_mask_stage, scale_to_ref_expr, transition_spec, voice_echo_filter_for, voice_filters_for,
};
use crate::core::studio_models::{
    ExportEncoderInfo, StudioClip, StudioExportOptions, StudioExportResult, StudioProject,
};
use crate::core::exec::{low_priority_command, try_acquire_heavy_job};

const MAX_REVERSED_SECS: f64 = 45.0;
/// Safe upper bound (~1.5 GB) for FFmpeg's in-memory `reverse` frame buffer so 4K/60fps/10-bit
/// clips never OOM-kill the container.
const MAX_REVERSED_BUFFER_BYTES: f64 = 1_500_000_000.0;

/// Computes safe `(max_w, max_h)` dimensions for FFmpeg's `reverse` filter so decoded frames
/// stay within `MAX_REVERSED_BUFFER_BYTES`. Returns `Err` if even downscaled to ~640p it would exceed budget.
fn capped_reverse_dims(w: u32, h: u32, fps: f64, span_secs: f64, is_10bit: bool) -> Result<(u32, u32), String> {
    let bpp = if is_10bit { 3.0 } else { 1.5 };
    let safe_fps = fps.max(1.0);
    let safe_span = span_secs.max(0.1);
    let raw_bytes = (w as f64) * (h as f64) * bpp * safe_fps * safe_span;
    if raw_bytes <= MAX_REVERSED_BUFFER_BYTES {
        return Ok((w, h));
    }
    let scale = (MAX_REVERSED_BUFFER_BYTES / raw_bytes).sqrt().clamp(0.0, 1.0);
    let cw = (((w as f64) * scale).floor() as u32 / 2) * 2;
    let ch = (((h as f64) * scale).floor() as u32 / 2) * 2;
    if cw.max(ch) < 640 || cw.min(ch) < 320 {
        return Err(format!(
            "El tramo en reversa ({safe_span:.1} s a {safe_fps:.0} fps) supera el límite seguro de memoria. Divídelo en tramos más cortos."
        ));
    }
    Ok((cw, ch))
}

struct TempFilesGuard(Vec<PathBuf>);

impl TempFilesGuard {
    fn push(&mut self, p: PathBuf) {
        self.0.push(p);
    }
}

impl Drop for TempFilesGuard {
    fn drop(&mut self) {
        for tf in self.0.drain(..) {
            let _ = fs::remove_file(tf);
        }
    }
}

fn push_audio_mix_graph(
    p: &StudioProject,
    audio_clips: &[&StudioClip],
    track_vol: &HashMap<&str, f64>,
    duck_expr: Option<&str>,
    out_start: f64,
    out_end: f64,
    out_dur: f64,
    target_sr: u32,
    mix_post: &str,
    add_input: &mut dyn FnMut(&str, &str, bool, f64, f64) -> usize,
    fc: &mut Vec<String>,
) -> bool {
    let mut voice_labels: Vec<String> = Vec::new();
    let mut music_labels: Vec<String> = Vec::new();
    let mut sfx_labels: Vec<String> = Vec::new();

    for (i, c) in audio_clips.iter().enumerate() {
        let Some(sl) = slice_clip_to_range(c, out_start, out_end) else { continue };
        let speed = c.speed.clamp(0.5, 2.0);
        let in_idx = add_input(&c.id, &c.src, false, sl.eff_ss, sl.span);
        let delay_ms = (sl.eff_ts * 1000.0).round() as u64;
        let lbl = format!("a{i}");
        let t_gain = track_vol.get(c.track_id.as_str()).copied().unwrap_or(1.0);
        let vol_stage = if let Some(v_expr) = build_keyframe_expr(&c.keyframes, "volume", -sl.trim_head, "t", 0.0, 2.0) {
            format!("volume='({v_expr})*{t_gain:.3}':eval=frame")
        } else {
            format!("volume={:.3}", (c.volume * t_gain).clamp(0.0, 4.0))
        };
        // aresample=async=1:first_pts=0 trims encoder priming or pads positive offset so audio stays locked to seek point (E-4)
        let pts_sync = if c.reversed {
            "aresample=async=1:first_pts=0,areverse,asetpts=PTS-STARTPTS"
        } else {
            "aresample=async=1:first_pts=0,asetpts=PTS-STARTPTS"
        };
        let mut achain = format!(
            "[{in_idx}:a]{pts_sync},{},{vol_stage}",
            build_atempo(speed),
        );
        if p.enhance_voice && (c.kind == "video" || c.is_voice) {
            achain.push_str(",highpass=f=80,adeclick,afftdn=nf=-25,deesser=i=0.4:m=0.5:f=0.5");
        }
        for vf in voice_filters_for(c) {
            achain.push(',');
            achain.push_str(vf);
        }
        // Trim-aware quarter-sine fades (E-5): fast native afade when untrimmed, continuous qsin volume expr when cut mid-fade
        let full_dur = c.duration.max(0.05);
        let fi_full = c.fade_in.clamp(0.0, (full_dur * 0.48).max(0.0));
        if fi_full > 0.008 && sl.trim_head < fi_full - 0.005 {
            if sl.trim_head <= 0.005 {
                achain.push_str(&format!(",afade=t=in:st=0:d={fi_full:.3}:curve=qsin"));
            } else {
                achain.push_str(&format!(
                    ",volume='sin(clip((t+{:.3})/{fi_full:.3},0,1)*PI/2)':eval=frame",
                    sl.trim_head
                ));
            }
        }
        let fo_full = c.fade_out.clamp(0.0, (full_dur * 0.48).max(0.0));
        let fo_start_full = (full_dur - fo_full).max(0.0);
        if fo_full > 0.008 && (sl.trim_head + sl.eff_dur) > fo_start_full + 0.005 {
            if sl.trim_head <= fo_start_full + 0.005 && sl.trim_tail <= 0.005 {
                let st_rel = (fo_start_full - sl.trim_head).max(0.0);
                achain.push_str(&format!(",afade=t=out:st={st_rel:.3}:d={fo_full:.3}:curve=qsin"));
            } else {
                achain.push_str(&format!(
                    ",volume='sin(clip(({full_dur:.3}-(t+{:.3}))/{fo_full:.3},0,1)*PI/2)':eval=frame",
                    sl.trim_head
                ));
            }
        }
        // Apply echo tail AFTER clip fades so the tail rings out naturally instead of being silenced (E-11)
        if let Some(echo_f) = voice_echo_filter_for(c) {
            achain.push(',');
            achain.push_str(echo_f);
        }
        achain.push_str(&format!(",adelay={delay_ms}:all=1,aformat=sample_fmts=fltp:sample_rates={target_sr}:channel_layouts=stereo"));
        fc.push(format!("{achain}[{lbl}]"));
        let is_sfx = c.is_sfx_clip();
        if is_sfx {
            sfx_labels.push(format!("[{lbl}]"));
        } else if c.kind == "audio" && !c.is_voice {
            music_labels.push(format!("[{lbl}]"));
        } else {
            voice_labels.push(format!("[{lbl}]"));
        }
    }

    if p.auto_ducking && !music_labels.is_empty() && !voice_labels.is_empty() {
        // True smooth sidechain ducking driven by all audible speech/voiceover tracks (excluding SFX)
        if voice_labels.len() == 1 {
            fc.push(format!("{}asplit=2[vmix][vsc_raw]", voice_labels[0]));
        } else {
            fc.push(format!("{}amix=inputs={}:duration=longest:normalize=0,asplit=2[vmix][vsc_raw]", voice_labels.join(""), voice_labels.len()));
        }
        fc.push(format!("[vsc_raw]apad=whole_dur={out_dur:.3}[vsc]"));
        if music_labels.len() == 1 {
            fc.push(format!("{}anull[mmix]", music_labels[0]));
        } else {
            fc.push(format!("{}amix=inputs={}:duration=longest:normalize=0[mmix]", music_labels.join(""), music_labels.len()));
        }
        fc.push("[mmix][vsc]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=320:makeup=1[mduck]".into());
        let mut final_inputs = vec!["[vmix]".to_string(), "[mduck]".to_string()];
        final_inputs.extend(sfx_labels);
        fc.push(format!("{}amix=inputs={}:duration=longest:normalize=0,apad=whole_dur={out_dur:.3},{mix_post}[aout]", final_inputs.join(""), final_inputs.len()));
        return true;
    }

    let mut all_a = Vec::new();
    all_a.extend(voice_labels);
    all_a.extend(sfx_labels);
    if p.auto_ducking && !music_labels.is_empty() {
        if let Some(expr) = duck_expr {
            for (mi, ml) in music_labels.into_iter().enumerate() {
                let dl = format!("mdk{mi}");
                fc.push(format!("{ml}volume='if({expr},0.35,1.0)':eval=frame[{dl}]"));
                all_a.push(format!("[{dl}]"));
            }
        } else {
            all_a.extend(music_labels);
        }
    } else {
        all_a.extend(music_labels);
    }
    if all_a.is_empty() {
        return false;
    }
    if all_a.len() == 1 {
        fc.push(format!("{}apad=whole_dur={out_dur:.3},{mix_post}[aout]", all_a[0]));
    } else {
        fc.push(format!("{}amix=inputs={}:duration=longest:normalize=0,apad=whole_dur={out_dur:.3},{mix_post}[aout]", all_a.join(""), all_a.len()));
    }
    true
}

fn measure_loudnorm_pass1(
    ffmpeg: &str,
    p: &StudioProject,
    audio_clips: &[&StudioClip],
    track_vol: &HashMap<&str, f64>,
    duck_expr: Option<&str>,
    out_start: f64,
    out_end: f64,
    out_dur: f64,
    target_sr: u32,
) -> Option<String> {
    if is_cancelled() || audio_clips.is_empty() || out_dur < 0.5 {
        return None;
    }
    let mut args: Vec<String> = vec!["-hide_banner".into(), "-nostats".into()];
    let mut next_idx = 0usize;
    let mut clip_inputs: HashMap<String, usize> = HashMap::new();
    let mut add_input = |clip_id: &str, src: &str, _is_img: bool, ss: f64, span: f64| -> usize {
        if let Some(&existing) = clip_inputs.get(clip_id) {
            return existing;
        }
        let idx = next_idx;
        next_idx += 1;
        if ss > 0.001 {
            args.extend(["-ss".into(), format!("{ss:.3}")]);
        }
        args.extend(["-t".into(), format!("{:.3}", span.max(0.1)), "-i".into(), src.to_string()]);
        clip_inputs.insert(clip_id.to_string(), idx);
        idx
    };

    let mut fc: Vec<String> = Vec::new();
    let has_a = push_audio_mix_graph(
        p,
        audio_clips,
        track_vol,
        duck_expr,
        out_start,
        out_end,
        out_dur,
        target_sr,
        "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json",
        &mut add_input,
        &mut fc,
    );
    if !has_a {
        return None;
    }
    args.extend([
        "-filter_complex".into(), fc.join(";"),
        "-map".into(), "[aout]".into(),
        "-vn".into(),
        "-t".into(), format!("{out_dur:.3}"),
        "-f".into(), "null".into(),
        "-".into(),
    ]);

    let mut child = low_priority_command(ffmpeg)
        .args(&args)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .ok()?;
    if !set_active_pid(child.id()) {
        let _ = child.wait();
        return None;
    }
    let stderr_text = child.stderr.take().map(|err| {
        let mut buf = String::new();
        for line in BufReader::new(err).lines().map_while(Result::ok) {
            buf.push_str(&line);
            buf.push('\n');
        }
        buf
    }).unwrap_or_default();
    let status = child.wait().ok()?;
    clear_active_pid();
    if is_cancelled() || !status.success() {
        return None;
    }

    // Extract the trailing JSON block emitted by FFmpeg loudnorm
    let start = stderr_text.rfind('{')?;
    let end = stderr_text[start..].find('}')? + start + 1;
    let v: serde_json::Value = serde_json::from_str(&stderr_text[start..end]).ok()?;
    let parse_metric = |k: &str| -> Option<f64> {
        let val = v.get(k)?.as_str()?.trim().parse::<f64>().ok()?;
        val.is_finite().then_some(val)
    };
    let input_i = parse_metric("input_i")?;
    let input_tp = parse_metric("input_tp")?;
    let input_lra = parse_metric("input_lra")?;
    let input_thresh = parse_metric("input_thresh")?;
    let offset = parse_metric("target_offset")?;
    if input_i <= -70.0 {
        return None;
    }
    Some(format!(
        "loudnorm=I=-14:TP=-1.5:LRA=11:measured_I={input_i:.2}:measured_TP={input_tp:.2}:measured_LRA={input_lra:.2}:measured_thresh={input_thresh:.2}:offset={offset:.2}:linear=true,aresample={target_sr},alimiter=limit=0.95"
    ))
}

fn format_fps(fps: f64) -> String {
    let rounded = fps.round();
    if (fps - rounded).abs() < 0.01 {
        format!("{}", rounded as u32)
    } else {
        format!("{fps:.3}")
    }
}

fn effective_clip_dims(c: &StudioClip) -> Option<(u32, u32)> {
    let (mut w, mut h) = (c.source_width?, c.source_height?);
    if w < 2 || h < 2 {
        return None;
    }
    let (cx, cy, cw, ch) = normalized_crop_rect(c);
    w = ((w as f64 * cw).round() as u32).max(2);
    h = ((h as f64 * ch).round() as u32).max(2);
    let _ = (cx, cy);
    if matches!(c.rotation.rem_euclid(360), 90 | 270) {
        std::mem::swap(&mut w, &mut h);
    }
    Some((w, h))
}

fn write_chapters_ffmetadata(
    path: &Path,
    p: &StudioProject,
    out_start: f64,
    out_end: f64,
) -> Result<bool, String> {
    let mut chs: Vec<(f64, &str)> = p
        .chapters
        .iter()
        .filter(|ch| ch.time.is_finite() && ch.time >= out_start - 0.05 && ch.time < out_end - 0.05)
        .map(|ch| ((ch.time - out_start).max(0.0), ch.label.trim()))
        .collect();
    if chs.is_empty() {
        return Ok(false);
    }
    chs.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let out_dur_ms = ((out_end - out_start).max(0.2) * 1000.0).round() as u64;
    // Deduplicate chapters that collide on the same millisecond so chapters never overlap (E-19)
    let mut chs_ms: Vec<(u64, &str)> = Vec::with_capacity(chs.len());
    for (start_s, label) in chs {
        let start_ms = (start_s * 1000.0).round() as u64;
        if start_ms >= out_dur_ms { continue; }
        if let Some(last) = chs_ms.last() {
            if start_ms <= last.0 { continue; }
        }
        chs_ms.push((start_ms, label));
    }
    if chs_ms.is_empty() {
        return Ok(false);
    }
    let esc = |s: &str| {
        s.replace('\\', "\\\\")
            .replace('=', "\\=")
            .replace(';', "\\;")
            .replace('#', "\\#")
            .replace('\n', " ")
    };
    let mut meta = String::from(";FFMETADATA1\n");
    if let Some(ref name) = p.name {
        let clean = name.trim();
        if !clean.is_empty() {
            meta.push_str(&format!("title={}\n", esc(clean)));
        }
    }
    for (i, (start_ms, raw_label)) in chs_ms.iter().enumerate() {
        let end_ms = chs_ms
            .get(i + 1)
            .map(|(ns, _)| *ns)
            .unwrap_or(out_dur_ms.max(*start_ms + 1));
        let lbl = if raw_label.is_empty() { "Capítulo" } else { raw_label };
        meta.push_str(&format!(
            "[CHAPTER]\nTIMEBASE=1/1000\nSTART={start_ms}\nEND={end_ms}\ntitle={}\n",
            esc(lbl)
        ));
    }
    fs::write(path, meta).map_err(|e| format!("No se pudieron escribir los capítulos: {e}"))?;
    Ok(true)
}

fn can_stream_copy(
    p: &StudioProject,
    opts: &StudioExportOptions,
    visual_clips: &[&StudioClip],
    audio_clips: &[&StudioClip],
    sub_clips: &[&StudioClip],
    text_clips: &[&StudioClip],
    out_start: f64,
    out_end: f64,
) -> Option<(String, f64, f64)> {
    if opts.codec != "copy" || visual_clips.len() != 1 {
        return None;
    }
    let c = visual_clips[0];
    if c.kind != "video" || c.src.is_empty() {
        return None;
    }
    let sl = slice_clip_to_range(c, out_start, out_end)?;
    // Stream copy is GOP-aligned and drops timeline offsets; require untrimmed full-source clip starting at t=0 (E-3)
    let is_trimmed_head = sl.eff_ss > 0.05;
    let is_trimmed_tail = sl.trim_tail > 0.05
        || match c.source_duration {
            Some(sd) if sd > 0.2 => (sl.eff_ss + sl.eff_dur) < sd - 0.08,
            _ => true,
        };
    let has_timeline_offset = sl.eff_ts > 0.02;
    if is_trimmed_head || is_trimmed_tail || has_timeline_offset {
        return None;
    }
    // Reject if any non-trivial edit requires re-encoding
    let has_subs_in_range = sub_clips.iter().any(|s| s.timeline_start + s.duration > out_start + 0.05 && s.timeline_start < out_end);
    let has_text_in_range = text_clips.iter().any(|t| t.timeline_start + t.duration > out_start + 0.05 && t.timeline_start < out_end);
    let has_blur_in_range = p.blur_regions.iter().any(|b| b.start + b.duration > out_start + 0.02 && b.start < out_end - 0.02);
    let has_wm = p.watermark.as_ref().is_some_and(|w| w.enabled && !w.path.trim().is_empty());
    let has_global_color = p.filter_preset != "none"
        || p.brightness.abs() > 0.005
        || (p.contrast - 1.0).abs() > 0.005
        || (p.saturation - 1.0).abs() > 0.005
        || p.temperature.abs() > 0.005
        || p.tint.abs() > 0.005
        || p.sharpness > 0.05
        || p.shadows.abs() > 0.005
        || p.highlights.abs() > 0.005
        || p.vignette
        || p.lut_path.as_deref().is_some_and(|s| !s.is_empty());
    let has_clip_fx = (c.speed - 1.0).abs() > 0.005
        || c.reversed
        || c.rotation.rem_euclid(360) != 0
        || c.flip_h
        || c.crop_x > 0.002
        || c.crop_y > 0.002
        || c.crop_w < 0.998
        || c.crop_h < 0.998
        || (c.scale - 1.0).abs() > 0.005
        || (c.pos_x - 50.0).abs() > 0.1
        || (c.pos_y - 50.0).abs() > 0.1
        || c.opacity < 0.995
        || c.motion != "none"
        || c.mask != "none"
        || c.transition_in != "none"
        || c.chroma_enabled
        || c.stabilize
        || c.bg_mask_path.as_deref().is_some_and(|s| !s.is_empty())
        || !c.keyframes.is_empty()
        || c.color_adjust.is_some();
    let any_solo = p.tracks.iter().any(|t| t.solo);
    let track_alters_audio = c.has_embedded_audio
        && p.tracks.iter().any(|t| {
            t.id == c.track_id
                && (t.muted || (any_solo && !t.solo) || (t.volume - 1.0).abs() > 0.01)
        });
    let has_chapters = opts.include_chapters && !p.chapters.is_empty();
    let has_audio_fx = p.enhance_voice
        || p.normalize_lufs
        || p.auto_ducking
        || track_alters_audio
        || audio_clips.iter().any(|a| a.id != c.id)
        || (c.has_embedded_audio && (c.muted || (c.volume - 1.0).abs() > 0.01 || c.fade_in > 0.008 || c.fade_out > 0.008 || c.voice_eq != "none" || c.voice_effect != "none"));
    let changes_dims = p.aspect != "original" || p.resolution != "original";
    let changes_fps = p.fps_mode != "original";
    if has_subs_in_range || has_text_in_range || has_blur_in_range || has_wm || has_global_color || has_clip_fx || has_audio_fx || has_chapters || changes_dims || changes_fps {
        return None;
    }
    Some((c.src.clone(), sl.eff_ss, sl.eff_dur))
}

fn resolve_target_bitrate_kbps(
    quality: &str,
    codec: &str,
    source_kbps: Option<u32>,
    manual_kbps: Option<u32>,
    w: u32,
    h: u32,
    fps: f64,
) -> Option<u32> {
    if let Some(m) = manual_kbps.filter(|&v| v >= 200) {
        return Some(m.clamp(200, 200_000));
    }
    if !matches!(quality, "original" | "higher") {
        return None;
    }
    let src = source_kbps?;
    if src < 150 {
        return None;
    }
    // Scale baseline when resolution/fps changed, and account for codec efficiency
    let codec_eff = match codec {
        "av1" => 0.62,
        "hevc" => 0.72,
        _ => 1.0,
    };
    let mult = if quality == "higher" { 1.38 } else { 1.08 };
    let pixels = (w as f64) * (h as f64);
    let fps_mult = (fps / 30.0).clamp(0.75, 2.2);
    // Floor prevents "higher than original" from starving heavily compressed source videos
    let quality_floor_kbps = if quality == "higher" {
        ((pixels / (1920.0 * 1080.0)) * 12_000.0 * fps_mult * codec_eff).round() as u32
    } else {
        ((pixels / (1920.0 * 1080.0)) * 6_500.0 * fps_mult * codec_eff).round() as u32
    };
    let target = ((src as f64 * mult * codec_eff).round() as u32).max(quality_floor_kbps);
    Some(target.clamp(400, 180_000))
}

fn studio_cache_dir() -> PathBuf {
    crate::core::exec::cache_dir()
}

fn has_special_filter_chars(path: &Path) -> bool {
    let s = path.to_string_lossy();
    s.chars().any(|ch| {
        !ch.is_ascii()
            || matches!(ch, '\'' | '"' | '`' | '$' | '=' | '#' | '[' | ']' | ';' | ',' | '%' | '^' | '&' | '!' | '(' | ')')
    })
}

fn stage_safe_filter_file(src: &Path, ext: &str, tag: &str) -> Result<(PathBuf, bool), String> {
    if !has_special_filter_chars(src) {
        return Ok((src.to_path_buf(), false));
    }
    let candidates = [
        crate::core::exec::ensure_subdir("tmp_filters"),
        std::env::temp_dir(),
    ];
    for dir in candidates {
        if has_special_filter_chars(&dir) {
            continue;
        }
        if fs::create_dir_all(&dir).is_ok() {
            let staged = dir.join(format!("dory_filter_{tag}.{ext}"));
            if fs::copy(src, &staged).is_ok() {
                return Ok((staged, true));
            }
        }
    }
    Err("No se pudo preparar una ruta segura para subtítulos o perfil de color.".to_string())
}

fn target_dims(aspect: &str, resolution: &str, orig_dims: Option<(u32, u32)>) -> (u32, u32) {
    let even = |v: f64| -> u32 { (((v.round() as u32).max(2)) / 2) * 2 };
    if resolution == "original" {
        if let Some((ow, oh)) = orig_dims.filter(|(w, h)| *w >= 2 && *h >= 2) {
            if aspect == "original" {
                return (even(ow as f64), even(oh as f64));
            }
            let native_short = ow.min(oh).max(240);
            let short = even(native_short as f64);
            return match aspect {
                "9:16" => (short, even(short as f64 * 16.0 / 9.0)),
                "1:1" => (short, short),
                "4:5" => (short, even(short as f64 * 5.0 / 4.0)),
                _ => (even(short as f64 * 16.0 / 9.0), short),
            };
        }
    }
    let short: u32 = match resolution {
        "720p" => 720,
        "2k" | "1440p" => 1440,
        "4k" | "2160p" => 2160,
        _ => 1080,
    };
    match aspect {
        "9:16" => (short, even(short as f64 * 16.0 / 9.0)),
        "1:1" => (short, short),
        "4:5" => (short, even(short as f64 * 5.0 / 4.0)),
        "original" => {
            if let Some((ow, oh)) = orig_dims.filter(|(w, h)| *w >= 2 && *h >= 2) {
                let ratio = ow as f64 / oh as f64;
                if ow >= oh {
                    (even(short as f64 * ratio), short)
                } else {
                    (short, even(short as f64 / ratio))
                }
            } else {
                (even(short as f64 * 16.0 / 9.0), short)
            }
        }
        _ => (even(short as f64 * 16.0 / 9.0), short),
    }
}

fn build_atempo(speed: f64) -> String {
    format!("atempo={:.6}", speed.clamp(0.5, 2.0))
}

pub async fn get_export_encoder_info() -> Result<ExportEncoderInfo, String> {
    crate::core::session::spawn_blocking_in_session(|| {
        let Some(ffmpeg) = find_ffmpeg_bin() else {
            return Ok(ExportEncoderInfo {
                label: "Motor de video no disponible".into(),
                is_hardware: false,
                warning: Some("Instala FFmpeg en tu equipo para poder exportar videos.".into()),
                codecs: vec!["h264".into()],
                hw_hevc: false,
                hw_av1: false,
                has_prores: false,
                has_libx265: false,
                has_svt_av1: false,
            });
        };
        let hw = hw_caps(&ffmpeg);
        let (label, is_hardware, warning) = encoder_diagnostic(&hw);
        Ok(ExportEncoderInfo {
            label,
            is_hardware,
            warning,
            codecs: available_export_codecs(&hw),
            hw_hevc: false,
            hw_av1: false,
            has_prores: hw.has_prores_ks,
            has_libx265: hw.has_libx265,
            has_svt_av1: hw.has_libsvtav1,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn pick_size_target_bitrates(dur: f64, max_size_mb: Option<f64>) -> (u32, u32) {
    let cap_mb = max_size_mb.filter(|v| v.is_finite() && *v >= 2.0).unwrap_or(16.0);
    // Keep ~9% headroom for MP4 container overhead & encoder overshoot
    let target_mb = (cap_mb * 0.90).max(1.8);
    let audio_kbps: u32 = if dur > 420.0 { 64 } else if dur > 240.0 || cap_mb <= 10.5 { 96 } else { 128 };
    let total = ((target_mb * 8.0 * 1024.0) / dur.max(1.0)).round() as u32;
    let max_video = if cap_mb > 25.0 { 8000 } else { 4500 };
    let video_kbps = total.saturating_sub(audio_kbps).clamp(180, max_video);
    (video_kbps, audio_kbps)
}

fn pick_encoder(
    ffmpeg: &str,
    quality: &str,
    dur: f64,
    codec: &str,
    bit_depth: u8,
    target_bitrate_kbps: Option<u32>,
    max_size_mb: Option<f64>,
) -> (&'static str, Vec<String>, &'static str, String) {
    if quality == "whatsapp" {
        let (v, _) = pick_size_target_bitrates(dur, max_size_mb);
        let label_mb = max_size_mb.unwrap_or(16.0).round() as u32;
        return (
            "libx264",
            vec![
                "-c:v".into(), "libx264".into(), "-preset".into(), "medium".into(),
                "-b:v".into(), format!("{v}k"), "-maxrate".into(), format!("{v}k"),
                "-bufsize".into(), format!("{}k", v * 2),
            ],
            "yuv420p",
            format!("H.264 <{label_mb} MB ({v}k)"),
        );
    }
    let hw = hw_caps(ffmpeg);
    select_studio_video_encoder(&hw, codec, quality, bit_depth, target_bitrate_kbps)
}

struct ClipSlice {
    eff_ts: f64,
    eff_dur: f64,
    eff_ss: f64,
    span: f64,
    trim_head: f64,
    trim_tail: f64,
}

fn slice_clip_to_range(c: &StudioClip, out_start: f64, out_end: f64) -> Option<ClipSlice> {
    let is_img = c.kind == "image";
    let speed = c.speed.clamp(0.5, 2.0);
    let cs = c.timeline_start.max(out_start);
    let ce = (c.timeline_start + c.duration).min(out_end);
    let eff_dur = ce - cs;
    if eff_dur < 0.05 {
        return None;
    }
    let trim_head = (cs - c.timeline_start).max(0.0);
    let trim_tail = ((c.timeline_start + c.duration) - ce).max(0.0);
    let span = if is_img { eff_dur } else { eff_dur * speed };
    let eff_ss = if is_img {
        0.0
    } else if c.reversed {
        c.source_start + (c.duration - (trim_head + eff_dur)).max(0.0) * speed
    } else {
        c.source_start + trim_head * speed
    };
    Some(ClipSlice { eff_ts: cs - out_start, eff_dur, eff_ss, span, trim_head, trim_tail })
}

#[derive(Clone, Copy)]
enum StudioExportMode {
    Mp4,
    Gif,
    AudioMp3,
    AudioM4a,
    AudioWav,
    AudioFlac,
    Thumbnail(f64),
}

pub async fn export_studio_project(project: StudioProject) -> Result<StudioExportResult, String> {
    crate::core::session::spawn_blocking_in_session(move || export_studio_sync(project, StudioExportMode::Mp4))
        .await
        .map_err(|e| e.to_string())?
}

pub async fn export_studio_gif(project: StudioProject) -> Result<StudioExportResult, String> {
    crate::core::session::spawn_blocking_in_session(move || export_studio_sync(project, StudioExportMode::Gif))
        .await
        .map_err(|e| e.to_string())?
}

pub async fn export_studio_audio(
    project: StudioProject,
    format: String,
) -> Result<StudioExportResult, String> {
    let mode = match format.as_str() {
        "m4a" => StudioExportMode::AudioM4a,
        "wav" => StudioExportMode::AudioWav,
        "flac" => StudioExportMode::AudioFlac,
        _ => StudioExportMode::AudioMp3,
    };
    crate::core::session::spawn_blocking_in_session(move || export_studio_sync(project, mode))
        .await
        .map_err(|e| e.to_string())?
}

pub async fn export_studio_thumbnail(
    project: StudioProject,
    time_sec: f64,
) -> Result<StudioExportResult, String> {
    crate::core::session::spawn_blocking_in_session(move || {
        export_studio_sync(project, StudioExportMode::Thumbnail(time_sec))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn export_studio_sync(
    p: StudioProject,
    mode: StudioExportMode,
) -> Result<StudioExportResult, String> {
    export_studio_with_progress(p, mode, |pct| {
        crate::state::emit_event("dory-export-progress", pct);
    })
}

fn estimate_export_bytes(p: &StudioProject, mode: StudioExportMode, dur_secs: f64, w: u32, h: u32, fps: f64) -> u64 {
    let opts = p.export_options.clone().unwrap_or_default();
    let d = dur_secs.max(0.5);
    match mode {
        StudioExportMode::Thumbnail(_) => 4 * 1024 * 1024,
        StudioExportMode::AudioWav => ((d * 48_000.0 * 2.0 * 3.0) as u64).max(2 * 1024 * 1024),
        StudioExportMode::AudioFlac => ((d * 900_000.0 / 8.0) as u64).max(2 * 1024 * 1024),
        StudioExportMode::AudioMp3 | StudioExportMode::AudioM4a => {
            let kbps = opts.audio_export_bitrate_kbps.unwrap_or(256).clamp(128, 320) as f64;
            ((d * kbps * 1000.0 / 8.0) as u64).max(1024 * 1024)
        }
        StudioExportMode::Gif => {
            let gd = d.min(20.0);
            ((gd * 1_500_000.0) as u64).max(2 * 1024 * 1024)
        }
        StudioExportMode::Mp4 => {
            if p.quality == "whatsapp" {
                let cap_mb = opts.max_size_mb.filter(|v| v.is_finite() && *v >= 2.0).unwrap_or(16.0);
                return ((cap_mb * 1.15) * 1024.0 * 1024.0) as u64;
            }
            let px_factor = (w as f64 * h as f64) / (1920.0 * 1080.0);
            let fps_factor = (fps / 30.0).clamp(0.75, 2.2);
            let base_kbps = if let Some(manual) = opts.video_bitrate_kbps.filter(|&v| v >= 200) {
                manual as f64
            } else {
                let q_kbps: f64 = match p.quality.as_str() {
                    "master" => 22_000.0,
                    "higher" => 14_000.0,
                    "high" | "original" => 9_500.0,
                    "compact" => 2_400.0,
                    _ => 4_800.0,
                };
                q_kbps * px_factor * fps_factor
            };
            let codec_mult = match opts.codec.as_str() {
                "prores" => 10.0,
                "av1" => 0.65,
                "hevc" => 0.75,
                _ => 1.0,
            };
            let est = (d * ((base_kbps * codec_mult + 256.0) * 1000.0 / 8.0)) as u64;
            // Add small safety headroom, clamped so short clips still check >= 8 MB
            est.saturating_add(4 * 1024 * 1024).max(8 * 1024 * 1024)
        }
    }
}

fn export_studio_with_progress(
    p: StudioProject,
    mode: StudioExportMode,
    on_progress: impl Fn(u32),
) -> Result<StudioExportResult, String> {
    let _job = try_acquire_heavy_job(match mode {
        StudioExportMode::Gif => "exportación de GIF",
        StudioExportMode::AudioMp3 | StudioExportMode::AudioM4a | StudioExportMode::AudioWav | StudioExportMode::AudioFlac => "exportación de audio",
        StudioExportMode::Thumbnail(_) => "captura de miniatura",
        StudioExportMode::Mp4 => "exportación de video",
    })?;
    let opts = p.export_options.clone().unwrap_or_default();
    let ffmpeg = find_ffmpeg_bin().ok_or("FFmpeg no está instalado.")?;
    let hidden_tracks: HashMap<&str, bool> = p.tracks.iter().map(|t| (t.id.as_str(), t.hidden)).collect();
    let any_solo = p.tracks.iter().any(|t| t.solo);
    let muted_tracks: HashMap<&str, bool> = p.tracks.iter().map(|t| (t.id.as_str(), t.muted || (any_solo && !t.solo))).collect();
    let track_vol: HashMap<&str, f64> = p.tracks.iter().map(|t| (t.id.as_str(), t.volume.clamp(0.0, 2.0))).collect();
    let track_rank: HashMap<&str, usize> = p.tracks.iter().enumerate().map(|(i, t)| (t.id.as_str(), p.tracks.len() - i)).collect();

    // Exclude hidden/muted-only clips from automatic export end time so trailing hidden clips never add black tail frames
    let active_total_dur = p.clips.iter()
        .filter(|c| {
            let is_hidden = hidden_tracks.get(c.track_id.as_str()).copied().unwrap_or(false);
            let is_muted_tr = muted_tracks.get(c.track_id.as_str()).copied().unwrap_or(false);
            match c.kind.as_str() {
                "audio" => !c.muted && !is_muted_tr,
                "video" | "image" | "text" | "subtitle" => !is_hidden,
                _ => false,
            }
        })
        .map(|c| c.timeline_start + c.duration)
        .fold(0.0_f64, f64::max);
    let total_dur = if active_total_dur >= 0.2 {
        active_total_dur
    } else {
        p.clips.iter().map(|c| c.timeline_start + c.duration).fold(0.0_f64, f64::max)
    };
    if total_dur < 0.2 {
        return Err("La línea de tiempo está vacía o todas las pistas están ocultas.".to_string());
    }

    let (out_start, out_end) = match mode {
        StudioExportMode::Thumbnail(t) => {
            let safe_t = t.clamp(0.0, (total_dur - 0.1).max(0.0));
            (safe_t, (safe_t + 0.25).min(total_dur.max(0.25)))
        }
        StudioExportMode::Gif => {
            let s = p.range_in.unwrap_or(0.0).clamp(0.0, (total_dur - 0.2).max(0.0));
            let raw_e = p.range_out.unwrap_or(total_dur).clamp(s + 0.2, total_dur);
            (s, raw_e.min(s + 20.0))
        }
        _ => {
            let s = p.range_in.unwrap_or(0.0).clamp(0.0, (total_dur - 0.2).max(0.0));
            let e = p.range_out.unwrap_or(total_dur).clamp(s + 0.2, total_dur);
            (s, e)
        }
    };
    let out_dur = (out_end - out_start).max(0.2);

    let has_v1_clips = p.clips.iter().any(|c| {
        c.track_id == "v1"
            && matches!(c.kind.as_str(), "video" | "image")
            && !hidden_tracks.get(c.track_id.as_str()).copied().unwrap_or(false)
    });
    let base_track_id: Option<&str> = if has_v1_clips {
        Some("v1")
    } else {
        p.clips.iter()
            .find(|c| {
                matches!(c.kind.as_str(), "video" | "image")
                    && !hidden_tracks.get(c.track_id.as_str()).copied().unwrap_or(false)
            })
            .map(|c| c.track_id.as_str())
    };

    // Pick base clip overlapping [out_start, out_end] so native dims/fps/color match the exported range
    let base_ref_clip: Option<&StudioClip> = p
        .clips
        .iter()
        .find(|c| {
            base_track_id == Some(c.track_id.as_str())
                && matches!(c.kind.as_str(), "video" | "image")
                && !hidden_tracks.get(c.track_id.as_str()).copied().unwrap_or(false)
                && c.timeline_start + c.duration > out_start
                && c.timeline_start < out_end
        })
        .or_else(|| {
            p.clips.iter().find(|c| {
                base_track_id == Some(c.track_id.as_str())
                    && matches!(c.kind.as_str(), "video" | "image")
                    && !hidden_tracks.get(c.track_id.as_str()).copied().unwrap_or(false)
            })
        });

    let first_v1_dims = base_ref_clip.and_then(effective_clip_dims);
    let source_fps = base_ref_clip
        .and_then(|c| c.source_fps)
        .filter(|&f| f.is_finite() && (12.0..=120.0).contains(&f));
    let source_v_kbps = base_ref_clip
        .and_then(|c| c.source_video_bitrate_kbps)
        .filter(|&b| b >= 100);
    let source_sr = base_ref_clip
        .and_then(|c| c.source_sample_rate)
        .filter(|&sr| matches!(sr, 44100 | 48000 | 96000));
    let target_sr: u32 = match opts.audio_sample_rate {
        Some(44100) => 44100,
        Some(48000) => 48000,
        Some(96000) => 96000,
        _ => source_sr.unwrap_or(48000),
    };

    let gif_fps = opts.gif_fps.unwrap_or(15).clamp(6, 24);
    let gif_width = opts.gif_width.unwrap_or(540).clamp(240, 1080);
    let gif_hq = opts.gif_quality.as_deref() == Some("high");

    let fps_f64: f64 = match mode {
        StudioExportMode::Gif => gif_fps as f64,
        _ => {
            if p.fps_mode == "original" {
                source_fps.unwrap_or_else(|| p.fps.clamp(12.0, 120.0))
            } else if p.fps.is_finite() && p.fps >= 12.0 {
                p.fps.clamp(12.0, 120.0)
            } else {
                source_fps.unwrap_or(30.0)
            }
        }
    };
    let fps_str = format_fps(fps_f64);

    let (w, h) = match mode {
        StudioExportMode::Gif => {
            let (rw, rh) = target_dims(&p.aspect, "original", first_v1_dims);
            let max_dim = rw.max(rh) as f64;
            let scale = (gif_width as f64 / max_dim).min(1.0);
            let even = |v: f64| -> u32 { (((v.round() as u32).max(2)) / 2) * 2 };
            (even(rw as f64 * scale), even(rh as f64 * scale))
        }
        _ => target_dims(&p.aspect, &p.resolution, first_v1_dims),
    };
    if let Some(sid) = crate::core::session::current_sid() {
        let est_bytes = estimate_export_bytes(&p, mode, out_dur, w, h, fps_f64);
        crate::core::session::check_storage_budget(&sid, est_bytes)
            .map_err(|(_, msg)| msg)?;
    }
    let is_upscaling = first_v1_dims.is_some_and(|(ow, oh)| w > ow + 16 || h > oh + 16);

    // Refuse to silently drop missing clips during export — fail clearly so users notice!
    for c in &p.clips {
        let is_hidden = hidden_tracks.get(c.track_id.as_str()).copied().unwrap_or(false);
        let is_muted_tr = muted_tracks.get(c.track_id.as_str()).copied().unwrap_or(false);
        let in_range = c.timeline_start + c.duration > out_start && c.timeline_start < out_end;
        if !in_range || c.src.trim().is_empty() {
            continue;
        }
        let needed_visual = matches!(c.kind.as_str(), "video" | "image") && !is_hidden && !matches!(mode, StudioExportMode::AudioMp3 | StudioExportMode::AudioM4a | StudioExportMode::AudioWav | StudioExportMode::AudioFlac);
        let needed_audio = (c.kind == "audio" || (c.kind == "video" && c.has_embedded_audio)) && !c.muted && !is_muted_tr && !(c.kind == "video" && is_hidden) && !matches!(mode, StudioExportMode::Gif | StudioExportMode::Thumbnail(_));
        if (needed_visual || needed_audio) && !Path::new(&c.src).exists() {
            return Err(format!(
                "Falta el archivo del clip '{}'. Vuelve a subirlo o elimínalo de la línea de tiempo antes de exportar.",
                c.name
            ));
        }
        if needed_visual {
            if let Some(mp) = c.bg_mask_path.as_deref().filter(|s| !s.trim().is_empty()) {
                if !Path::new(mp).exists() {
                    return Err(format!(
                        "Falta el recorte de fondo del clip '{}'. Vuelve a ejecutar «Quitar fondo» o restaura el fondo antes de exportar.",
                        c.name
                    ));
                }
            }
        }
    }
    if !matches!(mode, StudioExportMode::AudioMp3 | StudioExportMode::AudioM4a | StudioExportMode::AudioWav | StudioExportMode::AudioFlac) {
        if let Some(wm) = p.watermark.as_ref().filter(|w| w.enabled && !w.path.trim().is_empty()) {
            if !Path::new(&wm.path).exists() {
                return Err("Falta el archivo de la marca de agua. Vuelve a subirla o desactívala antes de exportar.".to_string());
            }
        }
    }

    let mut visual_clips: Vec<&StudioClip> = p.clips.iter().filter(|c| {
        matches!(c.kind.as_str(), "video" | "image")
            && !hidden_tracks.get(c.track_id.as_str()).copied().unwrap_or(false)
            && !c.src.is_empty()
            && c.timeline_start + c.duration > out_start
            && c.timeline_start < out_end
            && Path::new(&c.src).exists()
    }).collect();
    visual_clips.sort_by(|a, b| {
        let ra = if base_track_id == Some(a.track_id.as_str()) { 0usize } else { track_rank.get(a.track_id.as_str()).copied().unwrap_or(1) + 1 };
        let rb = if base_track_id == Some(b.track_id.as_str()) { 0usize } else { track_rank.get(b.track_id.as_str()).copied().unwrap_or(1) + 1 };
        ra.cmp(&rb).then_with(|| a.timeline_start.partial_cmp(&b.timeline_start).unwrap_or(std::cmp::Ordering::Equal))
    });

    // For seamless cross-dissolve / slide / zoom cuts, hold the outgoing clip's final frame underneath the incoming clip
    let mut tail_hold_secs: HashMap<String, f64> = HashMap::new();
    for pair in visual_clips.windows(2) {
        let prev = pair[0];
        let next = pair[1];
        if prev.track_id != next.track_id { continue; }
        let gap = next.timeline_start - (prev.timeline_start + prev.duration);
        if gap.abs() > 0.15 { continue; }
        let is_overlap = matches!(
            next.transition_in.as_str(),
            "dissolve" | "slideleft" | "slideright" | "slideup" | "zoom"
        );
        if !is_overlap { continue; }
        if let Some(next_sl) = slice_clip_to_range(next, out_start, out_end) {
            if next_sl.trim_head > 0.05 { continue; }
            let hold = next.transition_dur.clamp(0.15, (next_sl.eff_dur * 0.85).max(0.2));
            tail_hold_secs.insert(prev.id.clone(), hold.min((out_end - (prev.timeline_start + prev.duration)).max(0.0)));
        }
    }

    let audio_clips: Vec<&StudioClip> = p.clips.iter().filter(|c| {
        !c.muted
            && !muted_tracks.get(c.track_id.as_str()).copied().unwrap_or(false)
            && !(c.kind == "video" && hidden_tracks.get(c.track_id.as_str()).copied().unwrap_or(false))
            && !c.src.is_empty()
            && c.timeline_start + c.duration > out_start
            && c.timeline_start < out_end
            && Path::new(&c.src).exists()
            && (c.kind == "audio" || (c.kind == "video" && c.has_embedded_audio))
    }).collect();

    for c in visual_clips.iter().chain(audio_clips.iter()) {
        if c.reversed {
            if let Some(sl) = slice_clip_to_range(c, out_start, out_end) {
                if sl.span > MAX_REVERSED_SECS {
                    return Err(format!(
                        "El clip '{}' en reversa dura {:.1}s (máx. {}s para cuidar la memoria). Divídelo en tramos más cortos.",
                        c.name, sl.span, MAX_REVERSED_SECS as u32
                    ));
                }
            }
        }
    }

    let sub_clips: Vec<&StudioClip> = p.clips.iter().filter(|c| {
        c.kind == "subtitle"
            && !hidden_tracks.get(c.track_id.as_str()).copied().unwrap_or(false)
    }).collect();
    let text_clips: Vec<&StudioClip> = p.clips.iter().filter(|c| {
        c.kind == "text" && !hidden_tracks.get(c.track_id.as_str()).copied().unwrap_or(false)
    }).collect();

    let stamp = unique_stamp();
    let default_stem = sanitize_filename_stem(p.name.as_deref().unwrap_or("Dory_Studio"), "Dory_Studio");
    let proj_stem = opts
        .file_stem
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| sanitize_filename_stem(s, &default_stem))
        .unwrap_or(default_stem);
    let aspect_tag = p.aspect.replace(':', "x");
    let out_dir = opts
        .output_dir
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .filter(|d| d.is_dir() || fs::create_dir_all(d).is_ok())
        .unwrap_or_else(exports_dir);

    let effective_codec_req = match opts.codec.as_str() {
        "hevc" | "av1" | "prores" | "copy" => opts.codec.as_str(),
        _ => "h264",
    };
    let effective_ext = match mode {
        StudioExportMode::Gif => "gif",
        StudioExportMode::AudioMp3 => "mp3",
        StudioExportMode::AudioM4a => "m4a",
        StudioExportMode::AudioWav => "wav",
        StudioExportMode::AudioFlac => "flac",
        StudioExportMode::Thumbnail(_) => "png",
        StudioExportMode::Mp4 => {
            if effective_codec_req == "prores" {
                "mov"
            } else {
                match opts.container.as_str() {
                    "mkv" => "mkv",
                    "mov" => "mov",
                    _ => "mp4",
                }
            }
        }
    };
    let res_tag = if p.resolution == "original" {
        format!("{w}x{h}")
    } else {
        p.resolution.to_uppercase()
    };
    let out_path = match mode {
        StudioExportMode::Gif => unique_output_path(&out_dir, &format!("{proj_stem}_{aspect_tag}_GIF_{stamp}"), effective_ext),
        StudioExportMode::AudioMp3 | StudioExportMode::AudioM4a | StudioExportMode::AudioWav | StudioExportMode::AudioFlac => {
            unique_output_path(&out_dir, &format!("{proj_stem}_Audio_{stamp}"), effective_ext)
        }
        StudioExportMode::Thumbnail(_) => unique_output_path(&out_dir, &format!("{proj_stem}_{aspect_tag}_Portada_{stamp}"), effective_ext),
        StudioExportMode::Mp4 => unique_output_path(&out_dir, &format!("{proj_stem}_{aspect_tag}_{res_tag}_{stamp}"), effective_ext),
    };
    let is_audio_only = matches!(
        mode,
        StudioExportMode::AudioMp3 | StudioExportMode::AudioM4a | StudioExportMode::AudioWav | StudioExportMode::AudioFlac
    );
    if is_audio_only && audio_clips.is_empty() {
        return Err("No hay clips de audio audibles dentro del rango seleccionado.".to_string());
    }

    // Fast lossless stream-copy path when user chose "copy" and no edits require re-encoding
    if matches!(mode, StudioExportMode::Mp4) {
        if let Some((src_file, ss, dur)) = can_stream_copy(&p, &opts, &visual_clips, &audio_clips, &sub_clips, &text_clips, out_start, out_end) {
            let mut cp_args = vec!["-y".into(), "-hide_banner".into(), "-loglevel".into(), "error".into()];
            if ss > 0.001 {
                cp_args.extend(["-ss".into(), format!("{ss:.3}")]);
            }
            cp_args.extend(["-t".into(), format!("{dur:.3}"), "-i".into(), src_file]);
            cp_args.extend(["-c".into(), "copy".into(), "-avoid_negative_ts".into(), "make_zero".into()]);
            if matches!(effective_ext, "mp4" | "mov") {
                cp_args.extend(["-movflags".into(), "+faststart".into()]);
            }
            cp_args.push(out_path.to_string_lossy().to_string());
            let child = low_priority_command(&ffmpeg)
                .args(&cp_args)
                .stdout(Stdio::null())
                .stderr(Stdio::piped())
                .spawn()
                .map_err(|e| format!("Error iniciando copia directa: {e}"))?;
            if !set_active_pid(child.id()) {
                let _ = child.wait_with_output();
                let _ = fs::remove_file(&out_path);
                return Err("Exportación cancelada.".to_string());
            }
            let output = child.wait_with_output().map_err(|e| e.to_string())?;
            clear_active_pid();
            if is_cancelled() {
                let _ = fs::remove_file(&out_path);
                return Err("Exportación cancelada.".to_string());
            }
            if output.status.success() && out_path.exists() {
                on_progress(100u32);
                let size_bytes = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
                return Ok(StudioExportResult {
                    name: out_path.file_name().and_then(|n| n.to_str()).unwrap_or("studio.mp4").to_string(),
                    path: out_path.to_string_lossy().to_string(),
                    size_bytes,
                    duration_seconds: dur,
                    codec_label: Some("Copia directa (sin recodificar)".into()),
                    width: Some(w),
                    height: Some(h),
                    fps: Some(fps_f64),
                });
            }
            let _ = fs::remove_file(&out_path);
            // Fall through to master re-encode if container doesn't support direct stream copy
        }
    }

    let mut temp_files = TempFilesGuard(Vec::new());
    let mut ass_path: Option<PathBuf> = None;
    if !is_audio_only && (!sub_clips.is_empty() || !text_clips.is_empty()) {
        let raw_ap = studio_cache_dir().join(format!("sub_{stamp}.ass"));
        write_studio_ass(&raw_ap, w, h, &p.subtitle_style, &sub_clips, &text_clips, out_start, out_end)?;
        let (safe_ap, staged) = stage_safe_filter_file(&raw_ap, "ass", &format!("ass_{stamp}"))?;
        temp_files.push(raw_ap);
        if staged { temp_files.push(safe_ap.clone()); }
        ass_path = Some(safe_ap);
    }

    let mut chapters_meta_path: Option<PathBuf> = None;
    if matches!(mode, StudioExportMode::Mp4) && opts.include_chapters && !p.chapters.is_empty() {
        let meta_p = studio_cache_dir().join(format!("chapters_{stamp}.ffmeta"));
        if write_chapters_ffmetadata(&meta_p, &p, out_start, out_end)? {
            temp_files.push(meta_p.clone());
            chapters_meta_path = Some(meta_p);
        }
    }

    let lut_staged: Option<PathBuf> = if is_audio_only {
        None
    } else {
        match p.lut_path.as_deref().filter(|lp| !lp.is_empty() && Path::new(lp).exists()) {
            Some(lp) => {
                let (safe_lp, staged) = stage_safe_filter_file(Path::new(lp), "cube", &format!("lut_{stamp}"))?;
                if staged { temp_files.push(safe_lp.clone()); }
                Some(safe_lp)
            }
            None => None,
        }
    };

    let mut args: Vec<String> = vec![
        "-y".into(), "-hide_banner".into(), "-loglevel".into(), "error".into(),
        "-progress".into(), "pipe:1".into(), "-nostats".into(),
    ];
    let mut next_idx = 0usize;
    if !is_audio_only {
        args.extend([
            "-f".into(), "lavfi".into(),
            "-i".into(), format!("color=c=black:s={w}x{h}:r={fps_str}:d={out_dur:.3}"),
        ]);
        next_idx = 1;
    }
    let chapters_input_idx: Option<usize> = if let Some(ref mp) = chapters_meta_path {
        args.extend(["-i".into(), mp.to_string_lossy().to_string()]);
        let idx = next_idx;
        next_idx += 1;
        Some(idx)
    } else {
        None
    };

    let mut clip_inputs: HashMap<String, usize> = HashMap::new();
    let mut add_clip_input = |clip_id: &str, src: &str, is_img: bool, ss: f64, span: f64| -> usize {
        if let Some(&existing) = clip_inputs.get(clip_id) {
            return existing;
        }
        let idx = next_idx;
        next_idx += 1;
        if is_img {
            args.extend(["-loop".into(), "1".into(), "-t".into(), format!("{:.3}", span.max(0.25)), "-i".into(), src.to_string()]);
        } else {
            if ss > 0.001 {
                args.extend(["-ss".into(), format!("{ss:.3}")]);
            }
            args.extend(["-t".into(), format!("{:.3}", span.max(0.1)), "-i".into(), src.to_string()]);
        }
        clip_inputs.insert(clip_id.to_string(), idx);
        idx
    };

    let mut fc: Vec<String> = Vec::new();
    let mut last_v = "[0:v]".to_string();
    let use_per_clip_color = visual_clips.iter().any(|c| has_clip_color_adjust(c));

    for (i, c) in visual_clips.iter().enumerate() {
        if is_audio_only { break; }
        let Some(sl) = slice_clip_to_range(c, out_start, out_end) else { continue };
        let is_img = c.kind == "image";
        let speed = c.speed.clamp(0.5, 2.0);
        let eff_src = if is_img {
            c.bg_mask_path.as_deref().filter(|p| !p.is_empty() && Path::new(p).exists()).unwrap_or(&c.src)
        } else {
            &c.src
        };
        let in_idx = add_clip_input(&c.id, eff_src, is_img, sl.eff_ss, sl.span);
        let ts = sl.eff_ts;
        let hold_ext = tail_hold_secs.get(&c.id).copied().unwrap_or(0.0);
        let te = (ts + sl.eff_dur + hold_ext).min(out_dur + 0.05);
        let pre_lbl = format!("vpre{i}");
        let lbl = format!("vclip{i}");
        let out_lbl = format!("vcomp{i}");
        let is_overlay = base_track_id != Some(c.track_id.as_str());
        let has_custom_transform = (c.scale - 1.0).abs() > 0.005
            || (c.pos_x - 50.0).abs() > 0.1
            || (c.pos_y - 50.0).abs() > 0.1;
        let has_transform_kf = has_kf(&c.keyframes, "posX")
            || has_kf(&c.keyframes, "posY")
            || has_kf(&c.keyframes, "scale");
        let needs_alpha_motion = c.motion != "none"
            && (p.fit_mode == "blur"
                || (!c.mask.is_empty() && c.mask != "none")
                || c.chroma_enabled
                || c.bg_mask_path.as_deref().is_some_and(|s| !s.is_empty()));
        // Route motion clips needing alpha through free-transform scale+overlay so zoompan never strips alpha (E-6)
        let use_free_transform = is_overlay || has_custom_transform || has_transform_kf || needs_alpha_motion;

        let slow_smooth = if !is_img && speed < 0.85 && !matches!(mode, StudioExportMode::Thumbnail(_) | StudioExportMode::Gif) {
            // Optical-flow MCI is ~10x slower on CPU; reserve it for master <= 1080p and use fast frame blending otherwise
            if !c.reversed && w.max(h) <= 1920 && p.quality == "master" {
                format!(",minterpolate=fps={fps_str}:mi_mode=mci:mc_mode=aobmc:vsbmc=1")
            } else {
                format!(",minterpolate=fps={fps_str}:mi_mode=blend")
            }
        } else {
            String::new()
        };
        let mut chain = if is_img {
            format!("[{in_idx}:v]setpts=PTS-STARTPTS")
        } else {
            format!("[{in_idx}:v]setpts=(PTS-STARTPTS)/{speed:.6}{slow_smooth}")
        };
        if let Some(cf) = crop_filter_for(c) { chain.push(','); chain.push_str(&cf); }
        if !is_img && c.stabilize {
            chain.push_str(",deshake");
        }
        let gf = geom_filter_for(c);
        if !gf.is_empty() { chain.push(','); chain.push_str(&gf); }
        if !is_img && c.reversed {
            let rev_pix = if opts.bit_depth == 10
                || base_ref_clip
                    .and_then(|rc| rc.source_pix_fmt.as_deref())
                    .is_some_and(|pf| pf.contains("10le") || pf.contains("10be") || pf.contains("p010"))
            {
                "yuv420p10le"
            } else {
                "yuv420p"
            };
            let is_10bit = rev_pix == "yuv420p10le";
            let (rev_w, rev_h) = capped_reverse_dims(w, h, fps_f64, sl.span, is_10bit)?;
            // Apply crop/rotation BEFORE limiting size & reversing so portrait/rotated videos are never squashed
            chain.push_str(&format!(",fps={fps_str},scale='min(iw,{rev_w})':'min(ih,{rev_h})':force_original_aspect_ratio=decrease:flags=lanczos,format={rev_pix},reverse,setpts=PTS-STARTPTS"));
        }
        if let Some(ck) = chroma_filter_for(c) { chain.push(','); chain.push_str(&ck); }

        let (bg_expr, bg_is_label) = if !is_img {
            if let Some(mp) = c.bg_mask_path.as_deref().filter(|p| !p.is_empty() && Path::new(p).exists()) {
                let m_id = format!("{}__bgmask", c.id);
                let mask_origin = c.bg_mask_source_start.unwrap_or(c.source_start);
                if sl.eff_ss + 0.05 < mask_origin {
                    return Err("El recorte de fondo quedó desfasado porque ampliaste el inicio del clip. Actualízalo antes de exportar.".to_string());
                }
                if let Some(m_dur) = c.bg_mask_source_duration {
                    if sl.eff_ss + sl.span > mask_origin + m_dur + 0.05 {
                        return Err("El recorte de fondo quedó desfasado porque ampliaste el final del clip. Actualízalo antes de exportar.".to_string());
                    }
                }
                let mask_ss = (sl.eff_ss - mask_origin).max(0.0);
                let m_idx = add_clip_input(&m_id, mp, false, mask_ss, sl.span);
                let mask_slow_smooth = if !slow_smooth.is_empty() {
                    format!(",minterpolate=fps={fps_str}:mi_mode=blend")
                } else {
                    String::new()
                };
                let mut m_chain = format!("[{m_idx}:v]setpts=(PTS-STARTPTS)/{speed:.6}{mask_slow_smooth}");
                if let Some(cf) = crop_filter_for(c) { m_chain.push(','); m_chain.push_str(&cf); }
                let gf_m = geom_filter_for(c);
                if !gf_m.is_empty() { m_chain.push(','); m_chain.push_str(&gf_m); }
                if c.reversed {
                    m_chain.push_str(&format!(",fps={fps_str},scale='min(iw,{w})':'min(ih,{h})':force_original_aspect_ratio=decrease:flags=bilinear,format=gray,reverse,setpts=PTS-STARTPTS"));
                } else {
                    m_chain.push_str(",format=gray");
                }
                let bg_c = format!("bgc{i}");
                let bg_r = format!("bgr{i}");
                let bg_m = format!("bgm{i}");
                let bg_ms = format!("bgms{i}");
                let bg_out = format!("bgo{i}");
                fc.push(format!("{chain},format=yuva420p,split=2[{bg_c}][{bg_r}]"));
                fc.push(format!("{m_chain}[{bg_m}]"));
                fc.push(scale_to_ref_expr(&bg_m, &bg_r, &bg_ms, "bilinear"));
                fc.push(format!("[{bg_c}][{bg_ms}]alphamerge[{bg_out}]"));
                (bg_out, true)
            } else {
                (chain, false)
            }
        } else {
            (chain, false)
        };

        let (src_expr, src_is_label) = if !c.mask.is_empty() && c.mask != "none" {
            let mask_in = if bg_is_label {
                bg_expr.clone()
            } else {
                fc.push(format!("{bg_expr}[{pre_lbl}]"));
                pre_lbl.clone()
            };
            let m_lbl = format!("vmask{i}");
            if push_mask_stage(&mut fc, &mask_in, &m_lbl, &c.mask, i) {
                (m_lbl, true)
            } else {
                (mask_in, true)
            }
        } else {
            (bg_expr, bg_is_label)
        };

        let mut tail_parts: Vec<String> = Vec::new();
        if use_per_clip_color {
            tail_parts.push(effective_clip_color_eq(&p, c, lut_staged.as_deref()));
        }
        if hold_ext > 0.02 {
            tail_parts.push(format!("tpad=stop_mode=clone:stop_duration={hold_ext:.3}"));
        }
        if !use_free_transform {
            if let Some(mf) = motion_filter_for(c, w, h, fps_f64, &fps_str, c.duration, sl.trim_head, &p.fit_mode) {
                tail_parts.push(mf);
            }
        }
        tail_parts.push(format!("setpts=PTS-STARTPTS+{ts:.3}/TB"));
        let src_with_tail = if src_is_label {
            format!("[{src_expr}]{}", tail_parts.join(","))
        } else {
            format!("{src_expr},{}", tail_parts.join(","))
        };

        let kf_off = ts - sl.trim_head;
        let op_pts: Vec<(f64, f64)> = {
            let mut v: Vec<(f64, f64)> = c.keyframes.iter()
                .filter(|k| k.prop == "opacity" && k.time.is_finite() && k.value.is_finite())
                .map(|k| (k.time + kf_off, k.value.clamp(0.0, 1.0)))
                .collect();
            v.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
            v
        };
        // Only use FFmpeg fade fast-path when all knots are at/after ts; trimmed heads fall through to exact keyframe expr (E-2)
        let op_untrimmed_head = op_pts.iter().all(|(t, _)| *t >= ts - 0.005);
        let alpha_stage = if op_pts.len() == 1 {
            format!(",format=yuva420p,colorchannelmixer=aa={:.2}", op_pts[0].1)
        } else if op_untrimmed_head && op_pts.len() == 2 && op_pts[0].1 <= 0.02 && op_pts[1].1 >= 0.98 && op_pts[1].0 > op_pts[0].0 + 0.02 {
            // Fast native C fade filter instead of per-pixel CPU geq expression interpreter
            format!(",format=yuva420p,fade=t=in:st={:.3}:d={:.3}:alpha=1", op_pts[0].0.max(0.0), (op_pts[1].0 - op_pts[0].0).max(0.05))
        } else if op_untrimmed_head && op_pts.len() == 2 && op_pts[0].1 >= 0.98 && op_pts[1].1 <= 0.02 && op_pts[1].0 > op_pts[0].0 + 0.02 {
            format!(",format=yuva420p,fade=t=out:st={:.3}:d={:.3}:alpha=1", op_pts[0].0.max(0.0), (op_pts[1].0 - op_pts[0].0).max(0.05))
        } else if op_untrimmed_head
            && op_pts.len() == 3
            && op_pts[0].1 <= 0.02
            && op_pts[1].1 >= 0.98
            && op_pts[2].1 <= 0.02
            && op_pts[1].0 > op_pts[0].0 + 0.02
            && op_pts[2].0 > op_pts[1].0 + 0.02
        {
            format!(
                ",format=yuva420p,fade=t=in:st={:.3}:d={:.3}:alpha=1,fade=t=out:st={:.3}:d={:.3}:alpha=1",
                op_pts[0].0.max(0.0),
                (op_pts[1].0 - op_pts[0].0).max(0.05),
                op_pts[1].0.max(0.0),
                (op_pts[2].0 - op_pts[1].0).max(0.05),
            )
        } else if op_untrimmed_head
            && op_pts.len() == 4
            && op_pts[0].1 <= 0.02
            && op_pts[1].1 >= 0.98
            && op_pts[2].1 >= 0.98
            && op_pts[3].1 <= 0.02
            && op_pts[1].0 > op_pts[0].0 + 0.02
            && op_pts[2].0 >= op_pts[1].0
            && op_pts[3].0 > op_pts[2].0 + 0.02
        {
            format!(
                ",format=yuva420p,fade=t=in:st={:.3}:d={:.3}:alpha=1,fade=t=out:st={:.3}:d={:.3}:alpha=1",
                op_pts[0].0.max(0.0),
                (op_pts[1].0 - op_pts[0].0).max(0.05),
                op_pts[2].0.max(0.0),
                (op_pts[3].0 - op_pts[2].0).max(0.05),
            )
        } else if let Some(op_expr) = build_keyframe_expr(&c.keyframes, "opacity", kf_off, "T", 0.0, 1.0) {
            format!(",format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='alpha(X,Y)*({op_expr})'")
        } else if c.opacity < 0.995 {
            format!(",format=yuva420p,colorchannelmixer=aa={:.2}", c.opacity.clamp(0.0, 1.0))
        } else {
            String::new()
        };

        // Floor start / ceil end to 1 ms so contiguous cuts never drop a 1-frame black gap from rounding (E-9)
        let ts_en = (ts * 1000.0).floor() / 1000.0;
        let te_en = (te * 1000.0).ceil() / 1000.0;

        if use_free_transform {
            let free_mot = free_motion_exprs(c, ts, c.duration, sl.trim_head);
            let raw_pos_x = build_keyframe_expr(&c.keyframes, "posX", kf_off, "t", -150.0, 250.0)
                .map(|e| format!("W*({e})/100-w/2"))
                .unwrap_or_else(|| format!("W*{:.4}-w/2", c.pos_x.clamp(-150.0, 250.0) / 100.0));
            let pos_x_expr = match free_mot.as_ref().and_then(|m| m.1.as_deref()) {
                Some(dx) => format!("({raw_pos_x})+{dx}"),
                None => raw_pos_x,
            };
            let pos_y_expr = build_keyframe_expr(&c.keyframes, "posY", kf_off, "t", -150.0, 250.0)
                .map(|e| format!("H*({e})/100-h/2"))
                .unwrap_or_else(|| format!("H*{:.4}-h/2", c.pos_y.clamp(-150.0, 250.0) / 100.0));
            let (tf, ox, oy) = transition_spec(c, ts, &pos_x_expr, &pos_y_expr, sl.eff_dur, sl.trim_head);
            let scale_changes_per_frame = free_mot.is_some()
                || has_kf(&c.keyframes, "scale")
                || c.transition_in == "zoom";
            let eval_opt = if scale_changes_per_frame || ox.contains('t') || oy.contains('t') || ox.contains('T') || oy.contains('T') {
                ":eval=frame"
            } else {
                ""
            };
            // Bicubic is ~1.5x faster than Lanczos for per-frame animated scaling with near-identical visual sharpness
            let dyn_flags = if p.quality == "master" { "lanczos" } else { "bicubic" };
            let scale_stage = if let Some((mot_s, _)) = free_mot.as_ref() {
                let base_s = build_keyframe_expr(&c.keyframes, "scale", kf_off, "t", 0.15, 3.5)
                    .unwrap_or_else(|| format!("{:.4}", c.scale.clamp(0.15, 3.5)));
                format!(",scale=w='max(32,trunc(min({w}*({base_s})*({mot_s}),{h}*({base_s})*({mot_s})*a)/2)*2)':h='max(32,trunc(ow/a/2)*2)':eval=frame:flags={dyn_flags}")
            } else if let Some(s_expr) = build_keyframe_expr(&c.keyframes, "scale", kf_off, "t", 0.15, 3.5) {
                format!(",scale=w='max(32,trunc(min({w}*({s_expr}),{h}*({s_expr})*a)/2)*2)':h='max(32,trunc(ow/a/2)*2)':eval=frame:flags={dyn_flags}")
            } else {
                let sc = c.scale.clamp(0.15, 3.5);
                let sw = (((w as f64) * sc).round() as u32).max(32);
                let sh = (((h as f64) * sc).round() as u32).max(32);
                format!(",scale={}:{}:force_original_aspect_ratio=decrease:flags=lanczos", sw - (sw % 2), sh - (sh % 2))
            };
            let is_base_blur = !is_overlay && p.fit_mode == "blur" && p.aspect != "original";
            if is_base_blur {
                let bw = (((w / 6).max(64)) / 2) * 2;
                let bh = (((h / 6).max(64)) / 2) * 2;
                let bg_tf = if c.transition_in == "zoom" { "" } else { tf.as_str() };
                fc.push(format!("{src_with_tail},split=2[b{i}][f{i}]"));
                fc.push(format!("[b{i}]scale={bw}:{bh}:force_original_aspect_ratio=increase,crop={bw}:{bh},boxblur=6:1,scale={w}:{h}:flags=bilinear{alpha_stage}{bg_tf}[bb{i}]"));
                fc.push(format!("[f{i}]{}{alpha_stage}{tf}[{lbl}]", scale_stage.trim_start_matches(',')));
                fc.push(format!("{last_v}[bb{i}]overlay=0:0:enable='between(t,{ts_en:.3},{te_en:.3})':eof_action=pass[vbg{i}]"));
                fc.push(format!("[vbg{i}][{lbl}]overlay=x='{ox}':y='{oy}':enable='between(t,{ts_en:.3},{te_en:.3})':eof_action=pass{eval_opt}[{out_lbl}]"));
            } else {
                fc.push(format!("{src_with_tail}{scale_stage}{alpha_stage}{tf}[{lbl}]"));
                fc.push(format!("{last_v}[{lbl}]overlay=x='{ox}':y='{oy}':enable='between(t,{ts_en:.3},{te_en:.3})':eof_action=pass{eval_opt}[{out_lbl}]"));
            }
        } else {
            let (tf, ox, oy) = transition_spec(c, ts, "(W-w)/2", "(H-h)/2", sl.eff_dur, sl.trim_head);
            let eval_opt = if c.transition_in == "zoom" || ox.contains('t') || oy.contains('t') || ox.contains('T') || oy.contains('T') {
                ":eval=frame"
            } else {
                ""
            };
            if p.fit_mode == "cover" {
                fc.push(format!("{src_with_tail},scale={w}:{h}:force_original_aspect_ratio=increase:flags=lanczos,crop={w}:{h}{alpha_stage}{tf}[{lbl}]"));
            } else if p.fit_mode == "blur" {
                let bw = (((w / 6).max(64)) / 2) * 2;
                let bh = (((h / 6).max(64)) / 2) * 2;
                fc.push(format!("{src_with_tail},split=2[b{i}][f{i}]"));
                fc.push(format!("[b{i}]scale={bw}:{bh}:force_original_aspect_ratio=increase,crop={bw}:{bh},boxblur=6:1,scale={w}:{h}:flags=bilinear[bb{i}]"));
                fc.push(format!("[f{i}]scale={w}:{h}:force_original_aspect_ratio=decrease:flags=lanczos[ff{i}]"));
                fc.push(format!("[bb{i}][ff{i}]overlay=(W-w)/2:(H-h)/2{alpha_stage}{tf}[{lbl}]"));
            } else {
                fc.push(format!("{src_with_tail},scale={w}:{h}:force_original_aspect_ratio=decrease:flags=lanczos,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=black{alpha_stage}{tf}[{lbl}]"));
            }
            // Only evaluate overlay coordinates per-frame when expressions reference time
            fc.push(format!("{last_v}[{lbl}]overlay=x='{ox}':y='{oy}':enable='between(t,{ts_en:.3},{te_en:.3})':eof_action=pass{eval_opt}[{out_lbl}]"));
        }
        last_v = format!("[{out_lbl}]");
    }

    let mut cur_v = "vsub_base".to_string();
    if !is_audio_only {
        let pre_priv = "vpre_priv".to_string();
        if use_per_clip_color {
            if let Some(pc) = post_color_only(&p) {
                fc.push(format!("{last_v}{pc}[{pre_priv}]"));
            } else {
                fc.push(format!("{last_v}null[{pre_priv}]"));
            }
        } else {
            fc.push(format!("{last_v}{}[{pre_priv}]", color_eq(&p, lut_staged.as_deref())));
        }
        let after_priv = push_blur_regions_stage(&mut fc, &pre_priv, &p, w, h, out_start, out_end);
        let post_lbl = format!("[{after_priv}]");
        let mut post_v: Vec<String> = Vec::new();
        if let Some(ref ap) = ass_path {
            post_v.push(format!("ass='{}'", escape_filter_path(ap)));
        }
        // Composite crisp color emoji PNG sprites & watermark for BOTH MP4/Thumbnail and GIF exports
        if post_v.is_empty() {
            fc.push(format!("{post_lbl}null[{cur_v}]"));
        } else {
            fc.push(format!("{post_lbl}{}[{cur_v}]", post_v.join(",")));
        }
        let sub_fsize = ((p.subtitle_style.font_size as f64) * (h as f64 / 720.0)).round().max(18.0) as u32;
        let em_size = ((sub_fsize as f64) * 1.12).round().max(20.0) as u32;
        let mv = if h > w { (h as f64 * 0.19).round() as u32 } else { h / 14 };
        let em_y = match p.subtitle_style.position.as_str() {
            "top" => mv,
            "center" => h.saturating_sub(em_size) / 2,
            _ => h.saturating_sub(mv + em_size),
        };
        struct PendingEmojiOverlay {
            em_idx: usize,
            scale_size: u32,
            filter_tail: String,
            x_expr: String,
            y_expr: String,
            ts: f64,
            te: f64,
            is_text: bool,
            eval_frame: bool,
        }
        let mut pending_emojis: Vec<PendingEmojiOverlay> = Vec::new();
        let mut emoji_use_counts: HashMap<usize, usize> = HashMap::new();
        for sc in &sub_clips {
            let raw_end = sc.timeline_start + sc.duration;
            if raw_end <= out_start + 0.05 || sc.timeline_start >= out_end { continue; }
            let (plain, emojis) = extract_emojis_and_strip(&sc.text);
            if emojis.is_empty() { continue; }
            let ts = (sc.timeline_start.max(out_start) - out_start).max(0.0);
            let te = (raw_end.min(out_end) - out_start).max(ts + 0.05);
            let approx_text_w = ((plain.chars().count() as f64) * (sub_fsize as f64) * 0.56).min(w as f64 * 0.72);
            let base_x = (w as f64) * 0.5 + approx_text_w * 0.5 + (em_size as f64) * 0.25;
            for (ei, emoji) in emojis.iter().take(8).enumerate() {
                let Some(png) = ensure_emoji_png(emoji) else { continue };
                let png_key = png.file_stem().and_then(|s| s.to_str()).unwrap_or("x").to_string();
                let em_idx = add_clip_input(
                    &format!("emoji_png_{png_key}"),
                    &png.to_string_lossy(),
                    true,
                    0.0,
                    out_dur,
                );
                let ex = (base_x + (ei as f64) * ((em_size as f64) * 1.15))
                    .min((w.saturating_sub(em_size + 12)) as f64)
                    .max(12.0)
                    .round() as u32;
                *emoji_use_counts.entry(em_idx).or_insert(0) += 1;
                pending_emojis.push(PendingEmojiOverlay {
                    em_idx,
                    scale_size: em_size,
                    filter_tail: String::new(),
                    x_expr: format!("{ex}"),
                    y_expr: format!("{em_y}"),
                    ts,
                    te,
                    is_text: false,
                    eval_frame: false,
                });
            }
        }
        // Composite emoji stickers placed on text tracks at their exact canvas position, scale, rotation, keyframes & trim-aware fades
        for tc in &text_clips {
            let raw_end = tc.timeline_start + tc.duration;
            if raw_end <= out_start + 0.05 || tc.timeline_start >= out_end { continue; }
            let (plain, emojis) = extract_emojis_and_strip(&tc.text);
            if emojis.is_empty() { continue; }
            let ts = (tc.timeline_start.max(out_start) - out_start).max(0.0);
            let te = (raw_end.min(out_end) - out_start).max(ts + 0.05);
            let trim_head = (out_start - tc.timeline_start).max(0.0);
            let full_dur = tc.duration.max(0.05);
            let kf_off = ts - trim_head;
            let scale = tc.scale.clamp(0.15, 3.5);
            let base_t_size = ((tc.font_size as f64) * (h as f64 / 720.0) * 1.15).max(16.0);
            let t_size = (base_t_size * scale).round().max(20.0) as u32;
            let cx_expr = build_keyframe_expr(&tc.keyframes, "posX", kf_off, "t", 5.0, 95.0)
                .map(|e| format!("(W*({e})/100)"))
                .unwrap_or_else(|| format!("{}", ((tc.pos_x.clamp(5.0, 95.0) / 100.0) * w as f64).round() as i32));
            let cy_expr = build_keyframe_expr(&tc.keyframes, "posY", kf_off, "t", 5.0, 95.0)
                .map(|e| format!("(H*({e})/100)"))
                .unwrap_or_else(|| format!("{}", ((tc.pos_y.clamp(5.0, 95.0) / 100.0) * h as f64).round() as i32));
            let has_scale_kf = has_kf(&tc.keyframes, "scale");
            let dyn_scale_tail = build_keyframe_expr(&tc.keyframes, "scale", kf_off, "t", 0.15, 3.5).map(|s_e| {
                format!("scale=w='max(16,trunc(({base_t_size:.2})*({s_e})/2)*2)':h='ow':eval=frame")
            });
            let has_pos_kf = has_kf(&tc.keyframes, "posX") || has_kf(&tc.keyframes, "posY");
            let count = emojis.len().min(8);
            let total_w = (count as i32) * (t_size as i32);
            let plain_offset = if plain.trim().is_empty() { 0 } else { (plain.chars().count() as f64 * t_size as f64 * 0.28).round() as i32 };
            let alpha = tc.opacity.clamp(0.0, 1.0);
            let rot_norm = tc.rotation.rem_euclid(360);
            let rot_filter = if rot_norm != 0 {
                let rad = (rot_norm as f64) * std::f64::consts::PI / 180.0;
                format!(",rotate={rad:.4}:fillcolor=none:ow=rotw({rad:.4}):oh=roth({rad:.4})")
            } else {
                String::new()
            };
            // Trim-aware fade envelope (E-5) + dynamic opacity keyframes directly in RGBA (avoids YUV round-trip)
            let mut fade_filter = String::new();
            let op_expr_opt = build_keyframe_expr(&tc.keyframes, "opacity", kf_off, "T", 0.0, 1.0);
            if let Some(op_e) = op_expr_opt {
                fade_filter.push_str(&format!(",geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*({op_e})'"));
            } else {
                let fi = tc.fade_in.clamp(0.0, full_dur * 0.48);
                let fo = tc.fade_out.clamp(0.0, full_dur * 0.48);
                let origin_ts = ts - trim_head;
                let end_full_ts = origin_ts + full_dur;
                if fi > 0.01 && trim_head < fi - 0.005 {
                    if trim_head <= 0.005 {
                        fade_filter.push_str(&format!(",fade=t=in:st={ts:.3}:d={fi:.3}:alpha=1"));
                    } else {
                        fade_filter.push_str(&format!(",geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*clip((T-({origin_ts:.3}))/{fi:.3},0,1)'"));
                    }
                }
                if fo > 0.01 && (trim_head + (te - ts)) > (full_dur - fo) + 0.005 {
                    if trim_head <= (full_dur - fo) + 0.005 && (raw_end - out_end) <= 0.005 {
                        fade_filter.push_str(&format!(",fade=t=out:st={:.3}:d={fo:.3}:alpha=1", (end_full_ts - fo).max(ts)));
                    } else {
                        fade_filter.push_str(&format!(",geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*clip((({end_full_ts:.3})-T)/{fo:.3},0,1)'"));
                    }
                }
                if alpha < 0.995 {
                    fade_filter.push_str(&format!(",colorchannelmixer=aa={alpha:.2}"));
                }
            }
            let filter_tail = format!("{rot_filter}{fade_filter}");
            let needs_eval_frame = has_pos_kf || has_scale_kf;
            for (ei, emoji) in emojis.iter().take(8).enumerate() {
                let Some(png) = ensure_emoji_png(emoji) else { continue };
                let png_key = png.file_stem().and_then(|s| s.to_str()).unwrap_or("x").to_string();
                let em_idx = add_clip_input(
                    &format!("emoji_png_{png_key}"),
                    &png.to_string_lossy(),
                    true,
                    0.0,
                    out_dur,
                );
                let dx = -total_w / 2 + plain_offset + (ei as i32) * (t_size as i32) + (t_size as i32) / 2;
                let x_expr = format!("max(0,min(W-w,({cx_expr})+({dx})-w/2))");
                let y_expr = format!("max(0,min(H-h,({cy_expr})-h/2))");
                let size_prefix = dyn_scale_tail.clone().unwrap_or_else(|| format!("scale={t_size}:{t_size}"));
                *emoji_use_counts.entry(em_idx).or_insert(0) += 1;
                pending_emojis.push(PendingEmojiOverlay {
                    em_idx,
                    scale_size: t_size,
                    filter_tail: format!("{size_prefix},format=rgba{filter_tail}"),
                    x_expr,
                    y_expr,
                    ts,
                    te,
                    is_text: true,
                    eval_frame: needs_eval_frame,
                });
            }
        }
        // Emit one split=N per reused emoji PNG so FFmpeg never connects one input pad twice
        let mut emoji_split_cursor: HashMap<usize, usize> = HashMap::new();
        for (&em_idx, &count) in &emoji_use_counts {
            if count > 1 {
                let pads: String = (0..count).map(|k| format!("[emps_{em_idx}_{k}]")).collect();
                fc.push(format!("[{em_idx}:v]split={count}{pads}"));
                emoji_split_cursor.insert(em_idx, 0);
            }
        }
        let mut em_counter = 0usize;
        for ov in pending_emojis {
            let src_pad = if let Some(cur_k) = emoji_split_cursor.get_mut(&ov.em_idx) {
                let lbl = format!("emps_{}_{}", ov.em_idx, *cur_k);
                *cur_k += 1;
                lbl
            } else {
                format!("{}:v", ov.em_idx)
            };
            let prefix = if ov.is_text { "tem" } else { "em" };
            let elbl = format!("{prefix}{em_counter}");
            let olbl = format!("v{prefix}{em_counter}");
            if ov.is_text {
                fc.push(format!("[{src_pad}]{}[{elbl}]", ov.filter_tail));
            } else {
                fc.push(format!("[{src_pad}]scale={}:{},format=rgba{}[{elbl}]", ov.scale_size, ov.scale_size, ov.filter_tail));
            }
            let eval_opt = if ov.eval_frame { ":eval=frame" } else { "" };
            let em_ts_en = (ov.ts * 1000.0).floor() / 1000.0;
            let em_te_en = (ov.te * 1000.0).ceil() / 1000.0;
            fc.push(format!("[{cur_v}][{elbl}]overlay=x='{}':y='{}':enable='between(t,{em_ts_en:.3},{em_te_en:.3})':eof_action=pass{eval_opt}[{olbl}]", ov.x_expr, ov.y_expr));
            cur_v = olbl;
            em_counter += 1;
        }
        // Persistent logo / watermark pinned across the whole video (and GIF!)
        if let Some(wm) = p.watermark.as_ref().filter(|wm| wm.enabled && !wm.path.trim().is_empty() && Path::new(&wm.path).exists()) {
            let wm_idx = add_clip_input("project_watermark", &wm.path, true, 0.0, out_dur);
            let wm_w = (((wm.size_pct.clamp(5.0, 35.0) / 100.0) * w as f64).round() as u32).max(24);
            let wm_w_even = wm_w - (wm_w % 2);
            let wm_op = wm.opacity.clamp(0.1, 1.0);
            let mx = ((wm.margin_pct.clamp(1.0, 12.0) / 100.0) * w as f64).round() as u32;
            let my = ((wm.margin_pct.clamp(1.0, 12.0) / 100.0) * h as f64).round() as u32;
            let (wx, wy) = match wm.corner.as_str() {
                "tl" => (format!("{mx}"), format!("{my}")),
                "bl" => (format!("{mx}"), format!("H-h-{my}")),
                "br" => (format!("W-w-{mx}"), format!("H-h-{my}")),
                _ => (format!("W-w-{mx}"), format!("{my}")),
            };
            fc.push(format!("[{wm_idx}:v]scale={wm_w_even}:-2:flags=lanczos,format=rgba,colorchannelmixer=aa={wm_op:.2}[vwm]"));
            fc.push(format!("[{cur_v}][vwm]overlay=x={wx}:y={wy}:eof_action=pass[vwmout]"));
            cur_v = "vwmout".to_string();
        }
    }

    // Resolve target video encoder early so pixel format (8-bit / 10-bit / ProRes 422 10-bit) matches
    let effective_codec_for_enc = if effective_codec_req == "copy" { "h264" } else { effective_codec_req };
    let effective_quality_for_enc = if effective_codec_req == "copy" { "master" } else { p.quality.as_str() };
    let source_is_10bit = base_ref_clip
        .and_then(|c| c.source_pix_fmt.as_deref())
        .is_some_and(|pf| pf.contains("10le") || pf.contains("10be") || pf.contains("p010"));
    let effective_bit_depth = if source_is_10bit && matches!(p.quality.as_str(), "original" | "higher" | "master") {
        10
    } else {
        opts.bit_depth
    };
    let target_v_kbps = resolve_target_bitrate_kbps(
        effective_quality_for_enc,
        effective_codec_for_enc,
        source_v_kbps,
        opts.video_bitrate_kbps,
        w,
        h,
        fps_f64,
    );
    let (_enc_name, enc_args, target_pix_fmt, enc_label) = if matches!(mode, StudioExportMode::Mp4) {
        pick_encoder(&ffmpeg, effective_quality_for_enc, out_dur, effective_codec_for_enc, effective_bit_depth, target_v_kbps, opts.max_size_mb)
    } else {
        ("none", Vec::new(), "yuv420p", String::new())
    };
    let final_codec_label = if effective_codec_req == "copy" && matches!(mode, StudioExportMode::Mp4) {
        format!("{enc_label} (re-codificado por efectos activos)")
    } else {
        enc_label.clone()
    };

    if !is_audio_only {
        if matches!(mode, StudioExportMode::Gif) {
            if gif_hq {
                fc.push(format!("[{cur_v}]split[gs0][gs1]"));
                fc.push("[gs0]palettegen=max_colors=256:stats_mode=diff[gp]".into());
                fc.push("[gs1][gp]paletteuse=dither=sierra2_4a[vout]".into());
            } else {
                fc.push(format!("[{cur_v}]split[gs0][gs1]"));
                fc.push("[gs0]palettegen=max_colors=128[gp]".into());
                fc.push("[gs1][gp]paletteuse=dither=bayer[vout]".into());
            }
        } else {
            let sharp_up = if is_upscaling && opts.upscale_sharpen && !matches!(mode, StudioExportMode::Thumbnail(_)) {
                "unsharp=5:5:0.45:5:5:0.0,"
            } else {
                ""
            };
            fc.push(format!("[{cur_v}]{sharp_up}format={target_pix_fmt}[vout]"));
        }
    }

    let duck_expr = if p.auto_ducking { build_duck_expr(&p, out_start, out_end) } else { None };
    let need_audio = !matches!(mode, StudioExportMode::Gif | StudioExportMode::Thumbnail(_));
    let mut has_audio_out = false;
    let mut ran_loudnorm_pass1 = false;
    if need_audio {
        let mix_post = if p.normalize_lufs && out_dur >= 0.5 && !audio_clips.is_empty() {
            on_progress(2u32);
            ran_loudnorm_pass1 = true;
            let measured = measure_loudnorm_pass1(
                &ffmpeg,
                &p,
                &audio_clips,
                &track_vol,
                duck_expr.as_deref(),
                out_start,
                out_end,
                out_dur,
                target_sr,
            );
            if is_cancelled() {
                return Err("Exportación cancelada.".to_string());
            }
            on_progress(12u32);
            measured.unwrap_or_else(|| "alimiter=limit=0.95".to_string())
        } else {
            "alimiter=limit=0.95".to_string()
        };
        has_audio_out = push_audio_mix_graph(
            &p,
            &audio_clips,
            &track_vol,
            duck_expr.as_deref(),
            out_start,
            out_end,
            out_dur,
            target_sr,
            &mix_post,
            &mut add_clip_input,
            &mut fc,
        );
    }

    if is_audio_only && !has_audio_out {
        return Err("No hay clips de audio audibles dentro del rango seleccionado.".to_string());
    }
    if !fc.is_empty() {
        args.extend(["-filter_complex".into(), fc.join(";")]);
    }
    if let Some(ch_idx) = chapters_input_idx {
        args.extend(["-map_metadata".into(), ch_idx.to_string()]);
    }
    let audio_export_kbps = opts.audio_export_bitrate_kbps.unwrap_or(256).clamp(128, 320);
    match mode {
        StudioExportMode::AudioMp3 => {
            args.extend([
                "-map".into(), "[aout]".into(), "-vn".into(),
                "-c:a".into(), "libmp3lame".into(), "-b:a".into(), format!("{audio_export_kbps}k"),
                "-ar".into(), target_sr.to_string(),
                "-t".into(), format!("{out_dur:.3}"), out_path.to_string_lossy().to_string(),
            ]);
        }
        StudioExportMode::AudioM4a => {
            args.extend([
                "-map".into(), "[aout]".into(), "-vn".into(),
                "-c:a".into(), "aac".into(), "-b:a".into(), format!("{audio_export_kbps}k"),
                "-ar".into(), target_sr.to_string(),
                "-t".into(), format!("{out_dur:.3}"), out_path.to_string_lossy().to_string(),
            ]);
        }
        StudioExportMode::AudioWav => {
            args.extend([
                "-map".into(), "[aout]".into(), "-vn".into(),
                "-c:a".into(), "pcm_s24le".into(),
                "-ar".into(), target_sr.to_string(),
                "-t".into(), format!("{out_dur:.3}"), out_path.to_string_lossy().to_string(),
            ]);
        }
        StudioExportMode::AudioFlac => {
            args.extend([
                "-map".into(), "[aout]".into(), "-vn".into(),
                "-c:a".into(), "flac".into(), "-compression_level".into(), "5".into(),
                "-ar".into(), target_sr.to_string(),
                "-t".into(), format!("{out_dur:.3}"), out_path.to_string_lossy().to_string(),
            ]);
        }
        StudioExportMode::Gif => {
            args.extend([
                "-map".into(), "[vout]".into(), "-an".into(),
                "-t".into(), format!("{out_dur:.3}"), out_path.to_string_lossy().to_string(),
            ]);
        }
        StudioExportMode::Thumbnail(_) => {
            args.extend([
                "-map".into(), "[vout]".into(), "-an".into(),
                "-frames:v".into(), "1".into(), out_path.to_string_lossy().to_string(),
            ]);
        }
        StudioExportMode::Mp4 => {
            args.extend(["-map".into(), "[vout]".into()]);
            if has_audio_out {
                let src_ab = base_ref_clip.and_then(|c| c.source_audio_bitrate_kbps).unwrap_or(192);
                let default_ab = match p.quality.as_str() {
                    "master" | "higher" => src_ab.max(256).min(320),
                    "original" => src_ab.clamp(128, 320),
                    "high" => 256,
                    "compact" => 128,
                    _ => 192,
                };
                let ab_kbps = if p.quality == "whatsapp" {
                    pick_size_target_bitrates(out_dur, opts.max_size_mb).1
                } else if opts.audio_bitrate_kbps > 0 {
                    opts.audio_bitrate_kbps.clamp(96, 320)
                } else {
                    default_ab
                };
                args.extend(["-map".into(), "[aout]".into()]);
                if effective_codec_for_enc == "prores" {
                    args.extend(["-c:a".into(), "pcm_s24le".into(), "-ar".into(), target_sr.to_string()]);
                } else {
                    match opts.audio_codec.as_str() {
                        "flac" if (effective_ext == "mkv" || effective_ext == "mp4") && p.quality != "whatsapp" => {
                            args.extend(["-c:a".into(), "flac".into(), "-ar".into(), target_sr.to_string()]);
                        }
                        "opus" if effective_ext == "mkv" || effective_ext == "mp4" => {
                            args.extend(["-c:a".into(), "libopus".into(), "-b:a".into(), format!("{ab_kbps}k"), "-ar".into(), "48000".into()]);
                        }
                        _ => {
                            args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), format!("{ab_kbps}k"), "-ar".into(), target_sr.to_string()]);
                        }
                    }
                }
            }
            args.extend(enc_args);
            // Preserve source color metadata to prevent gamma/color shifts (BT.709 vs BT.601)
            if opts.match_source_color {
                if let Some(rc) = base_ref_clip {
                    if let Some(ref cs) = rc.source_color_space {
                        if matches!(cs.as_str(), "bt709" | "bt470bg" | "smpte170m" | "bt2020nc") {
                            args.extend(["-colorspace".into(), cs.clone()]);
                        }
                    } else if w.max(h) >= 1280 {
                        args.extend(["-colorspace".into(), "bt709".into()]);
                    }
                    if let Some(ref cp) = rc.source_color_primaries {
                        if matches!(cp.as_str(), "bt709" | "bt470bg" | "smpte170m" | "bt2020") {
                            args.extend(["-color_primaries".into(), cp.clone()]);
                        }
                    } else if w.max(h) >= 1280 {
                        args.extend(["-color_primaries".into(), "bt709".into()]);
                    }
                    if let Some(ref ct) = rc.source_color_transfer {
                        if matches!(ct.as_str(), "bt709" | "smpte170m" | "iec61966-2-1" | "smpte2084" | "arib-std-b67") {
                            args.extend(["-color_trc".into(), ct.clone()]);
                        }
                    } else if w.max(h) >= 1280 {
                        args.extend(["-color_trc".into(), "bt709".into()]);
                    }
                    if let Some(ref cr) = rc.source_color_range {
                        if matches!(cr.as_str(), "tv" | "pc") {
                            args.extend(["-color_range".into(), cr.clone()]);
                        }
                    }
                }
            }
            args.extend(["-r".into(), fps_str.clone(), "-fps_mode".into(), "cfr".into(), "-t".into(), format!("{out_dur:.3}")]);
            if matches!(effective_ext, "mp4" | "mov") {
                args.extend(["-movflags".into(), "+faststart".into()]);
            }
            args.push(out_path.to_string_lossy().to_string());
        }
    }

    let use_two_pass_whatsapp = matches!(mode, StudioExportMode::Mp4)
        && p.quality == "whatsapp"
        && opts.two_pass_whatsapp == Some(true)
        && _enc_name == "libx264";
    let mut passlog_prefix: Option<PathBuf> = None;

    if use_two_pass_whatsapp {
        let log_base = studio_cache_dir().join(format!("ffmpeg2pass-{stamp}"));
        temp_files.push(PathBuf::from(format!("{}-0.log", log_base.display())));
        temp_files.push(PathBuf::from(format!("{}-0.log.mbtree", log_base.display())));
        passlog_prefix = Some(log_base);
    }

    if is_cancelled() {
        return Err("Exportación cancelada.".to_string());
    }

    let run_ffmpeg_pass = |pass_args: &[String], pct_start: f64, pct_end: f64| -> Result<(std::process::ExitStatus, String), String> {
        let mut child = low_priority_command(&ffmpeg)
            .args(pass_args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Error iniciando FFmpeg: {e}"))?;
        if !set_active_pid(child.id()) {
            let _ = child.wait();
            return Err("Exportación cancelada.".to_string());
        }
        let stderr_handle = child.stderr.take().map(|err| {
            std::thread::spawn(move || {
                let mut lines: std::collections::VecDeque<String> = std::collections::VecDeque::with_capacity(25);
                for line in BufReader::new(err).lines().map_while(Result::ok) {
                    if lines.len() >= 25 { lines.pop_front(); }
                    lines.push_back(line);
                }
                lines.into_iter().collect::<Vec<_>>().join("\n")
            })
        });
        if let Some(stdout) = child.stdout.take() {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if is_cancelled() { break; }
                if let Some(val) = line.strip_prefix("out_time_ms=") {
                    if let Ok(us) = val.trim().parse::<f64>() {
                        let raw = ((us / 1_000_000.0) / out_dur).clamp(0.0, 1.0);
                        let pct = (pct_start + raw * (pct_end - pct_start)).clamp(0.0, 99.0).round() as u32;
                        on_progress(pct);
                    }
                }
            }
        }
        let status = child.wait().map_err(|e| e.to_string())?;
        clear_active_pid();
        let stderr_log = stderr_handle.and_then(|h| h.join().ok()).unwrap_or_default();
        Ok((status, stderr_log))
    };

    let (status, stderr_log) = if let Some(ref log_base) = passlog_prefix {
        // Real 2-pass libx264 encode: pass 1 measures frame complexity to `/dev/null` (no audio),
        // pass 2 encodes final MP4 hitting the target WhatsApp/Discord/Email size accurately.
        let p1_start = if ran_loudnorm_pass1 { 12.0 } else { 0.0 };
        let p1_end = 48.0;
        let p2_end = 99.0;
        let log_str = log_base.to_string_lossy().to_string();
        let null_sink = if cfg!(windows) { "NUL" } else { "/dev/null" };

        let mut p1_args = args.clone();
        // Replace final output path + append pass 1 flags before sink
        p1_args.pop();
        // Strip audio codec/map flags for fast pass 1 video analysis
        let mut cleaned_p1: Vec<String> = Vec::with_capacity(p1_args.len() + 6);
        let mut skip_next = false;
        let mut idx = 0usize;
        while idx < p1_args.len() {
            if skip_next {
                skip_next = false;
                idx += 1;
                continue;
            }
            let cur = &p1_args[idx];
            if (cur == "-map" && p1_args.get(idx + 1).is_some_and(|n| n == "[aout]"))
                || matches!(cur.as_str(), "-c:a" | "-b:a" | "-ar" | "-movflags")
            {
                skip_next = true;
                idx += 1;
                continue;
            }
            if cur == "-filter_complex" {
                cleaned_p1.push(cur.clone());
                if let Some(fg) = p1_args.get(idx + 1) {
                    if fg.contains("[aout]") {
                        cleaned_p1.push(format!("{fg};[aout]anullsink"));
                    } else {
                        cleaned_p1.push(fg.clone());
                    }
                    skip_next = true;
                    idx += 1;
                    continue;
                }
            }
            cleaned_p1.push(cur.clone());
            idx += 1;
        }
        cleaned_p1.extend([
            "-an".into(),
            "-pass".into(), "1".into(),
            "-passlogfile".into(), log_str.clone(),
            "-f".into(), "mp4".into(),
            null_sink.into(),
        ]);

        let (st1, err1) = match run_ffmpeg_pass(&cleaned_p1, p1_start, p1_end) {
            Ok(v) => v,
            Err(e) => {
                let _ = fs::remove_file(&out_path);
                on_progress(0u32);
                return Err(e);
            }
        };
        if is_cancelled() {
            let _ = fs::remove_file(&out_path);
            on_progress(0u32);
            return Err("Exportación cancelada.".to_string());
        }
        if !st1.success() {
            let _ = fs::remove_file(&out_path);
            let detail = err1.lines().last().unwrap_or("Error desconocido").trim();
            return Err(format!("Error en pasada 1 de exportación: {detail}"));
        }

        let mut p2_args = args;
        let out_arg = p2_args.pop().unwrap_or_else(|| out_path.to_string_lossy().to_string());
        p2_args.extend(["-pass".into(), "2".into(), "-passlogfile".into(), log_str, out_arg]);
        match run_ffmpeg_pass(&p2_args, p1_end, p2_end) {
            Ok(v) => v,
            Err(e) => {
                let _ = fs::remove_file(&out_path);
                on_progress(0u32);
                return Err(e);
            }
        }
    } else {
        let p_start = if ran_loudnorm_pass1 { 12.0 } else { 0.0 };
        match run_ffmpeg_pass(&args, p_start, 99.0) {
            Ok(v) => v,
            Err(e) => {
                let _ = fs::remove_file(&out_path);
                on_progress(0u32);
                return Err(e);
            }
        }
    };
    if is_cancelled() {
        let _ = fs::remove_file(&out_path);
        on_progress(0u32);
        return Err("Exportación cancelada.".to_string());
    }
    if !status.success() {
        let _ = fs::remove_file(&out_path);
        let detail = stderr_log.lines().last().unwrap_or("Error desconocido").trim();
        return Err(format!("Error al exportar el proyecto multipista: {detail}"));
    }
    on_progress(100u32);

    let size_bytes = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
    Ok(StudioExportResult {
        name: out_path.file_name().and_then(|n| n.to_str()).unwrap_or("studio.mp4").to_string(),
        path: out_path.to_string_lossy().to_string(),
        size_bytes,
        duration_seconds: out_dur,
        codec_label: if matches!(mode, StudioExportMode::Mp4) { Some(final_codec_label) } else { None },
        width: if is_audio_only { None } else { Some(w) },
        height: if is_audio_only { None } else { Some(h) },
        fps: if is_audio_only { None } else { Some(fps_f64) },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::models::WordTiming;
    use crate::core::studio_models::{StudioSubStyle, StudioTrack};
    use std::process::Command;

    struct TempDirGuard(PathBuf);
    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn find_ffprobe() -> PathBuf {
        let ff = find_ffmpeg_bin().expect("ffmpeg installed");
        let p = Path::new(&ff);
        let probe = p.with_file_name(if cfg!(windows) { "ffprobe.exe" } else { "ffprobe" });
        if probe.exists() { probe } else { PathBuf::from("ffprobe") }
    }

    fn run_ok(cmd: &mut Command, label: &str) {
        let out = cmd.output().expect("spawn command");
        assert!(
            out.status.success(),
            "{label} failed (status {:?}):\nstderr:\n{}",
            out.status.code(),
            String::from_utf8_lossy(&out.stderr)
        );
    }

    fn base_clip(id: &str, track_id: &str, kind: &str, src: &str, start: f64, dur: f64) -> StudioClip {
        StudioClip {
            id: id.into(),
            track_id: track_id.into(),
            kind: kind.into(),
            name: id.into(),
            src: src.into(),
            text: String::new(),
            timeline_start: start,
            duration: dur,
            source_start: 0.0,
            source_duration: Some(dur),
            source_width: None,
            source_height: None,
            source_fps: None,
            source_video_bitrate_kbps: None,
            source_audio_bitrate_kbps: None,
            source_sample_rate: None,
            source_channels: None,
            source_video_codec: None,
            source_audio_codec: None,
            source_pix_fmt: None,
            source_color_space: None,
            source_color_primaries: None,
            source_color_transfer: None,
            source_color_range: None,
            speed: 1.0,
            volume: 1.0,
            muted: false,
            has_embedded_audio: kind == "video",
            is_voice: kind == "video",
            is_sfx: false,
            audio_role: None,
            scale: 1.0,
            pos_x: 50.0,
            pos_y: 50.0,
            opacity: 1.0,
            color: "#ffffff".into(),
            font_size: 40,
            font_family: None,
            font_weight: None,
            text_align: None,
            bg_color: None,
            bg_opacity: None,
            emphasis_words: vec![],
            words: vec![],
            crop_x: 0.0,
            crop_y: 0.0,
            crop_w: 1.0,
            crop_h: 1.0,
            transition_in: "none".into(),
            transition_dur: 0.5,
            fade_in: 0.0,
            fade_out: 0.0,
            rotation: 0,
            flip_h: false,
            motion: "none".into(),
            reversed: false,
            mask: "none".into(),
            chroma_enabled: false,
            chroma_color: "#00FF00".into(),
            chroma_similarity: 0.22,
            chroma_blend: 0.08,
            voice_eq: "none".into(),
            voice_effect: "none".into(),
            keyframes: vec![],
            bg_mask_path: None,
            bg_mask_source_start: None,
            bg_mask_source_duration: None,
            color_adjust: None,
            stabilize: false,
            fingerprint: None,
        }
    }

    fn default_style() -> StudioSubStyle {
        StudioSubStyle {
            font_family: "Arial".into(),
            font_size: 42,
            text_color: "#FFFFFF".into(),
            highlight_color: "#FFD54A".into(),
            outline_color: "#000000".into(),
            outline_width: 3,
            bg_box: false,
            bold: true,
            uppercase: false,
            position: "bottom".into(),
            karaoke: true,
            animation: "pop".into(),
        }
    }

    fn base_tracks() -> Vec<StudioTrack> {
        vec![
            StudioTrack { id: "v2".into(), kind: "video".into(), muted: false, solo: false, volume: 1.0, hidden: false },
            StudioTrack { id: "v1".into(), kind: "video".into(), muted: false, solo: false, volume: 1.0, hidden: false },
            StudioTrack { id: "a1".into(), kind: "audio".into(), muted: false, solo: false, volume: 1.0, hidden: false },
            StudioTrack { id: "t1".into(), kind: "text".into(), muted: false, solo: false, volume: 1.0, hidden: false },
            StudioTrack { id: "s1".into(), kind: "subtitle".into(), muted: false, solo: false, volume: 1.0, hidden: false },
        ]
    }

    fn base_project(out_dir: &Path, tracks: Vec<StudioTrack>, clips: Vec<StudioClip>) -> StudioProject {
        StudioProject {
            name: Some("E2E_Test".into()),
            aspect: "9:16".into(),
            fit_mode: "blur".into(),
            quality: "balanced".into(),
            filter_preset: "none".into(),
            brightness: 0.0,
            contrast: 1.0,
            saturation: 1.0,
            vignette: false,
            temperature: 0.0,
            tint: 0.0,
            sharpness: 0.0,
            shadows: 0.0,
            highlights: 0.0,
            lut_path: None,
            enhance_voice: false,
            normalize_lufs: true,
            auto_ducking: false,
            resolution: "720p".into(),
            fps: 30.0,
            fps_mode: "fixed".into(),
            range_in: None,
            range_out: None,
            chapters: vec![],
            blur_regions: vec![],
            watermark: None,
            export_options: Some(StudioExportOptions {
                codec: "h264".into(),
                container: "mp4".into(),
                bit_depth: 8,
                audio_codec: "aac".into(),
                audio_bitrate_kbps: 192,
                output_dir: Some(out_dir.to_string_lossy().to_string()),
                match_source_color: true,
                include_chapters: false,
                ..Default::default()
            }),
            subtitle_style: default_style(),
            tracks,
            clips,
        }
    }

    fn mean_luma(ffmpeg: &str, media_path: &Path, at_sec: Option<f64>) -> f64 {
        let mut cmd = Command::new(ffmpeg);
        cmd.args(["-hide_banner", "-v", "info"]);
        if let Some(t) = at_sec {
            cmd.args(["-ss", &format!("{t:.3}")]);
        }
        cmd.args([
            "-i", &media_path.to_string_lossy(),
            "-frames:v", "1",
            "-vf", "signalstats,metadata=print:key=lavfi.signalstats.YAVG",
            "-f", "null", "-",
        ]);
        let out = cmd.output().expect("signalstats");
        assert!(out.status.success(), "signalstats failed: {}", String::from_utf8_lossy(&out.stderr));
        let txt = format!("{}\n{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        txt.lines()
            .find_map(|l| l.split("lavfi.signalstats.YAVG=").nth(1))
            .and_then(|v| v.trim().parse::<f64>().ok())
            .unwrap_or(0.0)
    }

    static E2E_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    #[test]
    fn e2e_export_full_complex_pipeline() {
        let _lock = E2E_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let Some(ffmpeg) = find_ffmpeg_bin() else {
            eprintln!("skipping e2e test: ffmpeg not installed");
            return;
        };
        let dir = std::env::temp_dir().join(format!("dory_e2e_{}", unique_stamp()));
        fs::create_dir_all(&dir).unwrap();
        let _guard = TempDirGuard(dir.clone());

        let video_src = dir.join("src.mp4");
        let mask_src = dir.join("mask.mp4");
        let music_src = dir.join("music.wav");
        let sticker_src = dir.join("sticker.png");

        // 6s colorful 640x360 video with 440Hz tone
        run_ok(
            Command::new(&ffmpeg).args([
                "-y", "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=6",
                "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=6",
                "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-b:a", "128k",
                &video_src.to_string_lossy(),
            ]),
            "generate video_src",
        );
        // 6s grayscale bg mask (white center rectangle so subject stays bright)
        run_ok(
            Command::new(&ffmpeg).args([
                "-y", "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", "color=c=black:s=640x360:r=30:d=6,drawbox=x=120:y=40:w=400:h=280:color=white:t=fill",
                "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
                &mask_src.to_string_lossy(),
            ]),
            "generate mask_src",
        );
        // 6s background music track
        run_ok(
            Command::new(&ffmpeg).args([
                "-y", "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000:duration=6",
                &music_src.to_string_lossy(),
            ]),
            "generate music_src",
        );
        // Small RGBA overlay image
        run_ok(
            Command::new(&ffmpeg).args([
                "-y", "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", "color=c=red@0.85:s=120x120:d=0.1,format=rgba",
                "-frames:v", "1",
                &sticker_src.to_string_lossy(),
            ]),
            "generate sticker_src",
        );

        let mut c1 = base_clip("c1", "v1", "video", &video_src.to_string_lossy(), 0.0, 2.5);
        c1.source_start = 0.5;
        c1.source_duration = Some(6.0);
        c1.source_width = Some(640);
        c1.source_height = Some(360);
        c1.source_fps = Some(30.0);
        c1.crop_x = 0.1;
        c1.crop_y = 0.1;
        c1.crop_w = 0.8;
        c1.crop_h = 0.8;
        c1.rotation = 90;
        c1.motion = "zoom-in".into();
        c1.voice_effect = "echo".into();
        c1.fade_in = 0.6;
        c1.fade_out = 0.6;
        c1.bg_mask_path = Some(mask_src.to_string_lossy().to_string());
        c1.bg_mask_source_start = Some(0.0);
        c1.bg_mask_source_duration = Some(6.0);

        let mut c2 = base_clip("c2", "v1", "video", &video_src.to_string_lossy(), 2.5, 2.5);
        c2.source_start = 2.0;
        c2.source_duration = Some(6.0);
        c2.source_width = Some(640);
        c2.source_height = Some(360);
        c2.source_fps = Some(30.0);
        c2.speed = 1.25;
        c2.transition_in = "dissolve".into();
        c2.transition_dur = 0.5;
        c2.voice_effect = "echo".into();
        c2.fade_in = 0.4;
        c2.fade_out = 0.4;

        let mut c3 = base_clip("c3", "v1", "video", &video_src.to_string_lossy(), 5.0, 1.5);
        c3.source_start = 1.0;
        c3.source_duration = Some(6.0);
        c3.source_width = Some(640);
        c3.source_height = Some(360);
        c3.source_fps = Some(30.0);
        c3.transition_in = "zoom".into();
        c3.transition_dur = 0.4;

        let mut ov = base_clip("ov1", "v2", "image", &sticker_src.to_string_lossy(), 0.2, 4.0);
        ov.scale = 0.5;
        ov.pos_x = 80.0;
        ov.pos_y = 20.0;
        ov.opacity = 0.85;
        ov.fade_in = 0.5;
        ov.fade_out = 0.5;

        let mut mus = base_clip("m1", "a1", "audio", &music_src.to_string_lossy(), 0.0, 6.0);
        mus.is_voice = false;
        mus.volume = 0.4;
        mus.fade_in = 0.8;
        mus.fade_out = 0.8;

        let mut sub = base_clip("sub1", "s1", "subtitle", "", 0.5, 4.5);
        sub.speed = 1.25;
        sub.text = "Hola 🔥 prueba de karaoke".into();
        sub.words = vec![
            WordTiming { word: "Hola".into(), start: 0.0, end: 0.8 },
            WordTiming { word: "🔥".into(), start: 0.8, end: 1.4 },
            WordTiming { word: "prueba".into(), start: 1.4, end: 2.2 },
            WordTiming { word: "de".into(), start: 2.2, end: 2.6 },
            WordTiming { word: "karaoke".into(), start: 2.6, end: 3.6 },
        ];

        let mut txt = base_clip("txt1", "t1", "text", "", 0.4, 3.0);
        txt.text = "Título 🚀".into();
        txt.pos_x = 50.0;
        txt.pos_y = 18.0;
        txt.fade_in = 0.3;
        txt.fade_out = 0.3;

        // Trimmed export range cutting mid-fade on c1 and c2/mus
        let mut proj = base_project(&dir, base_tracks(), vec![c1, c2, c3, ov, mus, sub, txt]);
        proj.range_in = Some(0.3);
        proj.range_out = Some(5.8);
        proj.auto_ducking = true;

        let res = export_studio_with_progress(proj.clone(), StudioExportMode::Mp4, |_| {})
            .expect("complex MP4 export should succeed");
        let out_mp4 = PathBuf::from(&res.path);
        assert!(out_mp4.exists(), "output mp4 missing");
        assert!(res.size_bytes > 10_000, "output mp4 unexpectedly tiny: {}", res.size_bytes);

        let probe_out = Command::new(find_ffprobe())
            .args([
                "-v", "error",
                "-show_entries", "format=duration:stream=codec_type,width,height",
                "-of", "json",
                &res.path,
            ])
            .output()
            .expect("ffprobe");
        assert!(probe_out.status.success(), "ffprobe failed: {}", String::from_utf8_lossy(&probe_out.stderr));
        let info: serde_json::Value = serde_json::from_slice(&probe_out.stdout).expect("ffprobe json");
        let streams = info["streams"].as_array().expect("streams array");
        assert!(streams.iter().any(|s| s["codec_type"] == "video"), "missing video stream");
        assert!(streams.iter().any(|s| s["codec_type"] == "audio"), "missing audio stream");
        let dur = info["format"]["duration"].as_str().unwrap().parse::<f64>().unwrap();
        assert!((dur - 5.5).abs() < 0.25, "expected ~5.5s duration, got {dur:.3}s");

        let y_mid = mean_luma(&ffmpeg, &out_mp4, Some(2.4));
        assert!(y_mid > 16.0, "exported frame at dissolve looks black (YAVG={y_mid:.2})");

        // Verify audio is not silent via volumedetect
        let vol_out = Command::new(&ffmpeg)
            .args([
                "-hide_banner", "-i", &res.path,
                "-af", "volumedetect",
                "-vn", "-f", "null", "-",
            ])
            .output()
            .expect("volumedetect");
        let vol_txt = String::from_utf8_lossy(&vol_out.stderr);
        let mean_db = vol_txt.lines()
            .find_map(|l| l.split("mean_volume:").nth(1))
            .and_then(|v| v.trim().strip_suffix("dB"))
            .and_then(|v| v.trim().parse::<f64>().ok())
            .unwrap_or(-99.0);
        assert!(mean_db > -50.0, "exported audio is unexpectedly silent ({mean_db:.1} dB)");

        // Thumbnail mode on trimmed clip with dissolve + opacity keyframes
        let mut thumb_clip = base_clip("tc", "v1", "video", &video_src.to_string_lossy(), 0.0, 4.0);
        thumb_clip.source_start = 0.5;
        thumb_clip.source_duration = Some(6.0);
        thumb_clip.transition_in = "dissolve".into();
        thumb_clip.transition_dur = 0.8;
        thumb_clip.keyframes = vec![
            crate::core::studio_models::StudioKeyframe { id: "k1".into(), time: 0.0, prop: "opacity".into(), value: 0.2, easing: "linear".into() },
            crate::core::studio_models::StudioKeyframe { id: "k2".into(), time: 2.0, prop: "opacity".into(), value: 1.0, easing: "linear".into() },
        ];
        let thumb_proj = base_project(&dir, base_tracks(), vec![thumb_clip]);
        let thumb_res = export_studio_with_progress(thumb_proj, StudioExportMode::Thumbnail(2.1), |_| {})
            .expect("thumbnail export should succeed");
        let thumb_path = PathBuf::from(&thumb_res.path);
        assert!(thumb_path.exists());
        let y_thumb = mean_luma(&ffmpeg, &thumb_path, None);
        assert!(y_thumb > 16.0, "thumbnail PNG looks black (YAVG={y_thumb:.2})");

        // Size target export (Discord 10 MB)
        let mut wa_proj = proj.clone();
        wa_proj.quality = "whatsapp".into();
        if let Some(ref mut opts) = wa_proj.export_options {
            opts.max_size_mb = Some(10.0);
            opts.two_pass_whatsapp = Some(true);
        }
        let wa_res = export_studio_with_progress(wa_proj, StudioExportMode::Mp4, |_| {})
            .expect("size-target MP4 export should succeed");
        assert!(Path::new(&wa_res.path).exists());
        assert!(wa_res.size_bytes < 10 * 1024 * 1024, "size-target exceeded 10 MB: {}", wa_res.size_bytes);

        // GIF export on trimmed range
        let mut gif_proj = base_project(&dir, base_tracks(), vec![
            base_clip("g1", "v1", "video", &video_src.to_string_lossy(), 0.0, 4.0),
        ]);
        gif_proj.range_in = Some(0.5);
        gif_proj.range_out = Some(2.0);
        let gif_res = export_studio_with_progress(gif_proj, StudioExportMode::Gif, |_| {})
            .expect("GIF export should succeed");
        assert!(Path::new(&gif_res.path).exists());
        assert!(gif_res.size_bytes > 5_000, "GIF unexpectedly tiny: {}", gif_res.size_bytes);
    }

    #[test]
    fn e2e_export_edge_cases() {
        let _lock = E2E_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let Some(ffmpeg) = find_ffmpeg_bin() else {
            eprintln!("skipping e2e edge-case test: ffmpeg not installed");
            return;
        };
        let dir = std::env::temp_dir().join(format!("dory_e2e_edge_{}", unique_stamp()));
        fs::create_dir_all(&dir).unwrap();
        let _guard = TempDirGuard(dir.clone());

        let video_src = dir.join("src.mp4");
        let mask_src = dir.join("mask.mp4");
        run_ok(
            Command::new(&ffmpeg).args([
                "-y", "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=4",
                "-f", "lavfi", "-i", "sine=frequency=520:sample_rate=48000:duration=4",
                "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-b:a", "128k",
                &video_src.to_string_lossy(),
            ]),
            "generate edge video_src",
        );
        run_ok(
            Command::new(&ffmpeg).args([
                "-y", "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", "color=c=black:s=320x180:r=30:d=4,drawbox=x=60:y=20:w=200:h=140:color=white:t=fill",
                "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
                &mask_src.to_string_lossy(),
            ]),
            "generate edge mask_src",
        );

        // 1) Slow-mo (speed=0.7 < 0.85) + bg_mask + reversed = false (exercises minterpolate on both video & mask, E-12)
        let mut slow = base_clip("slow", "v1", "video", &video_src.to_string_lossy(), 0.0, 2.0);
        slow.source_start = 0.5;
        slow.source_duration = Some(4.0);
        slow.speed = 0.7;
        slow.bg_mask_path = Some(mask_src.to_string_lossy().to_string());
        slow.bg_mask_source_start = Some(0.0);
        slow.bg_mask_source_duration = Some(4.0);
        let mut slow_proj = base_project(&dir, base_tracks(), vec![slow]);
        slow_proj.normalize_lufs = false;
        let slow_res = export_studio_with_progress(slow_proj, StudioExportMode::Mp4, |_| {})
            .expect("slow-mo + bg_mask export should succeed");
        assert!(mean_luma(&ffmpeg, Path::new(&slow_res.path), Some(1.0)) > 16.0, "slow-mo frame looks black");

        // 2) Reversed video + audio + bg_mask on trimmed range
        let mut rev = base_clip("rev", "v1", "video", &video_src.to_string_lossy(), 0.0, 2.0);
        rev.source_start = 0.5;
        rev.source_duration = Some(4.0);
        rev.reversed = true;
        rev.bg_mask_path = Some(mask_src.to_string_lossy().to_string());
        rev.bg_mask_source_start = Some(0.0);
        rev.bg_mask_source_duration = Some(4.0);
        let mut rev_proj = base_project(&dir, base_tracks(), vec![rev]);
        rev_proj.normalize_lufs = false;
        let rev_res = export_studio_with_progress(rev_proj, StudioExportMode::Mp4, |_| {})
            .expect("reversed + bg_mask export should succeed");
        assert!(mean_luma(&ffmpeg, Path::new(&rev_res.path), Some(1.0)) > 16.0, "reversed frame looks black");

        // 3) Thumbnail mid-clip on dissolve + opacity keyframes (exercises E-1 & E-2 directly)
        let mut mid = base_clip("mid", "v1", "video", &video_src.to_string_lossy(), 0.0, 4.0);
        mid.source_start = 0.0;
        mid.source_duration = Some(4.0);
        mid.transition_in = "dissolve".into();
        mid.transition_dur = 1.0;
        mid.keyframes = vec![
            crate::core::studio_models::StudioKeyframe { id: "k1".into(), time: 0.0, prop: "opacity".into(), value: 0.0, easing: "linear".into() },
            crate::core::studio_models::StudioKeyframe { id: "k2".into(), time: 1.0, prop: "opacity".into(), value: 1.0, easing: "linear".into() },
            crate::core::studio_models::StudioKeyframe { id: "k3".into(), time: 3.0, prop: "opacity".into(), value: 1.0, easing: "linear".into() },
            crate::core::studio_models::StudioKeyframe { id: "k4".into(), time: 4.0, prop: "opacity".into(), value: 0.0, easing: "linear".into() },
        ];
        let mid_proj = base_project(&dir, base_tracks(), vec![mid]);
        let mid_thumb = export_studio_with_progress(mid_proj, StudioExportMode::Thumbnail(2.0), |_| {})
            .expect("mid-clip thumbnail should succeed");
        let y_mid_thumb = mean_luma(&ffmpeg, Path::new(&mid_thumb.path), None);
        assert!(y_mid_thumb > 20.0, "mid-clip thumbnail after dissolve+opacity fade-in looks black (YAVG={y_mid_thumb:.2})");

        // 4) Audio-only MP3 with voice echo + mid-fade + 2-pass loudnorm
        let mut aud = base_clip("aud", "v1", "video", &video_src.to_string_lossy(), 0.0, 3.5);
        aud.source_start = 0.2;
        aud.source_duration = Some(4.0);
        aud.voice_effect = "echo".into();
        aud.fade_in = 1.0;
        aud.fade_out = 1.0;
        let mut mp3_proj = base_project(&dir, base_tracks(), vec![aud]);
        mp3_proj.range_in = Some(0.4);
        mp3_proj.range_out = Some(3.0);
        let mp3_res = export_studio_with_progress(mp3_proj, StudioExportMode::AudioMp3, |_| {})
            .expect("MP3 export with echo + mid-fade + loudnorm should succeed");
        assert!(mp3_res.size_bytes > 5_000, "MP3 unexpectedly tiny: {}", mp3_res.size_bytes);
    }

    #[test]
    fn capped_reverse_dims_prevents_oom_on_high_res_or_60fps() {
        // Short 720p 30fps stays at native dims
        assert_eq!(capped_reverse_dims(1280, 720, 30.0, 10.0, false).unwrap(), (1280, 720));
        // 4K 30fps 45s would be ~16.8 GB raw; must downscale strictly within 1.5 GB budget
        let (cw, ch) = capped_reverse_dims(3840, 2160, 30.0, 45.0, false).unwrap();
        assert!(cw <= 1280 && ch <= 720 && cw % 2 == 0 && ch % 2 == 0);
        assert!((cw as f64) * (ch as f64) * 1.5 * 30.0 * 45.0 <= MAX_REVERSED_BUFFER_BYTES);
        // 10-bit 1080p 60fps 45s would be ~16.8 GB raw and falls below 640p floor -> rejected cleanly
        assert!(capped_reverse_dims(1920, 1080, 60.0, 45.0, true).is_err());
        // 10-bit 1080p 60fps 20s caps cleanly within 1.5 GB budget
        let (cw10, ch10) = capped_reverse_dims(1920, 1080, 60.0, 20.0, true).unwrap();
        assert!(cw10 < 1920 && ch10 < 1080 && cw10 % 2 == 0 && ch10 % 2 == 0);
        assert!((cw10 as f64) * (ch10 as f64) * 3.0 * 60.0 * 20.0 <= MAX_REVERSED_BUFFER_BYTES);
    }
}

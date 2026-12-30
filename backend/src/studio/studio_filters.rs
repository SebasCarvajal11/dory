use std::fs;
use std::path::Path;

use serde::Serialize;

use crate::core::studio_models::{StudioClip, StudioProject};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LutCubeData {
    pub size: usize,
    pub data: Vec<f32>,
    pub domain_min: [f32; 3],
    pub domain_max: [f32; 3],
}

pub async fn load_lut_cube(path: String) -> Result<LutCubeData, String> {
    crate::core::session::spawn_blocking_in_session(move || {
        let p = Path::new(&path);
        if !p.exists() {
            return Err("El archivo LUT .cube no existe.".to_string());
        }
        let raw = fs::read_to_string(p).map_err(|e| format!("No se pudo leer el LUT: {e}"))?;
        let mut size: usize = 0;
        let mut values: Vec<f32> = Vec::new();
        let mut domain_min = [0.0_f32, 0.0, 0.0];
        let mut domain_max = [1.0_f32, 1.0, 1.0];
        let parse_vec3 = |rest: &str| -> Option<[f32; 3]> {
            let mut it = rest.split_whitespace();
            Some([
                it.next()?.parse::<f32>().ok()?,
                it.next()?.parse::<f32>().ok()?,
                it.next()?.parse::<f32>().ok()?,
            ])
        };
        for line in raw.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            if let Some(rest) = trimmed.strip_prefix("LUT_3D_SIZE") {
                size = rest.trim().parse::<usize>().map_err(|_| "Tamaño de LUT inválido.".to_string())?;
                if !(2..=65).contains(&size) {
                    return Err(format!("Tamaño de LUT no soportado: {size}"));
                }
                values.reserve(size * size * size * 3);
                continue;
            }
            if let Some(rest) = trimmed.strip_prefix("DOMAIN_MIN") {
                if let Some(v) = parse_vec3(rest) {
                    domain_min = v;
                }
                continue;
            }
            if let Some(rest) = trimmed.strip_prefix("DOMAIN_MAX") {
                if let Some(v) = parse_vec3(rest) {
                    domain_max = v;
                }
                continue;
            }
            if trimmed.starts_with("TITLE") || trimmed.starts_with("LUT_1D_") {
                continue;
            }
            let mut parts = trimmed.split_whitespace();
            let (Some(r), Some(g), Some(b)) = (parts.next(), parts.next(), parts.next()) else {
                continue;
            };
            if let (Ok(rv), Ok(gv), Ok(bv)) = (r.parse::<f32>(), g.parse::<f32>(), b.parse::<f32>()) {
                values.push(rv.clamp(0.0, 1.0));
                values.push(gv.clamp(0.0, 1.0));
                values.push(bv.clamp(0.0, 1.0));
            }
        }
        if size == 0 || values.len() != size * size * size * 3 {
            return Err("El archivo .cube no contiene una tabla 3D válida.".to_string());
        }
        for i in 0..3 {
            if !domain_min[i].is_finite() || !domain_max[i].is_finite() || domain_max[i] <= domain_min[i] {
                domain_min[i] = 0.0;
                domain_max[i] = 1.0;
            }
        }
        Ok(LutCubeData { size, data: values, domain_min, domain_max })
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn escape_filter_path(path: &Path) -> String {
    path.to_string_lossy()
        .replace('\\', "/")
        .replace(':', "\\:")
        .replace('\'', "'\\\\''")
}

pub fn geom_filter_for(c: &StudioClip) -> String {
    let mut parts = Vec::new();
    if c.flip_h {
        parts.push("hflip");
    }
    match c.rotation.rem_euclid(360) {
        90 => parts.push("transpose=1"),
        180 => parts.push("hflip,vflip"),
        270 => parts.push("transpose=2"),
        _ => {}
    }
    parts.join(",")
}

pub fn normalized_crop_rect(c: &StudioClip) -> (f64, f64, f64, f64) {
    let cx = (c.crop_x.clamp(0.0, 0.9) * 10_000.0).floor() / 10_000.0;
    let cy = (c.crop_y.clamp(0.0, 0.9) * 10_000.0).floor() / 10_000.0;
    let max_w = (1.0 - cx).max(0.0);
    let max_h = (1.0 - cy).max(0.0);
    let cw = (c.crop_w.clamp(0.08_f64.min(max_w), max_w) * 10_000.0).floor() / 10_000.0;
    let ch = (c.crop_h.clamp(0.08_f64.min(max_h), max_h) * 10_000.0).floor() / 10_000.0;
    (cx, cy, cw, ch)
}

pub fn motion_filter_for(
    c: &StudioClip,
    w: u32,
    h: u32,
    fps_f64: f64,
    fps_str: &str,
    full_dur: f64,
    trim_head: f64,
    fit_mode: &str,
) -> Option<String> {
    let dur = full_dur.max(0.2);
    let head = trim_head.max(0.0);
    let frames = (dur * fps_f64.max(1.0)).max(1.0);
    let head_frames = head * fps_f64.max(1.0);
    let base_fit = match fit_mode {
        "cover" => format!("scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}"),
        _ => format!("format=yuva420p,scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=black@0"),
    };
    let pw = (((w as f64) * 1.16) / 2.0).floor() as u32 * 2;
    let ph = (((h as f64) * 1.16) / 2.0).floor() as u32 * 2;
    match c.motion.as_str() {
        "zoom-in" => Some(format!(
            "fps={fps_str},{base_fit},zoompan=z='min(1.16,1+0.16*(on+{head_frames:.2})/{frames:.2})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s={w}x{h}:fps={fps_str}"
        )),
        "zoom-out" => Some(format!(
            "fps={fps_str},{base_fit},zoompan=z='max(1.0,1.16-0.16*(on+{head_frames:.2})/{frames:.2})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s={w}x{h}:fps={fps_str}"
        )),
        "pan-left" => Some(format!(
            "fps={fps_str},{base_fit},scale={pw}:{ph},crop={w}:{h}:x='(iw-ow)*min(1,(t+{head:.3})/{dur:.3})':y='(ih-oh)/2'"
        )),
        "pan-right" => Some(format!(
            "fps={fps_str},{base_fit},scale={pw}:{ph},crop={w}:{h}:x='(iw-ow)*(1-min(1,(t+{head:.3})/{dur:.3}))':y='(ih-oh)/2'"
        )),
        _ => None,
    }
}

pub fn free_motion_exprs(c: &StudioClip, ts: f64, full_dur: f64, trim_head: f64) -> Option<(String, Option<String>)> {
    let dur = full_dur.max(0.2);
    let origin_ts = ts - trim_head.max(0.0);
    let p = format!("clip((t-({origin_ts:.3}))/{dur:.3},0,1)");
    // Match motion_filter_for pan amplitude: +/-8% of unscaled frame width (= edge-to-edge of 1.16x zoom)
    match c.motion.as_str() {
        "zoom-in" => Some((format!("(1+0.16*{p})"), None)),
        "zoom-out" => Some((format!("(1.16-0.16*{p})"), None)),
        "pan-left" => Some(("1.16".into(), Some(format!("(w/1.16)*(0.079-0.158*{p})")))),
        "pan-right" => Some(("1.16".into(), Some(format!("(w/1.16)*(-0.079+0.158*{p})")))),
        _ => None,
    }
}

pub fn crop_filter_for(c: &StudioClip) -> Option<String> {
    let (cx, cy, cw, ch) = normalized_crop_rect(c);
    if cx < 0.002 && cy < 0.002 && cw > 0.998 && ch > 0.998 {
        return None;
    }
    Some(format!(
        "crop=w='max(2,trunc(min(iw*{cw:.4},iw-min(iw-2,trunc(iw*{cx:.4})))/2)*2)':h='max(2,trunc(min(ih*{ch:.4},ih-min(ih-2,trunc(ih*{cy:.4})))/2)*2)':x='min(iw-ow,trunc(iw*{cx:.4}))':y='min(ih-oh,trunc(ih*{cy:.4}))'"
    ))
}

pub fn transition_spec(
    c: &StudioClip,
    ts: f64,
    base_x: &str,
    base_y: &str,
    eff_dur: f64,
    trim_head: f64,
) -> (String, String, String) {
    let head = trim_head.max(0.0);
    let full_dur = eff_dur + head;
    let td = c.transition_dur.clamp(0.15, (full_dur * 0.85).max(0.2));
    if head >= td - 0.005 {
        return ("".into(), base_x.into(), base_y.into());
    }
    let origin_ts = ts - head;
    let prog = format!("pow(1-clip((t-({origin_ts:.3}))/{td:.3},0,1),2)");
    match c.transition_in.as_str() {
        "dissolve" | "fade" => {
            let f = if head <= 0.001 {
                format!(",format=yuva420p,fade=t=in:st={ts:.3}:d={td:.3}:alpha=1")
            } else {
                format!(",format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='alpha(X,Y)*clip((T-({origin_ts:.3}))/{td:.3},0,1)'")
            };
            (f, base_x.into(), base_y.into())
        }
        "slideleft" => ("".into(), format!("{base_x}+W*{prog}"), base_y.into()),
        "slideright" => ("".into(), format!("{base_x}-W*{prog}"), base_y.into()),
        "slideup" => ("".into(), base_x.into(), format!("{base_y}+H*{prog}")),
        "zoom" => {
            let fd = (td * 0.75).max(0.15);
            let alpha_part = if head <= 0.001 {
                format!(",format=yuva420p,fade=t=in:st={ts:.3}:d={fd:.3}:alpha=1")
            } else if head < fd - 0.005 {
                format!(",format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='alpha(X,Y)*clip((T-({origin_ts:.3}))/{fd:.3},0,1)'")
            } else {
                String::new()
            };
            (
                format!(",scale=w='max(2,trunc(iw*(0.92+0.08*clip((t-({origin_ts:.3}))/{td:.3},0,1))/2)*2)':h='max(2,trunc(ih*(0.92+0.08*clip((t-({origin_ts:.3}))/{td:.3},0,1))/2)*2)':eval=frame{alpha_part}"),
                base_x.into(),
                format!("{base_y}+H*0.07*{prog}"),
            )
        }
        _ => ("".into(), base_x.into(), base_y.into()),
    }
}

pub fn scale_to_ref_expr(src_lbl: &str, ref_lbl: &str, out_lbl: &str, flags: &str) -> String {
    if crate::core::ffmpeg_bin::ffmpeg_supports_scale_rw() {
        format!("[{src_lbl}][{ref_lbl}]scale=w=rw:h=rh:flags={flags}[{out_lbl}]")
    } else {
        format!("[{src_lbl}][{ref_lbl}]scale2ref=flags={flags}[{out_lbl}][{out_lbl}_r];[{out_lbl}_r]nullsink")
    }
}

pub fn push_mask_stage(fc: &mut Vec<String>, src_lbl: &str, out_lbl: &str, mask: &str, idx: usize) -> bool {
    let expr = match mask {
        "circle" => "if(lte(pow(X-W/2,2)+pow(Y-H/2,2),pow(min(W,H)*0.48,2)),lum(X,Y),0)",
        "rounded" => "if(lte(pow(max(0,abs(X-W/2)-(W*0.5-min(W,H)*0.16)),2)+pow(max(0,abs(Y-H/2)-(H*0.5-min(W,H)*0.16)),2),pow(min(W,H)*0.16,2)),lum(X,Y),0)",
        "linear" => "lum(X,Y)*clip((H-Y)/(H*0.45),0,1)",
        _ => return false,
    };
    fc.push(format!("[{src_lbl}]format=yuva420p,split=3[mc{idx}][mref{idx}][ma{idx}]"));
    fc.push(format!(
        "[ma{idx}]alphaextract,scale='max(32,trunc(iw/4/2)*2)':'max(32,trunc(ih/4/2)*2)',format=gray,geq=lum='{expr}'[mq{idx}]"
    ));
    fc.push(scale_to_ref_expr(&format!("mq{idx}"), &format!("mref{idx}"), &format!("ms{idx}"), "bilinear"));
    fc.push(format!("[mc{idx}][ms{idx}]alphamerge[{out_lbl}]"));
    true
}

pub fn voice_filters_for(c: &StudioClip) -> Vec<&'static str> {
    let mut parts = Vec::new();
    match c.voice_eq.as_str() {
        "natural" => parts.push("highpass=f=75,equalizer=f=220:width_type=o:width=1.5:g=-1.5,equalizer=f=3200:width_type=o:width=1.5:g=1.5"),
        "podcast" => parts.push("highpass=f=85,equalizer=f=160:width_type=o:width=1.2:g=3.0,equalizer=f=3500:width_type=o:width=1.5:g=2.5,acompressor=threshold=-18dB:ratio=4:attack=15:release=180:makeup=3dB"),
        "clarity" => parts.push("highpass=f=100,equalizer=f=280:width_type=o:width=1.5:g=-2.5,equalizer=f=4200:width_type=o:width=1.5:g=3.5,acompressor=threshold=-20dB:ratio=3:attack=12:release=150:makeup=2dB"),
        "broadcast" => parts.push("highpass=f=85,adeclick,afftdn=nf=-22,deesser=i=0.35:m=0.5:f=0.5,equalizer=f=180:width_type=o:width=1.4:g=2.5,equalizer=f=3600:width_type=o:width=1.5:g=3.0,acompressor=threshold=-18dB:ratio=4:attack=12:release=160:makeup=3dB"),
        _ => {}
    }
    match c.voice_effect.as_str() {
        "radio" => parts.push("highpass=f=320,lowpass=f=3200,acompressor=threshold=-16dB:ratio=5:makeup=3dB"),
        "phone" => parts.push("highpass=f=450,lowpass=f=2800,equalizer=f=1200:width_type=o:width=1:g=4"),
        "deep" => parts.push("aresample=48000,asetrate=48000*0.80,aresample=48000,atempo=1.25"),
        "high" => parts.push("aresample=48000,asetrate=48000*1.25,aresample=48000,atempo=0.80"),
        _ => {}
    }
    parts
}

/// Echo tail filter applied AFTER clip afade so the tail rings out naturally instead of being silenced by fade-out.
pub fn voice_echo_filter_for(c: &StudioClip) -> Option<&'static str> {
    if c.voice_effect == "echo" {
        Some("apad=pad_dur=0.45,aecho=0.8:0.85:180:0.32")
    } else {
        None
    }
}

pub fn chroma_filter_for(c: &StudioClip) -> Option<String> {
    if !c.chroma_enabled {
        return None;
    }
    let hex = c.chroma_color.trim_start_matches('#');
    let safe_hex = if hex.len() == 6 && hex.chars().all(|ch| ch.is_ascii_hexdigit()) { hex } else { "00FF00" };
    let sim = c.chroma_similarity.clamp(0.05, 0.55);
    let blend = c.chroma_blend.clamp(0.0, 0.35);
    Some(format!("chromakey=0x{safe_hex}:{sim:.2}:{blend:.2}"))
}

pub fn build_duck_expr(p: &StudioProject, out_start: f64, out_end: f64) -> Option<String> {
    if !p.auto_ducking {
        return None;
    }
    let any_solo = p.tracks.iter().any(|t| t.solo);
    let hidden: std::collections::HashSet<&str> = p.tracks.iter().filter(|t| t.hidden).map(|t| t.id.as_str()).collect();
    let muted: std::collections::HashSet<&str> = p.tracks.iter().filter(|t| t.muted || (any_solo && !t.solo)).map(|t| t.id.as_str()).collect();
    let spans: Vec<(f64, f64)> = {
        let subs: Vec<(f64, f64)> = p.clips.iter()
            .filter(|c| c.kind == "subtitle" && !hidden.contains(c.track_id.as_str()) && c.duration > 0.1)
            .map(|c| (c.timeline_start, c.timeline_start + c.duration))
            .collect();
        if !subs.is_empty() {
            subs
        } else {
            p.clips.iter()
                .filter(|c| c.kind == "video" && c.has_embedded_audio && !c.muted && !hidden.contains(c.track_id.as_str()) && !muted.contains(c.track_id.as_str()) && c.duration > 0.1)
                .map(|c| (c.timeline_start, c.timeline_start + c.duration))
                .collect()
        }
    };
    let mut raw: Vec<(f64, f64)> = spans
        .into_iter()
        .filter(|(s, e)| *e > out_start && *s < out_end)
        .map(|(s, e)| ((s - out_start).max(0.0), (e - out_start).max(0.0)))
        .collect();
    raw.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    // Merge overlapping/adjacent speech windows (0.35s gap) for smooth ducking and compact expressions
    let mut merged: Vec<(f64, f64)> = Vec::new();
    for (s, e) in raw {
        if let Some(last) = merged.last_mut() {
            if s <= last.1 + 0.35 {
                last.1 = last.1.max(e);
                continue;
            }
        }
        merged.push((s, e));
    }
    let terms: Vec<String> = merged
        .into_iter()
        .take(250)
        .map(|(s, e)| format!("between(t,{s:.2},{e:.2})"))
        .collect();
    if terms.is_empty() { None } else { Some(terms.join("+")) }
}

pub fn color_eq(p: &StudioProject, lut_staged: Option<&Path>) -> String {
    let is_bw = p.filter_preset == "bw";
    let (mut b, mut c, mut s) = (p.brightness, p.contrast, p.saturation);
    let mut parts = Vec::new();
    if let Some(lp) = lut_staged {
        parts.push(format!("lut3d='{}'", escape_filter_path(lp)));
    }
    match p.filter_preset.as_str() {
        "cinema" => { c *= 1.12; s *= 0.88; b -= 0.02; }
        "warm" => { s *= 1.12; b += 0.02; }
        "cold" => { s *= 0.92; c *= 1.05; }
        "bw" => { s = 0.0; c *= 1.2; }
        "vintage" => { s *= 0.72; c *= 0.95; b += 0.03; }
        "vivid" => { s *= 1.32; c *= 1.08; }
        "matte" => { c *= 0.88; s *= 0.86; b += 0.04; }
        _ => {}
    }
    if is_bw { s = 0.0; }
    parts.push(format!("eq=brightness={b:.3}:contrast={c:.3}:saturation={s:.3}"));
    if !is_bw && p.filter_preset == "warm" {
        parts.push("colorbalance=rs=0.06:gs=0.01:bs=-0.05".into());
    } else if !is_bw && (p.filter_preset == "cold" || p.filter_preset == "cinema") {
        parts.push("colorbalance=rs=-0.04:gs=0.01:bs=0.06".into());
    }
    let temp = if is_bw { 0.0 } else { p.temperature.clamp(-1.0, 1.0) * 0.28 };
    let tint = if is_bw { 0.0 } else { p.tint.clamp(-1.0, 1.0) * 0.25 };
    let sh = p.shadows.clamp(-0.5, 0.5) * 0.4;
    let hi = p.highlights.clamp(-0.5, 0.5) * 0.4;
    if temp.abs() > 0.005 || tint.abs() > 0.005 || sh.abs() > 0.005 || hi.abs() > 0.005 {
        parts.push(format!(
            "colorbalance=rm={temp:.3}:gm={:.3}:bm={:.3}:rs={sh:.3}:gs={sh:.3}:bs={sh:.3}:rh={hi:.3}:gh={hi:.3}:bh={hi:.3}",
            -tint, -temp
        ));
    }
    if p.sharpness > 0.05 {
        let amt = (p.sharpness.clamp(0.0, 2.0) * 1.1).min(2.2);
        parts.push(format!("unsharp=5:5:{amt:.2}:5:5:0.0"));
    }
    if p.vignette {
        parts.push("vignette=PI/4.5".into());
    }
    parts.join(",")
}

pub fn has_clip_color_adjust(c: &StudioClip) -> bool {
    let Some(ca) = c.color_adjust.as_ref() else { return false };
    let preset = ca.filter_preset.as_deref().unwrap_or("none");
    preset != "none"
        || ca.brightness.abs() > 0.005
        || (ca.contrast - 1.0).abs() > 0.005
        || (ca.saturation - 1.0).abs() > 0.005
        || ca.temperature.abs() > 0.005
        || ca.tint.abs() > 0.005
        || ca.shadows.abs() > 0.005
        || ca.highlights.abs() > 0.005
        || ca.sharpness > 0.05
}

pub fn post_color_only(p: &StudioProject) -> Option<String> {
    if p.vignette {
        Some("vignette=PI/4.5".into())
    } else {
        None
    }
}

pub fn effective_clip_color_eq(p: &StudioProject, c: &StudioClip, lut_staged: Option<&Path>) -> String {
    let ca = c.color_adjust.as_ref();
    let cp = ca.and_then(|x| x.filter_preset.as_deref()).unwrap_or("none");
    let is_bw = p.filter_preset == "bw" || cp == "bw";
    let (mut b, mut ct, mut s) = (
        p.brightness + ca.map(|x| x.brightness.clamp(-0.4, 0.4)).unwrap_or(0.0),
        p.contrast * ca.map(|x| x.contrast.clamp(0.6, 1.6)).unwrap_or(1.0),
        p.saturation * ca.map(|x| x.saturation.clamp(0.0, 2.0)).unwrap_or(1.0),
    );
    let mut parts = Vec::new();
    // Apply 3D LUT BEFORE eq/colorbalance/sharpness to match WebGL preview & composite color_eq order
    if let Some(lp) = lut_staged {
        parts.push(format!("lut3d='{}'", escape_filter_path(lp)));
    }
    for preset in [p.filter_preset.as_str(), cp] {
        match preset {
            "cinema" => { ct *= 1.12; s *= 0.88; b -= 0.02; }
            "warm" => { s *= 1.12; b += 0.02; }
            "cold" => { s *= 0.92; ct *= 1.05; }
            "bw" => { s = 0.0; ct *= 1.2; }
            "vintage" => { s *= 0.72; ct *= 0.95; b += 0.03; }
            "vivid" => { s *= 1.32; ct *= 1.08; }
            "matte" => { ct *= 0.88; s *= 0.86; b += 0.04; }
            _ => {}
        }
    }
    if is_bw { s = 0.0; }
    parts.push(format!("eq=brightness={b:.3}:contrast={ct:.3}:saturation={s:.3}"));
    if !is_bw {
        let mut rs = 0.0_f64;
        let mut gs = 0.0_f64;
        let mut bs = 0.0_f64;
        for preset in [p.filter_preset.as_str(), cp] {
            if preset == "warm" { rs += 0.06; gs += 0.01; bs -= 0.05; }
            else if preset == "cold" || preset == "cinema" { rs -= 0.04; gs += 0.01; bs += 0.06; }
        }
        let temp = (p.temperature + ca.map(|x| x.temperature).unwrap_or(0.0)).clamp(-1.0, 1.0) * 0.28;
        let tint = (p.tint + ca.map(|x| x.tint).unwrap_or(0.0)).clamp(-1.0, 1.0) * 0.25;
        let sh = (p.shadows + ca.map(|x| x.shadows).unwrap_or(0.0)).clamp(-0.5, 0.5) * 0.4;
        let hi = (p.highlights + ca.map(|x| x.highlights).unwrap_or(0.0)).clamp(-0.5, 0.5) * 0.4;
        if temp.abs() > 0.005 || tint.abs() > 0.005 || (rs + sh).abs() > 0.005 || (gs + sh).abs() > 0.005 || (bs + sh).abs() > 0.005 || hi.abs() > 0.005 {
            parts.push(format!(
                "colorbalance=rm={temp:.3}:gm={:.3}:bm={:.3}:rs={:.3}:gs={:.3}:bs={:.3}:rh={hi:.3}:gh={hi:.3}:bh={hi:.3}",
                -tint, -temp, rs + sh, gs + sh, bs + sh
            ));
        }
    } else {
        let sh = (p.shadows + ca.map(|x| x.shadows).unwrap_or(0.0)).clamp(-0.5, 0.5) * 0.4;
        let hi = (p.highlights + ca.map(|x| x.highlights).unwrap_or(0.0)).clamp(-0.5, 0.5) * 0.4;
        if sh.abs() > 0.005 || hi.abs() > 0.005 {
            parts.push(format!("colorbalance=rs={sh:.3}:gs={sh:.3}:bs={sh:.3}:rh={hi:.3}:gh={hi:.3}:bh={hi:.3}"));
        }
    }
    let sharp = (p.sharpness + ca.map(|x| x.sharpness).unwrap_or(0.0)).clamp(0.0, 2.0);
    if sharp > 0.05 {
        let amt = (sharp * 1.1).min(2.2);
        parts.push(format!("unsharp=5:5:{amt:.2}:5:5:0.0"));
    }
    parts.join(",")
}

pub fn push_blur_regions_stage(
    fc: &mut Vec<String>,
    in_lbl: &str,
    p: &StudioProject,
    w: u32,
    h: u32,
    out_start: f64,
    out_end: f64,
) -> String {
    if p.blur_regions.is_empty() || w < 16 || h < 16 {
        return in_lbl.to_string();
    }
    let mut cur = in_lbl.to_string();
    for (idx, reg) in p.blur_regions.iter().enumerate() {
        let raw_end = reg.start + reg.duration;
        if raw_end <= out_start + 0.02 || reg.start >= out_end - 0.02 {
            continue;
        }
        let ts = (reg.start.max(out_start) - out_start).max(0.0);
        let te = (raw_end.min(out_end) - out_start).max(ts + 0.05);

        let bw = (((reg.width_pct.clamp(4.0, 100.0) / 100.0) * w as f64).round() as u32).max(8);
        let bh = (((reg.height_pct.clamp(4.0, 100.0) / 100.0) * h as f64).round() as u32).max(8);
        let cx = (reg.pos_x.clamp(0.0, 100.0) / 100.0) * w as f64;
        let cy = (reg.pos_y.clamp(0.0, 100.0) / 100.0) * h as f64;
        let raw_x = (cx - bw as f64 / 2.0).round() as i32;
        let raw_y = (cy - bh as f64 / 2.0).round() as i32;
        let x0 = raw_x.max(0) as u32;
        let y0 = raw_y.max(0) as u32;
        let x1 = (raw_x + bw as i32).min(w as i32).max(x0 as i32 + 2) as u32;
        let y1 = (raw_y + bh as i32).min(h as i32).max(y0 as i32 + 2) as u32;
        let cw = (((x1 - x0) / 2) * 2).max(8).min(w - x0);
        let ch = (((y1 - y0) / 2) * 2).max(8).min(h - y0);
        if cw < 8 || ch < 8 || x0 + cw > w || y0 + ch > h {
            continue;
        }
        let strength = reg.strength.clamp(1.0, 10.0);
        let is_circle = reg.shape == "circle";
        let next_lbl = format!("vpriv{idx}");

        if reg.mode == "solid" && !is_circle {
            let hex = reg.color.as_deref().unwrap_or("#090a0d").trim_start_matches('#');
            let safe_hex = if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) { hex } else { "090a0d" };
            fc.push(format!(
                "[{cur}]drawbox=x={x0}:y={y0}:w={cw}:h={ch}:color=0x{safe_hex}@1:t=fill:enable='between(t,{ts:.3},{te:.3})'[{next_lbl}]"
            ));
            cur = next_lbl;
            continue;
        }

        let main_lbl = format!("pmain{idx}");
        let src_lbl = format!("psrc{idx}");
        let fx_lbl = format!("pfx{idx}");
        fc.push(format!("[{cur}]split=2[{main_lbl}][{src_lbl}]"));
        let fx_chain = match reg.mode.as_str() {
            "pixel" => {
                let block = (4.0 + strength * 2.8).round() as u32;
                let tw = (cw / block.max(4)).max(2);
                let th = (ch / block.max(4)).max(2);
                format!("crop={cw}:{ch}:{x0}:{y0},scale={tw}:{th}:flags=neighbor,scale={cw}:{ch}:flags=neighbor")
            }
            "solid" => {
                let hex = reg.color.as_deref().unwrap_or("#090a0d").trim_start_matches('#');
                let safe_hex = if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) { hex } else { "090a0d" };
                format!("crop={cw}:{ch}:{x0}:{y0},drawbox=x=0:y=0:w=iw:h=ih:color=0x{safe_hex}@1:t=fill")
            }
            _ => {
                // Safe luma/chroma radius cap for boxblur on small crops (avoids FFmpeg invalid chroma radius errors)
                let max_r = (cw.min(ch) / 4).max(1);
                let rad = ((2.0 + strength * 2.4).round() as u32).min(max_r);
                format!(
                    "crop={cw}:{ch}:{x0}:{y0},boxblur=luma_radius={rad}:luma_power=2:chroma_radius={rad}:chroma_power=2:enable='between(t,{ts:.3},{te:.3})'"
                )
            }
        };

        if is_circle {
            let masked_lbl = format!("pmsk{idx}");
            fc.push(format!(
                "[{src_lbl}]{fx_chain},format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='if(lte(pow((X-W/2)/(W/2),2)+pow((Y-H/2)/(H/2),2),1),255,0)':enable='between(t,{ts:.3},{te:.3})'[{masked_lbl}]"
            ));
            fc.push(format!(
                "[{main_lbl}][{masked_lbl}]overlay=x={x0}:y={y0}:enable='between(t,{ts:.3},{te:.3})':eof_action=pass[{next_lbl}]"
            ));
        } else {
            fc.push(format!("[{src_lbl}]{fx_chain}[{fx_lbl}]"));
            fc.push(format!(
                "[{main_lbl}][{fx_lbl}]overlay=x={x0}:y={y0}:enable='between(t,{ts:.3},{te:.3})':eof_action=pass[{next_lbl}]"
            ));
        }
        cur = next_lbl;
    }
    cur
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_clip() -> StudioClip {
        serde_json::from_value(serde_json::json!({
            "id": "c1",
            "trackId": "v1",
            "kind": "video",
            "timelineStart": 0.0,
            "duration": 10.0,
            "sourceStart": 0.0
        }))
        .unwrap()
    }

    #[test]
    fn crop_filter_prevents_zero_size_and_overflow() {
        let mut c = base_clip();
        c.crop_x = 0.33336;
        c.crop_w = 0.66664;
        c.crop_y = 0.0;
        c.crop_h = 0.08;
        let (cx, _cy, cw, _ch) = normalized_crop_rect(&c);
        assert!(cx + cw <= 1.0, "cx+cw={} exceeded 1.0", cx + cw);
        let f = crop_filter_for(&c).expect("should emit crop filter");
        assert!(f.contains("max(2,"), "must clamp min width/height >= 2: {f}");
        assert!(f.contains("min(iw-ow,"), "must clamp x inside bounds: {f}");
    }

    #[test]
    fn transition_spec_skips_completed_and_offsets_trimmed_head() {
        let mut c = base_clip();
        c.transition_in = "dissolve".into();
        c.transition_dur = 1.0;
        let (completed, _, _) = transition_spec(&c, 0.0, "0", "0", 5.0, 2.0);
        assert!(completed.is_empty(), "transition after trim_head>=td must be empty");

        let (partial, _, _) = transition_spec(&c, 0.0, "0", "0", 5.0, 0.4);
        assert!(partial.contains("geq="), "trimmed fade must evaluate continuously from trim_head: {partial}");
        assert!(partial.contains("-0.400"), "must reference negative origin_ts: {partial}");

        let (untrimmed, _, _) = transition_spec(&c, 0.0, "0", "0", 5.0, 0.0);
        assert!(untrimmed.contains("fade=t=in:st=0.000:d=1.000"), "untrimmed should use fast fade: {untrimmed}");
    }

    #[test]
    fn motion_filter_uses_full_dur_trim_head_and_fractional_fps() {
        let mut c = base_clip();
        c.motion = "zoom-in".into();
        let mf = motion_filter_for(&c, 1920, 1080, 29.97, "29.970", 10.0, 3.0, "cover").unwrap();
        assert!(mf.contains("fps=29.970"), "should use fractional fps: {mf}");
        assert!(mf.contains("on+89.91"), "should offset zoompan frame by trim_head: {mf}");
        assert!(mf.contains("/299.70"), "should divide by full duration frames: {mf}");
    }

    #[test]
    fn voice_echo_split_out_of_pre_fade_filters() {
        let mut c = base_clip();
        c.voice_effect = "echo".into();
        assert!(voice_filters_for(&c).is_empty());
        assert!(voice_echo_filter_for(&c).is_some_and(|s| s.contains("aecho")));
    }
}

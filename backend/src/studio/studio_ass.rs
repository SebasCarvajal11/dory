use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use crate::studio::studio_emojis::extract_emojis_and_strip;
use crate::core::studio_models::{StudioClip, StudioSubStyle};

pub fn hex_to_ass(hex: &str, alpha: u8) -> String {
    let c = hex.trim_start_matches('#');
    if c.len() != 6 || !c.chars().all(|ch| ch.is_ascii_hexdigit()) {
        return format!("&H{alpha:02X}FFFFFF");
    }
    format!("&H{alpha:02X}{}{}{}", &c[4..6], &c[2..4], &c[0..2]).to_uppercase()
}

pub fn ass_ts(sec: f64) -> String {
    let cs = (sec.max(0.0) * 100.0).round() as u64;
    format!(
        "{}:{:02}:{:02}.{:02}",
        cs / 360_000,
        (cs % 360_000) / 6_000,
        (cs % 6_000) / 100,
        cs % 100
    )
}

pub fn escape_ass_text(input: &str) -> String {
    input
        .replace('\\', "\u{FF3C}")
        .replace('{', "\u{FF5B}")
        .replace('}', "\u{FF5D}")
        .replace('\r', "")
        .replace('\n', "\\N")
}

fn anim_tag(style: &StudioSubStyle, w: u32, h: u32, mv: u32) -> String {
    match style.animation.as_str() {
        "pop" => r"{\fscx75\fscy75\t(0,130,\fscx108\fscy108)\t(130,210,\fscx100\fscy100)}".into(),
        "elastic" => r"{\fscx70\fscy70\t(0,95,\fscx114\fscy114)\t(95,155,\fscx96\fscy96)\t(155,220,\fscx100\fscy100)}".into(),
        "fade" => r"{\fad(150,130)}".into(),
        "slide" => {
            let x = w / 2;
            let y = match style.position.as_str() {
                "top" => mv,
                "center" => h / 2,
                _ => h.saturating_sub(mv),
            };
            let y0 = y.saturating_add((h as f64 * 0.025).round() as u32);
            format!(r"{{\fad(120,100)\move({x},{y0},{x},{y},0,180)}}")
        }
        _ => String::new(),
    }
}

fn build_sub_body(c: &StudioClip, style: &StudioSubStyle, clip_offset: f64) -> String {
    let emph: std::collections::HashSet<String> = c
        .emphasis_words
        .iter()
        .map(|w| w.trim().to_lowercase().trim_matches(|ch: char| !ch.is_alphanumeric()).to_string())
        .filter(|w| !w.is_empty())
        .collect();
    let base_col = hex_to_ass(&style.text_color, 0);
    let emph_col = hex_to_ass(&style.highlight_color, 0);
    let strip_if_emoji = |raw: &str| -> String { extract_emojis_and_strip(raw).0 };
    let fmt_word = |raw: &str| -> String {
        let no_em = strip_if_emoji(raw);
        let cleaned = escape_ass_text(&no_em);
        let wt = if style.uppercase { cleaned.to_uppercase() } else { cleaned };
        let norm = no_em.trim().to_lowercase().trim_matches(|ch: char| !ch.is_alphanumeric()).to_string();
        if emph.contains(&norm) {
            format!("{{\\c{emph_col}\\fscx112\\fscy112}}{wt}{{\\c{base_col}\\fscx100\\fscy100}}")
        } else {
            wt
        }
    };
    if style.karaoke && !c.words.is_empty() {
        let mut s = String::new();
        let speed = c.speed.max(0.5);
        let src_offset = clip_offset * speed;
        let visible_words: Vec<&crate::core::models::WordTiming> = c.words.iter().filter(|w| w.end > src_offset + 0.01).collect();
        if let Some(first_w) = visible_words.first() {
            let lead = (first_w.start - src_offset).max(0.0);
            if lead > 0.04 {
                let lead_cs = ((lead / speed) * 100.0).round().max(1.0) as u32;
                s.push_str(&format!("{{\\k{lead_cs}}}"));
            }
            let mut cursor = first_w.start.max(src_offset);
            for word in visible_words {
                let gap = word.start - cursor;
                if gap > 0.05 {
                    let gap_cs = ((gap / speed) * 100.0).round().max(1.0) as u32;
                    s.push_str(&format!("{{\\k{gap_cs}}}"));
                    cursor = word.start;
                }
                let target_end = word.end.max(cursor + 0.05);
                let dcs = (((target_end - cursor) / speed) * 100.0).round().max(1.0) as u32;
                cursor = target_end;
                let no_em = strip_if_emoji(&word.word);
                if no_em.is_empty() {
                    s.push_str(&format!("{{\\k{dcs}}}"));
                    continue;
                }
                let cleaned = escape_ass_text(&no_em);
                let wt = if style.uppercase { cleaned.to_uppercase() } else { cleaned };
                let norm = no_em.trim().to_lowercase().trim_matches(|ch: char| !ch.is_alphanumeric()).to_string();
                if emph.contains(&norm) {
                    s.push_str(&format!(
                        "{{\\kf{dcs}\\1c{emph_col}\\2c{emph_col}\\fscx112\\fscy112}}{wt}{{\\1c{emph_col}\\2c{base_col}\\fscx100\\fscy100}} "
                    ));
                } else {
                    s.push_str(&format!("{{\\kf{dcs}}}{wt} "));
                }
            }
        }
        let trimmed = s.trim_end().to_string();
        if !trimmed.is_empty() {
            return trimmed;
        }
    }
    let text_clean = strip_if_emoji(&c.text);
    if !emph.is_empty() {
        return text_clean.split_whitespace().map(fmt_word).collect::<Vec<_>>().join(" ");
    }
    let t = escape_ass_text(&text_clean);
    if style.uppercase { t.to_uppercase() } else { t }
}

pub fn write_studio_ass(
    path: &Path,
    w: u32,
    h: u32,
    style: &StudioSubStyle,
    sub_clips: &[&StudioClip],
    text_clips: &[&StudioClip],
    out_start: f64,
    out_end: f64,
) -> Result<(), String> {
    let align = match style.position.as_str() { "top" => 8, "center" => 5, _ => 2 };
    let mv = if h > w { (h as f64 * 0.19).round() as u32 } else { h / 14 };
    let fsize = ((style.font_size as f64) * (h as f64 / 720.0)).round() as u32;
    let bstyle = if style.bg_box { 3 } else { 1 };
    let text_col = hex_to_ass(&style.text_color, 0);
    let hl_col = hex_to_ass(&style.highlight_color, 0);
    // In ASS/libass \kf karaoke: SecondaryColour is BEFORE highlight, PrimaryColour is AFTER highlight
    let (prim, sec) = if style.karaoke { (hl_col, text_col) } else { (text_col.clone(), text_col) };
    let outl = hex_to_ass(&style.outline_color, if style.bg_box { 0x55 } else { 0 });
    let bold = if style.bold { -1 } else { 0 };
    let anim = anim_tag(style, w, h, mv);

    let mut out = format!(
        "[Script Info]\nScriptType: v4.00+\nPlayResX: {w}\nPlayResY: {h}\nWrapStyle: 0\n\n\
         [V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n\
         Style: Sub,{font},{fsize},{prim},{sec},{outl},&H80000000,{bold},0,0,0,100,100,0,0,{bstyle},{ow},1,{align},40,40,{mv},1\n\
         Style: Txt,{font},{fsize},&H00FFFFFF,&H00FFFFFF,&H59000000,&H59000000,-1,0,0,0,100,100,0,0,3,6,0,5,30,30,30,1\n\n\
         [Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n",
        font = style.font_family.replace(',', " "),
        ow = style.outline_width,
    );

    // Sort and clamp overlaps per subtitle track so simultaneous tracks (e.g. bilingual S1+S2) never truncate each other
    let mut by_track: BTreeMap<&str, Vec<&StudioClip>> = BTreeMap::new();
    for c in sub_clips {
        by_track.entry(c.track_id.as_str()).or_default().push(c);
    }
    for (_, track_subs) in by_track.iter_mut() {
        track_subs.sort_by(|a, b| a.timeline_start.partial_cmp(&b.timeline_start).unwrap_or(std::cmp::Ordering::Equal));
        for (idx, c) in track_subs.iter().enumerate() {
            let raw_end = c.timeline_start + c.duration;
            if c.text.trim().is_empty() || raw_end <= out_start + 0.05 || c.timeline_start >= out_end {
                continue;
            }
            let next_start = track_subs.get(idx + 1).map(|n| n.timeline_start).unwrap_or(f64::INFINITY);
            let eff_start = c.timeline_start.max(out_start);
            let eff_end = raw_end.min(out_end).min(next_start);
            if eff_end - eff_start <= 0.05 {
                continue;
            }
            let clip_offset = (eff_start - c.timeline_start).max(0.0);
            let body = build_sub_body(c, style, clip_offset);
            out.push_str(&format!(
                "Dialogue: 1,{},{},Sub,,0,0,0,,{anim}{body}\n",
                ass_ts(eff_start - out_start),
                ass_ts(eff_end - out_start)
            ));
        }
    }

    for c in text_clips {
        let raw_end = c.timeline_start + c.duration;
        if c.text.trim().is_empty() || raw_end <= out_start + 0.05 || c.timeline_start >= out_end {
            continue;
        }
        let eff_start = c.timeline_start.max(out_start);
        let eff_end = raw_end.min(out_end);
        let px = ((c.pos_x.clamp(5.0, 95.0) / 100.0) * w as f64).round() as u32;
        let py = ((c.pos_y.clamp(5.0, 95.0) / 100.0) * h as f64).round() as u32;
        let scale = c.scale.clamp(0.15, 3.5);
        let tfs = ((c.font_size as f64) * scale * (h as f64 / 720.0)).round().max(10.0) as u32;
        let alpha = ((1.0 - c.opacity.clamp(0.0, 1.0)) * 255.0).round() as u8;
        let col = if c.color.is_empty() { "&H00FFFFFF".into() } else { hex_to_ass(&c.color, 0) };
        let fi_ms = (c.fade_in.max(0.0) * 1000.0).round() as u32;
        let fo_ms = (c.fade_out.max(0.0) * 1000.0).round() as u32;
        let fad_tag = if fi_ms > 0 || fo_ms > 0 {
            format!("\\fad({fi_ms},{fo_ms})")
        } else {
            String::new()
        };
        let rot_norm = c.rotation.rem_euclid(360);
        let rot_tag = if rot_norm != 0 {
            format!("\\frz{}", -rot_norm)
        } else {
            String::new()
        };
        let alpha_tag = if alpha > 0 { format!("\\alpha&H{alpha:02X}&") } else { String::new() };
        let fn_tag = c.font_family.as_deref()
            .filter(|f| !f.trim().is_empty())
            .map(|f| format!("\\fn{}", f.replace(',', " ")))
            .unwrap_or_default();
        let bold_tag = c.font_weight
            .map(|w| if w >= 600 { "\\b1".to_string() } else { "\\b0".to_string() })
            .unwrap_or_default();
        let shift_ms = ((eff_start - c.timeline_start).max(0.0) * 1000.0).round() as i64;
        let full_dur_ms = (c.duration.max(0.05) * 1000.0).round() as i64;
        let is_trimmed = shift_ms > 10 || ((c.timeline_start + c.duration) - eff_end) > 0.01;
        let apply_easing = |u: f64, easing: &str| -> f64 {
            let t = u.clamp(0.0, 1.0);
            match easing {
                "ease-in" => t * t,
                "ease-out" => 1.0 - (1.0 - t) * (1.0 - t),
                "ease-in-out" => {
                    if t < 0.5 { 2.0 * t * t } else { 1.0 - (-2.0 * t + 2.0).powi(2) / 2.0 }
                }
                _ => t,
            }
        };
        let kfs_for = |prop: &str| -> Vec<(i64, f64, &str)> {
            let mut list: Vec<(i64, f64, &str)> = c.keyframes.iter()
                .filter(|k| k.prop == prop)
                .map(|k| ((k.time * 1000.0).round() as i64 - shift_ms, k.value, k.easing.as_str()))
                .collect();
            list.sort_by_key(|(t, _, _)| *t);
            list
        };
        let eval_axis = |kfs: &[(i64, f64, &str)], fallback: f64, t_ms: i64| -> f64 {
            if kfs.is_empty() {
                return fallback;
            }
            if t_ms <= kfs[0].0 { return kfs[0].1; }
            if t_ms >= kfs[kfs.len() - 1].0 { return kfs[kfs.len() - 1].1; }
            for pair in kfs.windows(2) {
                let (t0, v0, e0) = pair[0];
                let (t1, v1, _) = pair[1];
                if t_ms >= t0 && t_ms <= t1 {
                    let f = ((t_ms - t0) as f64 / (t1 - t0).max(1) as f64).clamp(0.0, 1.0);
                    return v0 + (v1 - v0) * apply_easing(f, e0);
                }
            }
            fallback
        };
        let build_kf_tags = |seg_offset_ms: i64, kfs: &[(i64, f64, &str)], is_opacity: bool| -> String {
            if kfs.is_empty() {
                return String::new();
            }
            let fmt_val = |v: f64| -> String {
                if is_opacity {
                    let a = ((1.0 - v.clamp(0.0, 1.0)) * 255.0).round() as u8;
                    format!("\\alpha&H{a:02X}&")
                } else {
                    let base_s = scale.max(0.05);
                    let pct = ((v.clamp(0.15, 3.5) / base_s) * 100.0).round().clamp(10.0, 500.0) as u32;
                    format!("\\fscx{pct}\\fscy{pct}")
                }
            };
            let start_v = eval_axis(kfs, kfs[0].1, seg_offset_ms);
            let mut tags = fmt_val(start_v);
            let mut prev_t = 0i64;
            let mut prev_v = start_v;
            let mut prev_e = kfs[0].2;
            for &(kt, kv, ke) in kfs {
                let rel_t = kt - seg_offset_ms;
                if rel_t <= prev_t {
                    // Keep prev_v = start_v for pre-trim knots so ease-in-out starts from the exact interpolated value at t=0
                    prev_e = ke;
                    continue;
                }
                match prev_e {
                    "ease-in" => tags.push_str(&format!("\\t({},{},2,{})", prev_t, rel_t, fmt_val(kv))),
                    "ease-out" => tags.push_str(&format!("\\t({},{},0.5,{})", prev_t, rel_t, fmt_val(kv))),
                    "ease-in-out" if rel_t - prev_t >= 40 => {
                        let mid_t = (prev_t + rel_t) / 2;
                        let mid_v = (prev_v + kv) * 0.5;
                        tags.push_str(&format!("\\t({},{},2,{})", prev_t, mid_t, fmt_val(mid_v)));
                        tags.push_str(&format!("\\t({},{},0.5,{})", mid_t, rel_t, fmt_val(kv)));
                    }
                    _ => tags.push_str(&format!("\\t({},{},{})", prev_t, rel_t, fmt_val(kv))),
                }
                prev_t = rel_t;
                prev_v = kv;
                prev_e = ke;
            }
            tags
        };

        let ops = kfs_for("opacity");
        let scs = kfs_for("scale");
        let xs = kfs_for("posX");
        let ys = kfs_for("posY");
        let bg_op = c.bg_opacity.unwrap_or(0.65).clamp(0.0, 1.0);
        let bg_a = ((1.0 - bg_op) * 255.0).round() as u8;
        let bg_hex = c.bg_color.as_deref().unwrap_or("#000000");
        // libass ignores alpha bytes inside \3c/\4c — emit explicit \3a/\4a overrides
        let bg_tag = if bg_op <= 0.02 {
            "\\bord0\\3a&HFF&\\4a&HFF&".to_string()
        } else {
            let ass_bg = hex_to_ass(bg_hex, 0);
            format!("\\3c{ass_bg}\\4c{ass_bg}\\3a&H{bg_a:02X}&\\4a&H{bg_a:02X}&")
        };
        let (plain_text, _) = extract_emojis_and_strip(c.text.trim());
        if plain_text.trim().is_empty() {
            continue;
        }
        let body = escape_ass_text(&plain_text);
        let dur_ms = ((eff_end - eff_start) * 1000.0).round().max(50.0) as i64;
        // Preserve visual center around (posX, posY) while honoring multi-line left/right textAlign
        let has_newlines = plain_text.contains('\n');
        let max_line_chars = plain_text.lines().map(|l| l.chars().count()).max().unwrap_or(0);
        let half_est_w = (max_line_chars as f64 * tfs as f64 * 0.27).round() as i32;
        let (an_tag, align_dx) = if has_newlines {
            match c.text_align.as_deref() {
                Some("left") => ("\\an4", -half_est_w),
                Some("right") => ("\\an6", half_est_w),
                _ => ("\\an5", 0),
            }
        } else {
            ("\\an5", 0)
        };
        let clamp_ax = |raw_x: u32| -> u32 {
            (raw_x as i32 + align_dx).clamp(10, w.saturating_sub(10).max(10) as i32) as u32
        };

        let seg_fade_envelope = |seg_a: i64, seg_b: i64| -> String {
            if fi_ms == 0 && fo_ms == 0 {
                return String::new();
            }
            let base_op = c.opacity.clamp(0.0, 1.0);
            let fi = fi_ms as i64;
            let fo = fo_ms as i64;
            let gain_at = |t_ms: i64| -> f64 {
                let full_t = (shift_ms + t_ms).clamp(0, full_dur_ms);
                let g_in = if fi > 0 { (full_t as f64 / fi as f64).clamp(0.0, 1.0) } else { 1.0 };
                let g_out = if fo > 0 { ((full_dur_ms - full_t) as f64 / fo as f64).clamp(0.0, 1.0) } else { 1.0 };
                base_op * g_in.min(g_out)
            };
            let to_alpha = |op: f64| -> String {
                let a = ((1.0 - op.clamp(0.0, 1.0)) * 255.0).round() as u8;
                format!("\\alpha&H{a:02X}&")
            };
            let mut pts: Vec<i64> = vec![seg_a, seg_b];
            let fi_rel = fi - shift_ms;
            if fi > 0 && fi_rel > seg_a && fi_rel < seg_b { pts.push(fi_rel); }
            let fo_start_rel = full_dur_ms.saturating_sub(fo) - shift_ms;
            if fo > 0 && fo_start_rel > seg_a && fo_start_rel < seg_b { pts.push(fo_start_rel); }
            pts.sort();
            pts.dedup();
            let mut tag = to_alpha(gain_at(pts[0]));
            for pair in pts.windows(2) {
                let t0 = pair[0];
                let t1 = pair[1];
                let op0 = gain_at(t0);
                let op1 = gain_at(t1);
                if (op1 - op0).abs() > 0.005 {
                    tag.push_str(&format!("\\t({},{},{})", t0 - seg_a, t1 - seg_a, to_alpha(op1)));
                }
            }
            tag
        };

        if xs.len() >= 2 || ys.len() >= 2 {
            let mut knots: Vec<i64> = vec![0, dur_ms];
            for &(t, _, _) in xs.iter().chain(ys.iter()) {
                if t > 0 && t < dur_ms {
                    knots.push(t);
                }
            }
            knots.sort();
            knots.dedup();
            // Subdivide non-linear segments so ASS \move closely follows ease-in/ease-out/ease-in-out curves
            let has_curve = |t0: i64, t1: i64, kfs: &[(i64, f64, &str)]| -> bool {
                kfs.windows(2).any(|w| w[0].0 < t1 && w[1].0 > t0 && w[0].2 != "linear")
            };
            let mut fine_knots: Vec<i64> = Vec::with_capacity(knots.len() * 3);
            for pair in knots.windows(2) {
                let a = pair[0];
                let b = pair[1];
                fine_knots.push(a);
                if b - a >= 120 && (has_curve(a, b, &xs) || has_curve(a, b, &ys)) {
                    for s in 1..4 {
                        fine_knots.push(a + ((b - a) * s) / 4);
                    }
                }
            }
            fine_knots.push(dur_ms);
            fine_knots.sort();
            fine_knots.dedup();

            for pair in fine_knots.windows(2) {
                let seg_a = pair[0];
                let seg_b = pair[1];
                if seg_b <= seg_a { continue; }
                let px0 = clamp_ax(((eval_axis(&xs, c.pos_x, seg_a).clamp(5.0, 95.0) / 100.0) * w as f64).round() as u32);
                let py0 = ((eval_axis(&ys, c.pos_y, seg_a).clamp(5.0, 95.0) / 100.0) * h as f64).round() as u32;
                let px1 = clamp_ax(((eval_axis(&xs, c.pos_x, seg_b).clamp(5.0, 95.0) / 100.0) * w as f64).round() as u32);
                let py1 = ((eval_axis(&ys, c.pos_y, seg_b).clamp(5.0, 95.0) / 100.0) * h as f64).round() as u32;
                let seg_move = if px0 == px1 && py0 == py1 {
                    format!("\\pos({px0},{py0})")
                } else {
                    format!("\\move({px0},{py0},{px1},{py1},0,{})", seg_b - seg_a)
                };
                let seg_op = build_kf_tags(seg_a, &ops, true);
                let seg_sc = build_kf_tags(seg_a, &scs, false);
                let eff_alpha = if ops.is_empty() {
                    if fi_ms > 0 || fo_ms > 0 {
                        seg_fade_envelope(seg_a, seg_b)
                    } else {
                        alpha_tag.clone()
                    }
                } else {
                    String::new()
                };
                let s_abs = (eff_start + seg_a as f64 / 1000.0) - out_start;
                let e_abs = (eff_start + seg_b as f64 / 1000.0) - out_start;
                out.push_str(&format!(
                    "Dialogue: 2,{},{},Txt,,0,0,0,,{{{an_tag}{seg_move}{fn_tag}{bold_tag}\\fs{tfs}\\c{col}{bg_tag}{eff_alpha}{seg_op}{seg_sc}{rot_tag}}}{body}\n",
                    ass_ts(s_abs),
                    ass_ts(e_abs)
                ));
            }
        } else {
            let pos_static = if xs.len() == 1 || ys.len() == 1 {
                let sx = xs.first().map(|(_, v, _)| *v).unwrap_or(c.pos_x);
                let sy = ys.first().map(|(_, v, _)| *v).unwrap_or(c.pos_y);
                let spx = clamp_ax(((sx.clamp(5.0, 95.0) / 100.0) * w as f64).round() as u32);
                let spy = ((sy.clamp(5.0, 95.0) / 100.0) * h as f64).round() as u32;
                format!("\\pos({spx},{spy})")
            } else {
                format!("\\pos({},{py})", clamp_ax(px))
            };
            let op_tags = build_kf_tags(0, &ops, true);
            let sc_tags = build_kf_tags(0, &scs, false);
            let (eff_alpha, eff_fad) = if ops.is_empty() {
                if (fi_ms > 0 || fo_ms > 0) && is_trimmed {
                    (seg_fade_envelope(0, dur_ms), String::new())
                } else {
                    (alpha_tag.clone(), fad_tag.clone())
                }
            } else {
                (String::new(), String::new())
            };
            out.push_str(&format!(
                "Dialogue: 2,{},{},Txt,,0,0,0,,{{{an_tag}{pos_static}{fn_tag}{bold_tag}\\fs{tfs}\\c{col}{bg_tag}{eff_alpha}{op_tags}{sc_tags}{rot_tag}{eff_fad}}}{body}\n",
                ass_ts(eff_start - out_start),
                ass_ts(eff_end - out_start)
            ));
        }
    }
    fs::write(path, out).map_err(|e| format!("Error creando ASS: {e}"))
}

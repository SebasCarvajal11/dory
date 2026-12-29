use crate::core::studio_models::StudioKeyframe;

pub fn has_kf(kfs: &[StudioKeyframe], prop: &str) -> bool {
    kfs.iter().any(|k| k.prop == prop && k.value.is_finite() && k.time.is_finite())
}

fn eased_progress(raw_u: &str, easing: &str) -> String {
    match easing {
        "ease-in" => format!("pow({raw_u},2)"),
        "ease-out" => format!("(1-pow(1-{raw_u},2))"),
        "ease-in-out" => format!("if(lt({raw_u},0.5),2*pow({raw_u},2),1-pow(-2*{raw_u}+2,2)/2)"),
        _ => raw_u.to_string(),
    }
}

/// Builds an FFmpeg piecewise expression evaluated against `time_var` (local clip seconds starting at 0).
/// `offset_sec` shifts keyframe timestamps relative to `trim_head` and/or output start.
pub fn build_keyframe_expr(
    kfs: &[StudioKeyframe],
    prop: &str,
    offset_sec: f64,
    time_var: &str,
    min_val: f64,
    max_val: f64,
) -> Option<String> {
    let mut pts: Vec<(f64, f64, &str)> = kfs
        .iter()
        .filter(|k| k.prop == prop && k.time.is_finite() && k.value.is_finite())
        .map(|k| (k.time + offset_sec, k.value.clamp(min_val, max_val), k.easing.as_str()))
        .collect();
    if pts.is_empty() {
        return None;
    }
    pts.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    if pts.len() == 1 {
        return Some(format!("{:.4}", pts[0].1));
    }
    // Keep expression bounded for FFmpeg parser safety (max 28 knots)
    if pts.len() > 28 {
        let step = (pts.len() - 1) as f64 / 27.0;
        pts = (0..28).map(|i| pts[((i as f64 * step).round() as usize).min(pts.len() - 1)]).collect();
    }

    let last = pts[pts.len() - 1].1;
    let mut expr = format!("{last:.4}");
    for i in (0..pts.len() - 1).rev() {
        let (t0, v0, easing) = pts[i];
        let (t1, v1, _) = pts[i + 1];
        let span = (t1 - t0).max(0.001);
        let u = format!("clip(({time_var}-({t0:.3}))/{span:.3},0,1)");
        let e = eased_progress(&u, easing);
        let dv = v1 - v0;
        let seg = if dv.abs() < 0.0001 {
            format!("{v0:.4}")
        } else {
            format!("({v0:.4}+({dv:.4})*{e})")
        };
        expr = format!("if(lt({time_var},{t1:.3}),{seg},{expr})");
    }
    let first_t = pts[0].0;
    let first_v = pts[0].1;
    Some(format!("if(lte({time_var},{first_t:.3}),{first_v:.4},{expr})"))
}

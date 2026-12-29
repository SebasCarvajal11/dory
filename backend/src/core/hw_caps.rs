use std::sync::OnceLock;

use crate::core::exec::silent_command;

#[derive(Clone, Debug)]
pub struct CachedHardware {
    pub has_hevc_nvenc: bool,
    pub has_h264_nvenc: bool,
    pub has_av1_nvenc: bool,
    pub has_hevc_qsv: bool,
    pub has_h264_qsv: bool,
    pub has_av1_qsv: bool,
    pub has_h264_amf: bool,
    pub has_hevc_amf: bool,
    pub has_av1_amf: bool,
    pub has_libx265: bool,
    pub has_libx264: bool,
    pub has_libsvtav1: bool,
    pub has_prores_ks: bool,
    pub has_h264_mf: bool,
}

static HW_CACHE: OnceLock<CachedHardware> = OnceLock::new();

pub fn cpu_thread_count() -> usize {
    std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2)
}

pub fn hw_caps(ffmpeg: &str) -> CachedHardware {
    HW_CACHE
        .get_or_init(|| CachedHardware {
            has_hevc_nvenc: test_encoder(ffmpeg, "hevc_nvenc"),
            has_h264_nvenc: test_encoder(ffmpeg, "h264_nvenc"),
            has_av1_nvenc: test_encoder(ffmpeg, "av1_nvenc"),
            has_hevc_qsv: test_encoder(ffmpeg, "hevc_qsv"),
            has_h264_qsv: test_encoder(ffmpeg, "h264_qsv"),
            has_av1_qsv: test_encoder(ffmpeg, "av1_qsv"),
            has_h264_amf: test_encoder(ffmpeg, "h264_amf"),
            has_hevc_amf: test_encoder(ffmpeg, "hevc_amf"),
            has_av1_amf: test_encoder(ffmpeg, "av1_amf"),
            has_libx265: test_encoder(ffmpeg, "libx265"),
            has_libx264: test_encoder(ffmpeg, "libx264"),
            has_libsvtav1: test_encoder(ffmpeg, "libsvtav1"),
            has_prores_ks: test_encoder(ffmpeg, "prores_ks"),
            has_h264_mf: test_encoder(ffmpeg, "h264_mf"),
        })
        .clone()
}

pub fn test_encoder(ffmpeg: &str, encoder: &str) -> bool {
    let mut args = vec![
        "-y", "-hide_banner", "-loglevel", "error",
        "-f", "lavfi", "-i", "color=c=black:s=256x256:r=30",
        "-frames:v", "1", "-c:v", encoder,
    ];
    if encoder == "prores_ks" {
        args.extend(["-profile:v", "3", "-pix_fmt", "yuv422p10le"]);
    } else if encoder == "libsvtav1" {
        args.extend(["-preset", "10", "-pix_fmt", "yuv420p"]);
    } else if encoder.contains("nvenc")
        || encoder.contains("amf")
        || encoder.contains("qsv")
        || encoder.contains("_mf")
    {
        args.extend(["-pix_fmt", "yuv420p"]);
    } else {
        args.extend(["-preset", "ultrafast", "-pix_fmt", "yuv420p"]);
    }
    args.extend(["-f", "null", "-"]);
    silent_command(ffmpeg)
        .args(&args)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

pub fn encoder_diagnostic(hw: &CachedHardware) -> (String, bool, Option<String>) {
    if hw.has_h264_nvenc {
        return ("Tarjeta gráfica NVIDIA".into(), true, None);
    }
    if hw.has_h264_qsv {
        return ("Gráficos integrados Intel".into(), true, None);
    }
    if hw.has_h264_amf {
        return ("Tarjeta gráfica AMD".into(), true, None);
    }
    let threads = cpu_thread_count();
    let label = if hw.has_libx264 {
        format!("Servidor Rust ({threads} núcleos CPU)")
    } else {
        "Modo compatible (CPU)".into()
    };
    (label, false, None)
}

pub fn available_export_codecs(hw: &CachedHardware) -> Vec<String> {
    let mut out = vec!["h264".to_string()];
    if hw.has_hevc_nvenc || hw.has_hevc_qsv || hw.has_hevc_amf || hw.has_libx265 {
        out.push("hevc".to_string());
    }
    if hw.has_av1_nvenc || hw.has_av1_qsv || hw.has_av1_amf || hw.has_libsvtav1 {
        out.push("av1".to_string());
    }
    if hw.has_prores_ks {
        out.push("prores".to_string());
    }
    out.push("copy".to_string());
    out
}

pub fn select_h264_encoder(
    hw: &CachedHardware,
    quality: &str,
) -> (&'static str, Vec<String>, String) {
    let cq = if quality == "master" {
        "14"
    } else if quality == "higher" {
        "16"
    } else if quality == "high" || quality == "original" {
        "18"
    } else if quality == "compact" {
        "26"
    } else {
        "22"
    };
    if hw.has_h264_nvenc {
        let preset = if matches!(quality, "master" | "higher" | "high" | "original") {
            "p6"
        } else {
            "p5"
        };
        return (
            "h264_nvenc",
            vec![
                "-c:v".into(), "h264_nvenc".into(),
                "-preset".into(), preset.into(),
                "-rc".into(), "vbr".into(),
                "-cq".into(), cq.into(),
                "-b:v".into(), "0".into(),
            ],
            format!("H.264 NVENC CQ {cq} (GPU)"),
        );
    }
    let threads = cpu_thread_count();
    let cpu_preset = if matches!(quality, "master" | "higher") {
        if threads >= 6 { "slow" } else { "medium" }
    } else if matches!(quality, "high" | "original") {
        if threads >= 6 { "medium" } else { "fast" }
    } else if quality == "compact" {
        if threads <= 4 { "ultrafast" } else { "veryfast" }
    } else if threads <= 4 {
        "veryfast"
    } else {
        "medium"
    };
    (
        "libx264",
        vec![
            "-c:v".into(), "libx264".into(),
            "-preset".into(), cpu_preset.into(),
            "-crf".into(), cq.into(),
        ],
        format!("H.264 x264 ({cpu_preset} CPU)"),
    )
}

pub fn select_studio_video_encoder(
    hw: &CachedHardware,
    codec: &str,
    quality: &str,
    bit_depth: u8,
    target_bitrate_kbps: Option<u32>,
) -> (&'static str, Vec<String>, &'static str, String) {
    let want_10bit = bit_depth == 10 && matches!(codec, "hevc" | "av1");

    if codec == "prores" && hw.has_prores_ks {
        let profile = if quality == "compact" {
            "1"
        } else if quality == "balanced" {
            "2"
        } else {
            "3"
        };
        return (
            "prores_ks",
            vec![
                "-c:v".into(), "prores_ks".into(),
                "-profile:v".into(), profile.into(),
                "-vendor".into(), "apl0".into(),
                "-qscale:v".into(), "9".into(),
            ],
            "yuv422p10le",
            "ProRes 422 HQ (10-bit)".into(),
        );
    }

    let cq_num: u32 = match quality {
        "master" => 14,
        "higher" => 16,
        "high" | "original" => 18,
        "compact" => 26,
        _ => 21,
    };
    let threads = cpu_thread_count();

    if codec == "av1" && hw.has_libsvtav1 {
        let av1_cq = (cq_num + 6).clamp(18, 36);
        let pix = if want_10bit { "yuv420p10le" } else { "yuv420p" };
        let svt_p = if matches!(quality, "master" | "higher") {
            "5"
        } else if matches!(quality, "high" | "original") {
            "6"
        } else {
            "8"
        };
        if let Some(br) = target_bitrate_kbps {
            return (
                "libsvtav1",
                vec![
                    "-c:v".into(), "libsvtav1".into(),
                    "-preset".into(), svt_p.into(),
                    "-b:v".into(), format!("{br}k"),
                ],
                pix,
                format!("AV1 SVT {br}k (CPU)"),
            );
        }
        return (
            "libsvtav1",
            vec![
                "-c:v".into(), "libsvtav1".into(),
                "-preset".into(), svt_p.into(),
                "-crf".into(), av1_cq.to_string(),
                "-svtav1-params".into(), "tune=0".into(),
            ],
            pix,
            format!("AV1 SVT CRF {av1_cq} (CPU)"),
        );
    }

    if codec == "hevc" && hw.has_libx265 {
        let hevc_cq = (cq_num + 2).clamp(14, 30);
        let pix = if want_10bit { "yuv420p10le" } else { "yuv420p" };
        let p = if matches!(quality, "master" | "higher") && threads >= 6 {
            "slow"
        } else if quality == "compact" {
            "veryfast"
        } else {
            "medium"
        };
        if let Some(br) = target_bitrate_kbps {
            return (
                "libx265",
                vec![
                    "-c:v".into(), "libx265".into(),
                    "-preset".into(), p.into(),
                    "-b:v".into(), format!("{br}k"),
                    "-tag:v".into(), "hvc1".into(),
                ],
                pix,
                format!("HEVC x265 {br}k ({p})"),
            );
        }
        return (
            "libx265",
            vec![
                "-c:v".into(), "libx265".into(),
                "-preset".into(), p.into(),
                "-crf".into(), hevc_cq.to_string(),
                "-tag:v".into(), "hvc1".into(),
            ],
            pix,
            format!("HEVC x265 CRF {hevc_cq} ({p})"),
        );
    }

    if let Some(br) = target_bitrate_kbps {
        let maxr = (br as f64 * 1.35).round() as u32;
        let bufs = br * 2;
        let p = if matches!(quality, "master" | "higher") && threads >= 6 {
            "slow"
        } else if threads >= 6 {
            "medium"
        } else {
            "fast"
        };
        return (
            "libx264",
            vec![
                "-c:v".into(), "libx264".into(),
                "-preset".into(), p.into(),
                "-b:v".into(), format!("{br}k"),
                "-maxrate".into(), format!("{maxr}k"),
                "-bufsize".into(), format!("{bufs}k"),
            ],
            "yuv420p",
            format!("H.264 x264 {br}k ({p})"),
        );
    }

    let (name, args, label) = select_h264_encoder(hw, quality);
    (name, args, "yuv420p", label)
}

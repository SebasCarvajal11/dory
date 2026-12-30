use std::fs;
use std::path::Path;
use std::process::Stdio;

use serde::Serialize;

use crate::core::exec::{low_priority_command, silent_command, try_acquire_heavy_job};
use crate::core::ffmpeg_bin::{find_ffmpeg, find_ffprobe};
use crate::core::job_control::{
    clear_active_pid, is_cancelled, set_active_pid, studio_media_subdir, unique_output_path,
    unique_stamp,
};
use crate::core::python_runtime::{
    find_onnx_model, find_python_for_modules, find_python_for_opencv_haar,
};

const MAX_BG_VIDEO_SECS: f64 = 90.0;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BgRemoveResult {
    pub mask_path: String,
    pub mode_used: String,
    pub is_image: bool,
}

fn probe_display_dims(path: &str) -> Option<(u32, u32)> {
    let ffprobe = find_ffprobe()?;
    let out = silent_command(&ffprobe)
        .args([
            "-v", "error", "-select_streams", "v:0",
            "-show_entries", "stream=width,height:stream_side_data=rotation:stream_tags=rotate",
            "-of", "json", path,
        ])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let val: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    let st = val.get("streams")?.as_array()?.first()?;
    let mut w = st.get("width")?.as_u64()? as u32;
    let mut h = st.get("height")?.as_u64()? as u32;
    if w == 0 || h == 0 {
        return None;
    }
    let mut rot = st
        .get("tags")
        .and_then(|t| t.get("rotate"))
        .and_then(|v| {
            v.as_str()
                .and_then(|s| s.trim().parse::<i32>().ok())
                .or_else(|| v.as_i64().map(|n| n as i32))
        })
        .unwrap_or(0);
    if rot == 0 {
        if let Some(arr) = st.get("side_data_list").and_then(|v| v.as_array()) {
            for sd in arr {
                if let Some(r) = sd.get("rotation").and_then(|v| v.as_f64()) {
                    rot = r.round() as i32;
                    break;
                }
            }
        }
    }
    if rot.rem_euclid(180) == 90 {
        std::mem::swap(&mut w, &mut h);
    }
    Some((w, h))
}

pub async fn remove_clip_background(
    path: String,
    is_image: bool,
    source_start: f64,
    source_duration: f64,
) -> Result<BgRemoveResult, String> {
    crate::core::session::spawn_blocking_in_session(move || {
        remove_bg_sync(&path, is_image, source_start, source_duration)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn remove_bg_sync(
    path: &str,
    is_image: bool,
    source_start: f64,
    source_duration: f64,
) -> Result<BgRemoveResult, String> {
    let _job = try_acquire_heavy_job("recorte inteligente de fondo")?;
    if !Path::new(path).exists() {
        return Err("El archivo no existe.".to_string());
    }
    let model_path = find_onnx_model();
    let (py, use_onnx) = if model_path.is_some() {
        if let Some(ort_py) = find_python_for_modules(&["onnxruntime", "cv2", "numpy"]) {
            (ort_py, true)
        } else if let Some(cv_py) = find_python_for_opencv_haar() {
            (cv_py, false)
        } else {
            return Err("Python/OpenCV no está disponible en el servidor.".to_string());
        }
    } else {
        (
            find_python_for_opencv_haar()
                .ok_or("Python/OpenCV no está disponible en el servidor.")?,
            false,
        )
    };
    let model_arg = if use_onnx {
        model_path
            .as_ref()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default()
    } else {
        String::new()
    };
    let mode_used = if use_onnx { "onnx-u2net" } else { "portrait-grabcut" };

    let stamp = unique_stamp();
    let out_dir = studio_media_subdir("bg_masks");

    if is_image {
        let out_png = unique_output_path(&out_dir, &format!("cutout_{stamp}"), "png");
        let out_str = out_png.to_string_lossy().to_string();
        let py_script = r#"
import sys, os
import cv2
import numpy as np

src, dst, model_path = sys.argv[1], sys.argv[2], sys.argv[3]
raw = np.fromfile(src, dtype=np.uint8)
img = cv2.imdecode(raw, cv2.IMREAD_COLOR) if raw.size > 0 else None
if img is None:
    raise RuntimeError("No se pudo leer la imagen")
h, w = img.shape[:2]

if model_path and os.path.exists(model_path):
    import onnxruntime as ort
    so = ort.SessionOptions()
    so.intra_op_num_threads = max(1, (os.cpu_count() or 2) // 2)
    so.inter_op_num_threads = 1
    sess = ort.InferenceSession(model_path, sess_options=so, providers=["CPUExecutionProvider"])
    inp_name = sess.get_inputs()[0].name
    resized = cv2.resize(cv2.cvtColor(img, cv2.COLOR_BGR2RGB), (320, 320)).astype(np.float32) / 255.0
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
    blob = np.transpose((resized - mean) / std, (2, 0, 1))[None, ...]
    pred = sess.run(None, {inp_name: blob})[0][0, 0]
    pred = (pred - pred.min()) / max(1e-6, pred.max() - pred.min())
    alpha = cv2.resize((pred * 255.0).astype(np.uint8), (w, h), interpolation=cv2.INTER_LINEAR)
    alpha = cv2.GaussianBlur(alpha, (5, 5), 0)
else:
    scale = min(1.0, 480.0 / max(1, max(w, h)))
    sw, sh = max(32, int(w * scale)), max(32, int(h * scale))
    small = cv2.resize(img, (sw, sh))
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    cascade = cv2.CascadeClassifier(os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml"))
    faces = () if cascade.empty() else cascade.detectMultiScale(gray, 1.15, 4, minSize=(24, 24))
    mask = np.zeros((sh, sw), np.uint8)
    if len(faces) > 0:
        fx, fy, fw, fh = max(faces, key=lambda b: b[2] * b[3])
        rx = max(1, min(sw - 18, int(fx - fw * 0.9)))
        ry = max(1, min(sh - 18, int(fy - fh * 0.5)))
        rw = max(16, min(sw - rx - 1, int(fw * 2.8)))
        rh = max(16, min(sh - ry - 1, int(sh - ry - 1)))
        rect = (rx, ry, rw, rh)
    else:
        rect = (max(1, int(sw * 0.12)), max(1, int(sh * 0.06)), int(sw * 0.76), int(sh * 0.88))
    bgd = np.zeros((1, 65), np.float64)
    fgd = np.zeros((1, 65), np.float64)
    cv2.grabCut(small, mask, rect, bgd, fgd, 4, cv2.GC_INIT_WITH_RECT)
    fg = np.where((mask == cv2.GC_FGD) | (mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
    fg = cv2.morphologyEx(fg, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    fg = cv2.GaussianBlur(fg, (7, 7), 0)
    alpha = cv2.resize(fg, (w, h), interpolation=cv2.INTER_LINEAR)

bgra = cv2.cvtColor(img, cv2.COLOR_BGR2BGRA)
bgra[:, :, 3] = alpha
ok_enc, encoded = cv2.imencode(".png", bgra)
if not ok_enc:
    raise RuntimeError("No se pudo codificar la imagen PNG recortada")
encoded.tofile(dst)
"#;
        let mut child = low_priority_command(&py.to_string_lossy())
            .env("PYTHONIOENCODING", "utf-8")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .args(["-c", py_script, path, &out_str, &model_arg])
            .spawn()
            .map_err(|e| format!("Error ejecutando recorte de fondo: {e}"))?;
        if !set_active_pid(child.id()) {
            let _ = child.wait();
            let _ = fs::remove_file(&out_png);
            return Err("Recorte de fondo cancelado.".to_string());
        }
        let out = child
            .wait_with_output()
            .map_err(|e| format!("Error ejecutando recorte de fondo: {e}"))?;
        clear_active_pid();
        if is_cancelled() {
            let _ = fs::remove_file(&out_png);
            return Err("Recorte de fondo cancelado.".to_string());
        }
        if !out.status.success() || !out_png.exists() {
            let _ = fs::remove_file(&out_png);
            return Err(format!(
                "No se pudo quitar el fondo: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
        return Ok(BgRemoveResult {
            mask_path: out_str,
            mode_used: mode_used.to_string(),
            is_image: true,
        });
    }

    if source_duration > MAX_BG_VIDEO_SECS {
        return Err(format!(
            "El recorte de fondo en video admite clips de hasta {} s (este clip dura {:.1} s).",
            MAX_BG_VIDEO_SECS as u32, source_duration
        ));
    }

    let ffmpeg = find_ffmpeg().ok_or("FFmpeg no está instalado.")?;
    let out_mask = unique_output_path(&out_dir, &format!("mask_{stamp}"), "mp4");
    let (disp_w, disp_h) = probe_display_dims(path).unwrap_or((0, 0));
    let out_str = out_mask.to_string_lossy().to_string();
    let safe_dur = source_duration.max(0.5);
    let py_script = r#"
import math, sys, os, subprocess
import cv2
import numpy as np

src, dst, ffmpeg, ss, dur, model_path = sys.argv[1], sys.argv[2], sys.argv[3], float(sys.argv[4]), float(sys.argv[5]), sys.argv[6]
probed_w = int(sys.argv[7]) if len(sys.argv) > 7 else 0
probed_h = int(sys.argv[8]) if len(sys.argv) > 8 else 0
cap = cv2.VideoCapture(src)
if not cap.isOpened():
    raise RuntimeError("No se pudo abrir el video")
raw_fps = cap.get(cv2.CAP_PROP_FPS)
src_fps = raw_fps if (raw_fps and math.isfinite(raw_fps) and 1.0 <= raw_fps <= 240.0) else 30.0
fps = min(src_fps, 15.0)
if probed_w > 0 and probed_h > 0:
    orig_w, orig_h = probed_w, probed_h
else:
    orig_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    orig_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
cap.release()
scale = min(1.0, 320.0 / max(1, orig_w))
mw = max(64, int(orig_w * scale) // 2 * 2)
mh = max(64, int(orig_h * scale) // 2 * 2)
frame_bytes = mw * mh * 3

use_onnx = bool(model_path and os.path.exists(model_path))
sess = None
inp_name = None
if use_onnx:
    import onnxruntime as ort
    so = ort.SessionOptions()
    so.intra_op_num_threads = max(1, (os.cpu_count() or 2) // 2)
    so.inter_op_num_threads = 1
    sess = ort.InferenceSession(model_path, sess_options=so, providers=["CPUExecutionProvider"])
    inp_name = sess.get_inputs()[0].name
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
else:
    cascade = cv2.CascadeClassifier(os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml"))
    if cascade.empty():
        raise RuntimeError("No se pudieron cargar los modelos de detección de rostro de OpenCV.")

dec_cmd = [ffmpeg, "-hide_banner", "-loglevel", "error"]
if ss > 0.01:
    dec_cmd += ["-ss", f"{ss:.3f}"]
dec_cmd += ["-t", f"{dur:.3f}", "-i", src, "-vf", f"fps={fps:.3f},scale={mw}:{mh}", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"]

enc_cmd = [
    ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
    "-f", "rawvideo", "-pix_fmt", "gray", "-s", f"{mw}x{mh}", "-r", f"{fps:.3f}", "-i", "pipe:0",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", dst
]

dec = subprocess.Popen(dec_cmd, stdout=subprocess.PIPE)
enc = subprocess.Popen(enc_cmd, stdin=subprocess.PIPE)
prev_alpha = None
try:
    while True:
        raw = dec.stdout.read(frame_bytes)
        if not raw or len(raw) < frame_bytes:
            break
        rgb = np.frombuffer(raw, dtype=np.uint8).reshape((mh, mw, 3))
        if use_onnx:
            inp = cv2.resize(rgb, (320, 320)).astype(np.float32) / 255.0
            blob = np.transpose((inp - mean) / std, (2, 0, 1))[None, ...]
            pred = sess.run(None, {inp_name: blob})[0][0, 0]
            pred = (pred - pred.min()) / max(1e-6, pred.max() - pred.min())
            alpha = cv2.resize((pred * 255.0).astype(np.uint8), (mw, mh), interpolation=cv2.INTER_LINEAR)
        else:
            gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
            faces = cascade.detectMultiScale(gray, 1.15, 4, minSize=(20, 20))
            alpha = np.zeros((mh, mw), dtype=np.uint8)
            if len(faces) > 0:
                fx, fy, fw, fh = max(faces, key=lambda b: b[2] * b[3])
                cv2.ellipse(alpha, (int(fx + fw * 0.5), int(fy + fh * 1.4)), (int(fw * 1.4), int(fh * 2.2)), 0, 0, 360, 255, -1)
            else:
                cv2.ellipse(alpha, (mw // 2, int(mh * 0.55)), (int(mw * 0.3), int(mh * 0.42)), 0, 0, 360, 255, -1)
        alpha = cv2.GaussianBlur(alpha, (5, 5), 0)
        if prev_alpha is not None:
            alpha = cv2.addWeighted(alpha, 0.72, prev_alpha, 0.28, 0)
        prev_alpha = alpha
        enc.stdin.write(alpha.tobytes())
finally:
    if dec.stdout: dec.stdout.close()
    if enc.stdin: enc.stdin.close()
    dec_rc = dec.wait()
    enc_rc = enc.wait()
if dec_rc != 0:
    raise RuntimeError(f"FFmpeg decode falló (código {dec_rc})")
if enc_rc != 0:
    raise RuntimeError(f"FFmpeg encode falló (código {enc_rc})")
"#;

    let mut child = low_priority_command(&py.to_string_lossy())
        .env("PYTHONIOENCODING", "utf-8")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .args([
            "-c", py_script, path, &out_str, &ffmpeg,
            &format!("{:.3}", source_start.max(0.0)),
            &format!("{safe_dur:.3}"),
            &model_arg,
            &disp_w.to_string(),
            &disp_h.to_string(),
        ])
        .spawn()
        .map_err(|e| format!("Error iniciando recorte de video: {e}"))?;
    if !set_active_pid(child.id()) {
        let _ = child.wait();
        let _ = fs::remove_file(&out_mask);
        return Err("Recorte de fondo cancelado.".to_string());
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("Error ejecutando recorte de video: {e}"))?;
    clear_active_pid();
    if is_cancelled() {
        let _ = fs::remove_file(&out_mask);
        return Err("Recorte de fondo cancelado.".to_string());
    }
    if !out.status.success() || !out_mask.exists() {
        let _ = fs::remove_file(&out_mask);
        return Err(format!(
            "No se pudo quitar el fondo del video: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(BgRemoveResult {
        mask_path: out_str,
        mode_used: mode_used.to_string(),
        is_image: false,
    })
}

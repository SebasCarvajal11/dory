use std::path::Path;
use std::process::Stdio;

use serde::{Deserialize, Serialize};

use crate::core::exec::{low_priority_command, silent_command, try_acquire_heavy_job};
use crate::core::ffmpeg_bin::find_ffprobe;
use crate::core::job_control::{clear_active_pid, is_cancelled, set_active_pid};
use crate::core::python_runtime::probe_ai_runtime;

const REFRAME_MARKER: &str = "DORY_REFRAME_JSON:";

/// Parses container display rotation (degrees CW, 0/90/180/270) from ffprobe JSON output
/// (`side_data_list[].rotation` or `tags.rotate`).
fn parse_rotation_from_ffprobe_json(stdout: &[u8]) -> i32 {
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(stdout) else {
        return 0;
    };
    let Some(st) = val.get("streams").and_then(|v| v.as_array()).and_then(|a| a.first()) else {
        return 0;
    };
    let tag_rot = st
        .get("tags")
        .and_then(|t| t.get("rotate"))
        .and_then(|v| {
            v.as_str()
                .and_then(|s| s.trim().parse::<i32>().ok())
                .or_else(|| v.as_i64().map(|n| n as i32))
        })
        .unwrap_or(0);
    if tag_rot != 0 {
        return tag_rot.rem_euclid(360);
    }
    if let Some(arr) = st.get("side_data_list").and_then(|v| v.as_array()) {
        for sd in arr {
            if let Some(r) = sd.get("rotation").and_then(|v| v.as_f64()) {
                return (-r.round() as i32).rem_euclid(360);
            }
        }
    }
    0
}

/// Reads the container display rotation (degrees CW, 0/90/180/270) from ffprobe metadata
/// (`side_data_list[].rotation` or `tags.rotate`). OpenCV ignores some mobile rotation tags.
fn probe_video_rotation(path: &str) -> i32 {
    let Some(ffprobe) = find_ffprobe() else { return 0 };
    let Ok(out) = silent_command(&ffprobe)
        .args([
            "-v", "error", "-select_streams", "v:0",
            "-show_entries", "stream_side_data=rotation:stream_tags=rotate",
            "-of", "json", path,
        ])
        .output()
    else {
        return 0;
    };
    if !out.status.success() {
        return 0;
    }
    parse_rotation_from_ffprobe_json(&out.stdout)
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReframePoint {
    pub time: f64,
    pub pos_x: f64,
    pub pos_y: f64,
    #[serde(default = "default_half")]
    pub face_x: f64,
    #[serde(default = "default_half")]
    pub face_y: f64,
}

fn default_half() -> f64 {
    50.0
}

#[allow(clippy::too_many_arguments)]
pub async fn auto_reframe_faces(
    path: String,
    source_start: f64,
    source_duration: f64,
    speed: f64,
    crop_x: Option<f64>,
    crop_y: Option<f64>,
    crop_w: Option<f64>,
    crop_h: Option<f64>,
    rotation: Option<i32>,
    flip_h: Option<bool>,
) -> Result<Vec<ReframePoint>, String> {
    crate::core::session::spawn_blocking_in_session(move || {
        auto_reframe_sync(
            &path,
            source_start,
            source_duration,
            speed,
            crop_x.unwrap_or(0.0),
            crop_y.unwrap_or(0.0),
            crop_w.unwrap_or(1.0),
            crop_h.unwrap_or(1.0),
            rotation.unwrap_or(0).rem_euclid(360) as u32,
            flip_h.unwrap_or(false),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

fn format_reframe_error(stderr: &str) -> String {
    let lower = stderr.to_ascii_lowercase();
    if lower.contains("no se pudo abrir el video")
        || lower.contains("moov atom not found")
        || lower.contains("invalid data found")
    {
        return "No se pudo abrir el video para seguir el rostro.".to_string();
    }
    if lower.contains("modelos de detección de rostro")
        || lower.contains("cascadeclassifier")
        || lower.contains("haarcascades")
    {
        return "OpenCV con soporte de detección de rostros no está disponible en el servidor."
            .to_string();
    }
    "No se pudo seguir el rostro en este clip.".to_string()
}

#[allow(clippy::too_many_arguments)]
fn auto_reframe_sync(
    path: &str,
    source_start: f64,
    source_duration: f64,
    speed: f64,
    crop_x: f64,
    crop_y: f64,
    crop_w: f64,
    crop_h: f64,
    rotation: u32,
    flip_h: bool,
) -> Result<Vec<ReframePoint>, String> {
    if !Path::new(path).exists() {
        return Err("El video no existe.".to_string());
    }
    let _job = try_acquire_heavy_job("seguimiento de rostro")?;
    let probe = probe_ai_runtime();
    let py = probe
        .python_bin
        .filter(|_| probe.has_opencv_haar)
        .ok_or("OpenCV con soporte de detección de rostros no está disponible en el servidor.")?;
    let probed_rot = probe_video_rotation(path).rem_euclid(360) as u32;
    let user_rot = rotation % 360;
    let safe_start = if source_start.is_finite() { source_start.max(0.0) } else { 0.0 };
    let safe_dur = if source_duration.is_finite() { source_duration.max(0.5) } else { 0.5 };
    let safe_speed = if speed.is_finite() { speed.clamp(0.5, 2.0) } else { 1.0 };
    let py_script = r#"
import json, math, os, sys
import cv2

path = sys.argv[1]
start_s, dur_s, speed = float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4])
cx0, cy0, cw0, ch0 = float(sys.argv[5]), float(sys.argv[6]), float(sys.argv[7]), float(sys.argv[8])
rot, flip_h = int(sys.argv[9]) % 360, sys.argv[10] == "1"
probed_rot = int(sys.argv[11]) % 360 if len(sys.argv) > 11 else 0

cap = cv2.VideoCapture(path)
if not cap.isOpened():
    raise RuntimeError("No se pudo abrir el video con OpenCV")
if hasattr(cv2, "CAP_PROP_ORIENTATION_AUTO"):
    cap.set(cv2.CAP_PROP_ORIENTATION_AUTO, 0)

hc = cv2.data.haarcascades
frontal = cv2.CascadeClassifier(os.path.join(hc, "haarcascade_frontalface_default.xml"))
profile = cv2.CascadeClassifier(os.path.join(hc, "haarcascade_profileface.xml"))
if frontal.empty() or profile.empty():
    raise RuntimeError("No se pudieron cargar los modelos de detección de rostro de OpenCV.")

def detect_faces(g):
    found = frontal.detectMultiScale(g, scaleFactor=1.12, minNeighbors=4, minSize=(22, 22))
    if len(found) > 0:
        return found
    found = profile.detectMultiScale(g, scaleFactor=1.12, minNeighbors=4, minSize=(22, 22))
    if len(found) > 0:
        return found
    flipped = cv2.flip(g, 1)
    found_r = profile.detectMultiScale(flipped, scaleFactor=1.12, minNeighbors=4, minSize=(22, 22))
    if len(found_r) > 0:
        gw = g.shape[1]
        return [(gw - (fx + fw), fy, fw, fh) for (fx, fy, fw, fh) in found_r]
    return ()

step_sec = 0.4 if dur_s <= 60 else (0.75 if dur_s <= 240 else 1.2)
samples = []
last_x, last_y = 50.0, 48.0
found_any = False
raw_fps = cap.get(cv2.CAP_PROP_FPS)
fps = raw_fps if (raw_fps and math.isfinite(raw_fps) and 1.0 <= raw_fps <= 240.0) else 30.0
if start_s > 0.1:
    cap.set(cv2.CAP_PROP_POS_MSEC, start_s * 1000.0)
frame_idx = 0
t = 0.0
while t <= dur_s:
    target_idx = int(round(t * fps))
    if target_idx - frame_idx > 300:
        cap.set(cv2.CAP_PROP_POS_MSEC, (start_s + t) * 1000.0)
        frame_idx = target_idx
    while frame_idx <= target_idx:
        if not cap.grab():
            frame_idx = -1
            break
        frame_idx += 1
    if frame_idx < 0:
        break
    ok, frame = cap.retrieve()
    if not ok or frame is None:
        break
    if probed_rot == 90:
        frame = cv2.rotate(frame, cv2.ROTATE_90_CLOCKWISE)
    elif probed_rot == 180:
        frame = cv2.rotate(frame, cv2.ROTATE_180)
    elif probed_rot == 270:
        frame = cv2.rotate(frame, cv2.ROTATE_90_COUNTERCLOCKWISE)
    fh0, fw0 = frame.shape[:2]
    if cx0 > 0.002 or cy0 > 0.002 or cw0 < 0.998 or ch0 < 0.998:
        x1 = max(0, min(fw0 - 2, int(fw0 * cx0)))
        y1 = max(0, min(fh0 - 2, int(fh0 * cy0)))
        x2 = max(x1 + 2, min(fw0, int(fw0 * (cx0 + cw0))))
        y2 = max(y1 + 2, min(fh0, int(fh0 * (cy0 + ch0))))
        frame = frame[y1:y2, x1:x2]
    if flip_h:
        frame = cv2.flip(frame, 1)
    if rot == 90:
        frame = cv2.rotate(frame, cv2.ROTATE_90_CLOCKWISE)
    elif rot == 180:
        frame = cv2.rotate(frame, cv2.ROTATE_180)
    elif rot == 270:
        frame = cv2.rotate(frame, cv2.ROTATE_90_COUNTERCLOCKWISE)

    h, w = frame.shape[:2]
    scale = 320.0 / max(1, w)
    small = cv2.resize(frame, (320, max(120, int(h * scale))))
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    # Try raw grayscale first: global equalizeHist crushes facial contrast on uniform backgrounds
    # (walls, studio backdrops, sky). Fall back to equalizeHist only for dark/low-contrast frames.
    faces = detect_faces(gray)
    if len(faces) == 0:
        faces = detect_faces(cv2.equalizeHist(gray))
    if len(faces) > 0:
        if found_any:
            def score_face(b):
                bx = ((b[0] + b[2] * 0.5) / small.shape[1]) * 100.0
                by = ((b[1] + b[3] * 0.45) / small.shape[0]) * 100.0
                dist = ((bx - last_x) ** 2 + (by - last_y) ** 2) ** 0.5
                area = (b[2] * b[3]) / float(small.shape[0] * small.shape[1])
                return dist - area * 80.0
            fx, fy, fw, fh = min(faces, key=score_face)
        else:
            fx, fy, fw, fh = max(faces, key=lambda b: b[2] * b[3])
        cx = max(0.0, min(100.0, ((fx + fw * 0.5) / small.shape[1]) * 100.0))
        cy = max(0.0, min(100.0, ((fy + fh * 0.45) / small.shape[0]) * 100.0))
        last_x, last_y = cx, cy
        found_any = True
    samples.append((t / speed, last_x, last_y))
    t += step_sec
cap.release()

if not found_any or not samples:
    print("DORY_REFRAME_JSON:[]")
    sys.exit(0)

alpha = 0.25
deadzone = 2.2
sx, sy = samples[0][1], samples[0][2]
smoothed = []
for ts, fx, fy in samples:
    dx = fx - sx
    dy = fy - sy
    if (dx * dx + dy * dy) ** 0.5 >= deadzone:
        sx = alpha * fx + (1.0 - alpha) * sx
        sy = alpha * fy + (1.0 - alpha) * sy
    smoothed.append((round(ts, 2), round(sx, 1), round(sy, 1)))

out = [smoothed[0]]
for pt in smoothed[1:-1]:
    if abs(pt[1] - out[-1][1]) >= 1.6 or abs(pt[2] - out[-1][2]) >= 1.6:
        out.append(pt)
if len(smoothed) > 1:
    out.append(smoothed[-1])
max_pts = min(64, max(24, int(round(dur_s / 3.0))))
if len(out) > max_pts:
    step = (len(out) - 1) / float(max_pts - 1)
    out = [out[round(i * step)] for i in range(max_pts)]

payload = [
    {
        "time": p[0],
        "faceX": p[1],
        "faceY": p[2],
        "posX": round(max(0.0, min(100.0, 50.0 + (50.0 - p[1]))), 1),
        "posY": round(max(0.0, min(100.0, 50.0 + (50.0 - p[2]))), 1),
    }
    for p in out
]
print("DORY_REFRAME_JSON:" + json.dumps(payload))
"#;

    let mut child = low_priority_command(&py.to_string_lossy())
        .env("PYTHONIOENCODING", "utf-8")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .args([
            "-c",
            py_script,
            path,
            &format!("{safe_start:.3}"),
            &format!("{safe_dur:.3}"),
            &format!("{safe_speed:.3}"),
            &format!("{:.4}", crop_x.clamp(0.0, 0.9)),
            &format!("{:.4}", crop_y.clamp(0.0, 0.9)),
            &format!("{:.4}", crop_w.clamp(0.08, 1.0)),
            &format!("{:.4}", crop_h.clamp(0.08, 1.0)),
            &user_rot.to_string(),
            if flip_h { "1" } else { "0" },
            &probed_rot.to_string(),
        ])
        .spawn()
        .map_err(|e| format!("No se pudo iniciar el seguimiento de rostro: {e}"))?;
    if !set_active_pid(child.id()) {
        let _ = child.wait();
        return Err("Seguimiento de rostro cancelado.".to_string());
    }
    let output = child
        .wait_with_output()
        .map_err(|e| format!("No se pudo completar el seguimiento de rostro: {e}"))?;
    clear_active_pid();
    if is_cancelled() {
        return Err("Seguimiento de rostro cancelado.".to_string());
    }
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        tracing::warn!(error = %err.trim(), "Reframe Python process failed");
        return Err(format_reframe_error(&err));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let json_payload = stdout
        .lines()
        .rev()
        .find_map(|l| l.strip_prefix(REFRAME_MARKER))
        .ok_or_else(|| "No se detectó un movimiento de rostro válido.".to_string())?;
    serde_json::from_str::<Vec<ReframePoint>>(json_payload)
        .map_err(|e| format!("No se pudieron leer las posiciones del rostro: {e}"))
}

#[cfg(test)]
mod tests {
    use super::{format_reframe_error, parse_rotation_from_ffprobe_json};

    #[test]
    fn parses_ffprobe_display_rotation_side_data_and_tags() {
        let side_data = br#"{"streams":[{"side_data_list":[{"rotation":-90}]}]}"#;
        assert_eq!(parse_rotation_from_ffprobe_json(side_data), 90);
        let side_data_pos = br#"{"streams":[{"side_data_list":[{"rotation":90}]}]}"#;
        assert_eq!(parse_rotation_from_ffprobe_json(side_data_pos), 270);
        let tag_rot = br#"{"streams":[{"tags":{"rotate":"180"}}]}"#;
        assert_eq!(parse_rotation_from_ffprobe_json(tag_rot), 180);
        let none = br#"{"streams":[{}]}"#;
        assert_eq!(parse_rotation_from_ffprobe_json(none), 0);
    }

    #[test]
    fn hides_python_traceback_and_paths_in_reframe_errors() {
        let tb = "moov atom not found\nTraceback (most recent call last):\n  File \"<string>\", line 12, in <module>\nRuntimeError: No se pudo abrir el video con OpenCV";
        assert_eq!(
            format_reframe_error(tb),
            "No se pudo abrir el video para seguir el rostro."
        );
        assert_eq!(
            format_reframe_error("AttributeError: module 'cv2' has no attribute 'CascadeClassifier'"),
            "OpenCV con soporte de detección de rostros no está disponible en el servidor."
        );
        assert_eq!(
            format_reframe_error("unexpected crash at /data/sessions/abc/uploads/x.mp4"),
            "No se pudo seguir el rostro en este clip."
        );
    }
}

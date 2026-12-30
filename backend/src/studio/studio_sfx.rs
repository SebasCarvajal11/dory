use std::f64::consts::PI;
use std::fs;
use std::path::PathBuf;

use serde::Serialize;

const SAMPLE_RATE: u32 = 48_000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SfxAsset {
    pub path: String,
    pub duration: f64,
    pub label: String,
}

use crate::core::job_control::studio_media_subdir;

fn sfx_dir() -> PathBuf {
    studio_media_subdir("sfx")
}

struct Lcg(u64);
impl Lcg {
    fn next_f64(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        ((self.0 >> 33) as f64) / (u32::MAX as f64 / 2.0) - 1.0
    }
}

fn write_wav_mono16(path: &PathBuf, samples: &[i16]) -> Result<(), String> {
    let data_bytes = (samples.len() * 2) as u32;
    let file_size = 36 + data_bytes;
    let mut buf = Vec::with_capacity(44 + data_bytes as usize);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&file_size.to_le_bytes());
    buf.extend_from_slice(b"WAVEfmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes()); // PCM
    buf.extend_from_slice(&1u16.to_le_bytes()); // mono
    buf.extend_from_slice(&SAMPLE_RATE.to_le_bytes());
    buf.extend_from_slice(&(SAMPLE_RATE * 2).to_le_bytes());
    buf.extend_from_slice(&2u16.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&data_bytes.to_le_bytes());
    for &s in samples {
        buf.extend_from_slice(&s.to_le_bytes());
    }
    fs::write(path, buf).map_err(|e| format!("Error guardando SFX: {e}"))
}

fn sfx_meta(kind: &str) -> (f64, &'static str) {
    match kind {
        "pop" => (0.11, "Pop"),
        "click" => (0.06, "Click"),
        "bass-hit" => (0.42, "Bass Hit"),
        "riser" => (1.20, "Riser"),
        "bleep" => (0.80, "Piiii (Censura)"),
        _ => (0.32, "Whoosh"),
    }
}

fn synth_samples(kind: &str) -> (Vec<i16>, &'static str, f64) {
    let sr = SAMPLE_RATE as f64;
    let mut rng = Lcg(0xA0AA_5F17_1234_9876);
    let (dur, label) = sfx_meta(kind);
    let total = (dur * sr) as usize;
    let mut out = Vec::with_capacity(total);
    let mut phase = 0.0_f64;
    let mut lp = 0.0_f64;
    let mut hp_prev = 0.0_f64;

    for i in 0..total {
        let t = i as f64 / sr;
        let p = (t / dur).clamp(0.0, 1.0);
        let v = match kind {
            "pop" => {
                let freq = 520.0 * (-p * 2.1).exp() + 90.0;
                phase += 2.0 * PI * freq / sr;
                let env = (1.0 - (-t * 280.0).exp()) * (-p * 5.2).exp();
                phase.sin() * env * 0.78
            }
            "click" => {
                let n = rng.next_f64();
                let hp = n - hp_prev;
                hp_prev = n;
                phase += 2.0 * PI * 1850.0 / sr;
                let env = (-p * 14.0).exp();
                (hp * 0.45 + phase.sin() * 0.55) * env * 0.7
            }
            "bass-hit" => {
                let freq = 128.0 * (-p * 2.6).exp() + 36.0;
                phase += 2.0 * PI * freq / sr;
                let env = (1.0 - (-t * 180.0).exp()) * (-p * 4.0).exp();
                (phase.sin() * 0.85 + (phase * 0.5).sin() * 0.25).tanh() * env * 0.85
            }
            "riser" => {
                let freq = 160.0 + p * p * 1650.0;
                phase += 2.0 * PI * freq / sr;
                let alpha = (0.015 + p * p * 0.35).clamp(0.01, 0.5);
                lp += alpha * (rng.next_f64() - lp);
                let env = (p.powf(2.2)) * if p > 0.94 { (1.0 - p) / 0.06 } else { 1.0 };
                (lp * 0.75 + phase.sin() * 0.2) * env * 0.65
            }
            "bleep" => {
                phase += 2.0 * PI * 1000.0 / sr;
                let fade = (t / 0.012).min(1.0).min(((dur - t) / 0.012).max(0.0));
                phase.sin() * fade * 0.52
            }
            _ => {
                // Whoosh: bandpass-like swept noise with bell envelope
                let center = (p * PI).sin();
                let alpha = (0.02 + center * 0.28).clamp(0.02, 0.45);
                let n = rng.next_f64();
                lp += alpha * (n - lp);
                let env = (p * PI).sin().powf(1.3);
                lp * env * 0.82
            }
        };
        let clamped = (v * 32767.0).clamp(-32767.0, 32767.0) as i16;
        out.push(clamped);
    }
    (out, label, dur)
}

pub async fn generate_sfx_asset(kind: String) -> Result<SfxAsset, String> {
    crate::core::session::spawn_blocking_in_session(move || {
        let safe = match kind.as_str() {
            "pop" | "click" | "bass-hit" | "riser" | "bleep" => kind.as_str(),
            _ => "whoosh",
        };
        let path = sfx_dir().join(format!("{safe}_v1.wav"));
        let cache_ok = path.exists() && fs::metadata(&path).map(|m| m.len() > 44).unwrap_or(false);
        let (samples, label, duration) = if cache_ok {
            let (d, l) = sfx_meta(safe);
            (Vec::new(), l, d)
        } else {
            synth_samples(safe)
        };
        if !samples.is_empty() {
            let tmp = path.with_extension("wav.tmp");
            write_wav_mono16(&tmp, &samples)?;
            let _ = fs::remove_file(&path);
            fs::rename(&tmp, &path).map_err(|e| format!("Error guardando SFX: {e}"))?;
        }
        Ok(SfxAsset {
            path: path.to_string_lossy().to_string(),
            duration,
            label: label.to_string(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

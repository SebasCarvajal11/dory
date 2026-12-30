use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

use crate::core::exec::silent_command;
use crate::core::job_control::studio_media_subdir;
use crate::core::python_runtime::find_python_for_module;

static FAILED_EMOJIS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

pub fn is_emoji_char(ch: char) -> bool {
    let cp = ch as u32;
    matches!(
        cp,
        0x2600..=0x27BF
            | 0x2B50
            | 0x231A..=0x231B
            | 0x23E9..=0x23FA
            | 0x1F000..=0x1FAFF
    )
}

fn is_skin_tone(ch: char) -> bool {
    matches!(ch as u32, 0x1F3FB..=0x1F3FF)
}

fn is_regional_indicator(ch: char) -> bool {
    matches!(ch as u32, 0x1F1E6..=0x1F1FF)
}

pub fn extract_emojis_and_strip(input: &str) -> (String, Vec<String>) {
    let mut cleaned = String::with_capacity(input.len());
    let mut emojis: Vec<String> = Vec::new();
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        // Flag sequence: pair of regional indicators
        if is_regional_indicator(ch) && i + 1 < chars.len() && is_regional_indicator(chars[i + 1]) {
            let seq = format!("{ch}{}", chars[i + 1]);
            if !emojis.contains(&seq) {
                emojis.push(seq);
            }
            i += 2;
            continue;
        }
        // Keycap sequence: [0-9#*] + optional FE0F + 20E3
        let is_keycap_base = ch.is_ascii_digit() || ch == '#' || ch == '*';
        if is_keycap_base {
            let mut look = i + 1;
            if look < chars.len() && chars[look] == '\u{FE0F}' {
                look += 1;
            }
            if look < chars.len() && chars[look] == '\u{20E3}' {
                let seq = format!("{ch}\u{20E3}");
                if !emojis.contains(&seq) {
                    emojis.push(seq);
                }
                i = look + 1;
                continue;
            }
        }
        if is_emoji_char(ch) {
            let has_fe0f = i + 1 < chars.len() && chars[i + 1] == '\u{FE0F}';
            let is_text_dingbat = matches!(
                ch as u32,
                0x2605 | 0x2606 | 0x2713 | 0x2714 | 0x2715 | 0x2716 | 0x2717 | 0x2718
            );
            if is_text_dingbat && !has_fe0f {
                cleaned.push(ch);
                i += 1;
                continue;
            }
            let mut seq = String::new();
            seq.push(ch);
            i += 1;
            // Consume variation selector, skin tone modifiers, and ZWJ-joined emoji chains intact
            loop {
                while i < chars.len() && (chars[i] == '\u{FE0F}' || is_skin_tone(chars[i])) {
                    if is_skin_tone(chars[i]) || (chars[i] == '\u{FE0F}' && i + 1 < chars.len() && chars[i + 1] == '\u{200D}') {
                        seq.push(chars[i]);
                    }
                    i += 1;
                }
                if i + 1 < chars.len() && chars[i] == '\u{200D}' && is_emoji_char(chars[i + 1]) {
                    seq.push('\u{200D}');
                    seq.push(chars[i + 1]);
                    i += 2;
                    continue;
                }
                break;
            }
            if !emojis.contains(&seq) {
                emojis.push(seq);
            }
            continue;
        } else if ch != '\u{FE0F}' && ch != '\u{200D}' && ch != '\u{20E3}' {
            cleaned.push(ch);
        }
        i += 1;
    }
    let normalized = cleaned
        .lines()
        .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    (normalized, emojis)
}

fn emoji_codepoint_hex(emoji: &str) -> String {
    emoji
        .chars()
        .filter(|&c| c != '\u{FE0F}')
        .map(|c| format!("{:x}", c as u32))
        .collect::<Vec<_>>()
        .join("-")
}

/// Renders color emoji PNGs offline using Pillow + NotoColorEmoji / Segoe UI Emoji.
pub fn ensure_emoji_png(emoji: &str) -> Option<PathBuf> {
    let hex = emoji_codepoint_hex(emoji);
    if hex.is_empty() {
        return None;
    }
    if FAILED_EMOJIS
        .get_or_init(|| Mutex::new(HashSet::new()))
        .lock()
        .ok()
        .is_some_and(|s| s.contains(&hex))
    {
        return None;
    }
    let dir = studio_media_subdir("emojis");
    let out = dir.join(format!("{hex}.png"));
    if out.exists() && fs::metadata(&out).map(|m| m.len() > 100).unwrap_or(false) {
        return Some(out);
    }
    if crate::core::job_control::is_cancelled() {
        return None;
    }

    if let Some(py) = find_python_for_module("PIL") {
        let script = r#"
import sys, os
from PIL import Image, ImageDraw, ImageFont
ch, dst = sys.argv[1], sys.argv[2]
cands = [
    "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf",
    r"C:\Windows\Fonts\seguiemj.ttf",
]
font_path = next((p for p in cands if os.path.exists(p)), None)
if not font_path:
    sys.exit(1)
size = 109 if "NotoColorEmoji" in font_path else 72
img = Image.new("RGBA", (size + 24, size + 24), (0, 0, 0, 0))
draw = ImageDraw.Draw(img)
font = ImageFont.truetype(font_path, size)
draw.text((8, 8), ch, font=font, embedded_color=True)
bbox = img.getbbox()
if bbox:
    img = img.crop(bbox)
    img.thumbnail((72, 72), Image.LANCZOS)
img.save(dst, "PNG")
"#;
        let ok = silent_command(&py.to_string_lossy())
            .env("PYTHONIOENCODING", "utf-8")
            .args(["-c", script, emoji, &out.to_string_lossy()])
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if ok && out.exists() && fs::metadata(&out).map(|m| m.len() > 100).unwrap_or(false) {
            return Some(out);
        }
        let _ = fs::remove_file(&out);
    }

    if let Ok(mut set) = FAILED_EMOJIS.get_or_init(|| Mutex::new(HashSet::new())).lock() {
        set.insert(hex);
    }
    None
}

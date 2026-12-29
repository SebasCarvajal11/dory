use std::path::PathBuf;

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

pub fn extract_emojis_and_strip(input: &str) -> (String, Vec<String>) {
    let mut cleaned = String::with_capacity(input.len());
    let mut emojis: Vec<String> = Vec::new();
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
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
            } else {
                let mut seq = String::new();
                seq.push(ch);
                if has_fe0f {
                    i += 1;
                }
                if !emojis.contains(&seq) {
                    emojis.push(seq);
                }
            }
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

/// Offline-safe stub for containerized server builds (emojis render in browser preview;
/// ASS subtitle export strips unsupported emoji codepoints cleanly without network stalls).
pub fn ensure_emoji_png(_emoji: &str) -> Option<PathBuf> {
    None
}

//! Commandes Tauri du générateur de mot de passe.
//!
//! - `generate_password` : chaîne aléatoire à partir de classes de caractères
//!   configurables (OsRng + inclusion garantie + Fisher-Yates).
//! - `generate_passphrase` : phrase mémorisable construite à partir de la
//!   wordlist embarquée (1 296 mots, ~10,34 bits/mot).
//! - `copy_sensitive_password` : écrit dans le presse-papiers OS avec les
//!   formats d'exclusion Windows (`ExcludeClipboardContentFromMonitorProcessing`,
//!   `CanIncludeInClipboardHistory = 0`, `CanUploadClipboardDataToCloud = 0`)
//!   + auto-effacement optionnel garanti côté Rust.
//!
//! Le score (0–4) combine `zxcvbn` et un plafond basé sur l'entropie réelle
//! (`entropy_bits`) afin de ne jamais surévaluer une passphrase courte.

use arboard::Clipboard;
use rand::rngs::OsRng;
use rand::seq::SliceRandom;
use rand::Rng;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use crate::error::{ToolError, ToolResult};
use crate::tools::clipboard::SuppressState;
use crate::tools::password::wordlist::WORDS;

const UPPER: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const LOWER: &str = "abcdefghijklmnopqrstuvwxyz";
const DIGITS: &str = "0123456789";
const SYMBOLS: &str = "!@#$%^&*()-_=+[]{};:,.<>?/";
/// Caractères ambigus visuellement filtrés sur option.
const AMBIGUOUS: &[char] = &['l', '1', 'I', 'O', '0', 'o'];

static SENSITIVE_GEN: AtomicU64 = AtomicU64::new(0);
static LAST_SENSITIVE_TEXT: OnceLock<Mutex<Option<String>>> = OnceLock::new();

fn last_sensitive_slot() -> &'static Mutex<Option<String>> {
    LAST_SENSITIVE_TEXT.get_or_init(|| Mutex::new(None))
}

#[derive(Deserialize, Debug, Default)]
pub struct PasswordOpts {
    pub length: u32,
    pub upper: bool,
    pub lower: bool,
    pub digits: bool,
    pub symbols: bool,
    #[serde(default)]
    pub extra_chars: String,
    #[serde(default)]
    pub exclude_ambiguous: bool,
}

#[derive(Deserialize, Debug)]
pub struct PassphraseOpts {
    pub word_count: u32,
    pub separator: String,
    pub capitalize: bool,
    pub append_digits: bool,
    pub append_symbol: bool,
}

#[derive(Serialize, Debug)]
pub struct PasswordResult {
    pub value: String,
    pub entropy_bits: f64,
    pub score: u8,
}

#[tauri::command]
pub fn generate_password(opts: PasswordOpts) -> ToolResult<PasswordResult> {
    if !(4..=128).contains(&opts.length) {
        return Err(ToolError::InvalidInput(
            "length must be between 4 and 128".into(),
        ));
    }
    if !opts.upper && !opts.lower && !opts.digits && !opts.symbols && opts.extra_chars.is_empty() {
        return Err(ToolError::InvalidInput(
            "at least one character class must be enabled".into(),
        ));
    }

    let pools = build_class_pools(&opts);
    let charset = build_charset(&opts);
    if charset.is_empty() {
        return Err(ToolError::InvalidInput(
            "character set is empty after filtering".into(),
        ));
    }

    let mut rng = OsRng;
    let target_len = opts.length as usize;
    let mut chars: Vec<char> = Vec::with_capacity(target_len);

    for pool in &pools {
        if chars.len() >= target_len {
            break;
        }
        if !pool.is_empty() {
            chars.push(pool[rng.gen_range(0..pool.len())]);
        }
    }
    while chars.len() < target_len {
        chars.push(charset[rng.gen_range(0..charset.len())]);
    }
    chars.shuffle(&mut rng);
    let value: String = chars.into_iter().collect();

    let entropy_bits = (charset.len() as f64).log2() * opts.length as f64;
    let score = score_password_with_entropy(&value, entropy_bits);
    Ok(PasswordResult {
        value,
        entropy_bits,
        score,
    })
}

#[tauri::command]
pub fn generate_passphrase(opts: PassphraseOpts) -> ToolResult<PasswordResult> {
    if !(3..=10).contains(&opts.word_count) {
        return Err(ToolError::InvalidInput(
            "word_count must be between 3 and 10".into(),
        ));
    }
    let mut rng = OsRng;
    let separator = if opts.separator.is_empty() {
        "-".to_string()
    } else {
        opts.separator
    };

    let mut parts: Vec<String> = (0..opts.word_count)
        .map(|_| {
            let w: &&str = WORDS.choose(&mut rng).expect("wordlist non-empty");
            if opts.capitalize {
                capitalize(w)
            } else {
                (*w).to_string()
            }
        })
        .collect();

    if opts.append_digits {
        let n: u32 = rng.gen_range(0..100);
        parts.push(format!("{n:02}"));
    }
    if opts.append_symbol {
        let symbols: Vec<char> = SYMBOLS.chars().collect();
        let s = symbols[rng.gen_range(0..symbols.len())];
        if let Some(last) = parts.last_mut() {
            last.push(s);
        }
    }

    let value = parts.join(&separator);
    let mut entropy_bits = (WORDS.len() as f64).log2() * opts.word_count as f64;
    if opts.append_digits {
        entropy_bits += (100.0_f64).log2();
    }
    if opts.append_symbol {
        entropy_bits += (SYMBOLS.chars().count() as f64).log2();
    }

    let score = score_password_with_entropy(&value, entropy_bits);
    Ok(PasswordResult {
        value,
        entropy_bits,
        score,
    })
}

fn clear_if_matches_sync(
    suppress_arc: &Arc<Mutex<crate::tools::clipboard::SuppressNext>>,
    expected: &str,
) -> ToolResult<bool> {
    let _io_guard = crate::tools::clipboard::clipboard_io_lock()
        .lock()
        .unwrap_or_else(|e| e.into_inner());

    let mut cb = Clipboard::new().map_err(|e| ToolError::Message(format!("clipboard: {e}")))?;
    let Ok(current) = cb.get_text() else {
        return Ok(false);
    };
    if current != expected {
        return Ok(false);
    }

    let _ = cb.clear();
    #[cfg(windows)]
    {
        let seq = crate::tools::clipboard::win_files::clipboard_sequence_number();
        if seq != 0 {
            suppress_arc
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clipboard_seq = Some(seq);
        }
    }
    Ok(true)
}

/// Copie un mot de passe généré dans le presse-papiers OS avec les marqueurs
/// d'exclusion Windows (bloque `Win+V`, Cloud Sync et le watcher TyroLabs),
/// et planifie un auto-effacement sécurisé côté Rust si `auto_clear_secs > 0`.
#[tauri::command]
pub async fn copy_sensitive_password(
    suppress: tauri::State<'_, SuppressState>,
    text: String,
    auto_clear_secs: Option<u64>,
) -> ToolResult<()> {
    if text.is_empty() || text.len() > 2048 {
        return Err(ToolError::InvalidInput("secret invalide".into()));
    }
    let suppress_arc = Arc::clone(&suppress.0);
    let text_for_copy = text.clone();

    tauri::async_runtime::spawn_blocking(move || -> ToolResult<()> {
        {
            let mut guard = suppress_arc.lock().unwrap_or_else(|e| e.into_inner());
            guard.text = Some(text_for_copy.clone());
        }

        let _io_guard = crate::tools::clipboard::clipboard_io_lock()
            .lock()
            .unwrap_or_else(|e| e.into_inner());

        #[cfg(windows)]
        {
            let mut last_err = None;
            for attempt in 0..6 {
                if attempt > 0 {
                    std::thread::sleep(Duration::from_millis(30));
                }
                match crate::tools::clipboard::win_files::write_sensitive_clipboard_text(
                    &text_for_copy,
                ) {
                    Ok(()) => {
                        let seq = crate::tools::clipboard::win_files::clipboard_sequence_number();
                        if seq != 0 {
                            suppress_arc
                                .lock()
                                .unwrap_or_else(|e| e.into_inner())
                                .clipboard_seq = Some(seq);
                        }
                        return Ok(());
                    }
                    Err(e) => last_err = Some(e),
                }
            }
            Err(ToolError::Message(
                last_err.unwrap_or_else(|| "sensitive clipboard copy failed".into()),
            ))
        }

        #[cfg(not(windows))]
        {
            let mut cb =
                Clipboard::new().map_err(|e| ToolError::Message(format!("clipboard: {e}")))?;
            cb.set_text(text_for_copy)
                .map_err(|e| ToolError::Message(format!("clipboard set_text: {e}")))?;
            Ok(())
        }
    })
    .await
    .map_err(|e| ToolError::Message(format!("copy sensitive join: {e}")))??;

    // Enregistre le secret actif + arme le timer côté Rust (immunisé contre le
    // throttling WebView quand la fenêtre est cachée).
    let gen = SENSITIVE_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    *last_sensitive_slot()
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = Some(text.clone());

    if let Some(secs) = auto_clear_secs.filter(|&s| s > 0 && s <= 600) {
        let suppress_timer = Arc::clone(&suppress.0);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(secs));
            if SENSITIVE_GEN.load(Ordering::SeqCst) != gen {
                return;
            }
            let _ = clear_if_matches_sync(&suppress_timer, &text);
            let mut slot = last_sensitive_slot()
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            if slot.as_deref() == Some(text.as_str()) {
                *slot = None;
            }
        });
    }

    Ok(())
}

fn filter_pool(raw: &str, exclude_ambiguous: bool) -> Vec<char> {
    let mut out: Vec<char> = Vec::new();
    for c in raw.chars() {
        if exclude_ambiguous && AMBIGUOUS.contains(&c) {
            continue;
        }
        if !out.contains(&c) {
            out.push(c);
        }
    }
    out
}

fn build_class_pools(opts: &PasswordOpts) -> Vec<Vec<char>> {
    let mut pools = Vec::new();
    if opts.upper {
        pools.push(filter_pool(UPPER, opts.exclude_ambiguous));
    }
    if opts.lower {
        pools.push(filter_pool(LOWER, opts.exclude_ambiguous));
    }
    if opts.digits {
        pools.push(filter_pool(DIGITS, opts.exclude_ambiguous));
    }
    if opts.symbols {
        pools.push(filter_pool(SYMBOLS, opts.exclude_ambiguous));
    }
    if !opts.extra_chars.is_empty() {
        let extra = filter_pool(&opts.extra_chars, opts.exclude_ambiguous);
        if !extra.is_empty() {
            pools.push(extra);
        }
    }
    pools
}

fn build_charset(opts: &PasswordOpts) -> Vec<char> {
    let mut chars: Vec<char> = Vec::new();
    if opts.upper {
        chars.extend(UPPER.chars());
    }
    if opts.lower {
        chars.extend(LOWER.chars());
    }
    if opts.digits {
        chars.extend(DIGITS.chars());
    }
    if opts.symbols {
        chars.extend(SYMBOLS.chars());
    }
    for c in opts.extra_chars.chars() {
        if !chars.contains(&c) {
            chars.push(c);
        }
    }
    if opts.exclude_ambiguous {
        chars.retain(|c| !AMBIGUOUS.contains(c));
    }
    chars
}

fn capitalize(word: &str) -> String {
    let mut chars = word.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

fn score_password_with_entropy(pw: &str, entropy_bits: f64) -> u8 {
    let z_score = match zxcvbn::zxcvbn(pw, &[]).score() {
        zxcvbn::Score::Zero => 0,
        zxcvbn::Score::One => 1,
        zxcvbn::Score::Two => 2,
        zxcvbn::Score::Three => 3,
        zxcvbn::Score::Four => 4,
        _ => 0,
    };
    let entropy_cap = if entropy_bits < 36.0 {
        1
    } else if entropy_bits < 52.0 {
        2
    } else if entropy_bits < 70.0 {
        3
    } else {
        4
    };
    z_score.min(entropy_cap)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn random_password_respects_length_and_classes() {
        let opts = PasswordOpts {
            length: 32,
            upper: true,
            lower: true,
            digits: true,
            symbols: true,
            extra_chars: String::new(),
            exclude_ambiguous: false,
        };
        let r = generate_password(opts).expect("should generate");
        assert_eq!(r.value.chars().count(), 32);
        assert!(r.entropy_bits >= 128.0, "entropy {} < 128", r.entropy_bits);
    }

    #[test]
    fn excludes_ambiguous_chars() {
        let opts = PasswordOpts {
            length: 64,
            upper: true,
            lower: true,
            digits: true,
            symbols: false,
            extra_chars: String::new(),
            exclude_ambiguous: true,
        };
        for _ in 0..20 {
            let r = generate_password(PasswordOpts {
                length: opts.length,
                upper: opts.upper,
                lower: opts.lower,
                digits: opts.digits,
                symbols: opts.symbols,
                extra_chars: String::new(),
                exclude_ambiguous: true,
            })
            .expect("should generate");
            for c in r.value.chars() {
                assert!(
                    !AMBIGUOUS.contains(&c),
                    "found ambiguous char {c} in {}",
                    r.value
                );
            }
        }
    }

    #[test]
    fn passphrase_uses_wordlist_and_caps_low_entropy_score() {
        let r = generate_passphrase(PassphraseOpts {
            word_count: 3,
            separator: "-".into(),
            capitalize: false,
            append_digits: false,
            append_symbol: false,
        })
        .expect("should generate");
        let parts: Vec<&str> = r.value.split('-').collect();
        assert_eq!(parts.len(), 3);
        for p in parts {
            assert!(WORDS.contains(&p), "{p} not in wordlist");
        }
        assert!(r.score <= 2, "3-word passphrase must not be rated score 4");
    }

    #[test]
    fn rejects_invalid_inputs() {
        assert!(generate_password(PasswordOpts {
            length: 2,
            lower: true,
            ..Default::default()
        })
        .is_err());
        assert!(generate_password(PasswordOpts {
            length: 16,
            ..Default::default()
        })
        .is_err());
    }

    #[test]
    fn random_password_includes_every_enabled_class() {
        for _ in 0..50 {
            let r = generate_password(PasswordOpts {
                length: 8,
                upper: true,
                lower: true,
                digits: true,
                symbols: true,
                extra_chars: String::new(),
                exclude_ambiguous: false,
            })
            .expect("should generate");
            assert_eq!(r.value.chars().count(), 8);
            assert!(r.value.chars().any(|c| UPPER.contains(c)));
            assert!(r.value.chars().any(|c| LOWER.contains(c)));
            assert!(r.value.chars().any(|c| DIGITS.contains(c)));
            assert!(r.value.chars().any(|c| SYMBOLS.contains(c)));
        }
    }
}

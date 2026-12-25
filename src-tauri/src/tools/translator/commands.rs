use serde::Serialize;
use std::io::Read;
use std::sync::OnceLock;
use std::time::Duration;

use crate::error::{ToolError, ToolResult};

const MAX_TRANSLATE_INPUT_BYTES: usize = 50 * 1024;
const MAX_TRANSLATE_RESPONSE_BYTES: u64 = 2 * 1024 * 1024;

static TRANSLATE_AGENT: OnceLock<ureq::Agent> = OnceLock::new();

fn http_agent() -> &'static ureq::Agent {
    TRANSLATE_AGENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(10))
            .redirects(0)
            .build()
    })
}

fn validate_lang_code(raw: &str, allow_auto: bool) -> ToolResult<String> {
    let trimmed = raw.trim().to_ascii_lowercase();
    if trimmed.is_empty() {
        return if allow_auto {
            Ok("auto".into())
        } else {
            Err(ToolError::InvalidInput("code langue manquant".into()))
        };
    }
    if trimmed == "auto" {
        return if allow_auto {
            Ok(trimmed)
        } else {
            Err(ToolError::InvalidInput("langue cible invalide".into()))
        };
    }
    if trimmed.len() >= 2
        && trimmed.len() <= 10
        && trimmed
            .chars()
            .all(|c| c.is_ascii_alphabetic() || c == '-')
    {
        Ok(trimmed)
    } else {
        Err(ToolError::InvalidInput("code langue invalide".into()))
    }
}

#[derive(Serialize)]
pub struct TranslationResult {
    pub translated_text: String,
    pub detected_lang: Option<String>,
}

#[tauri::command]
pub async fn translate_text(
    text: String,
    source_lang: String,
    target_lang: String,
) -> ToolResult<TranslationResult> {
    if text.trim().is_empty() {
        return Err(ToolError::InvalidInput("empty_text".to_string()));
    }
    if text.len() > MAX_TRANSLATE_INPUT_BYTES {
        return Err(ToolError::InvalidInput("text_too_long".to_string()));
    }

    let sl = validate_lang_code(&source_lang, true)?;
    let tl = validate_lang_code(&target_lang, false)?;

    tauri::async_runtime::spawn_blocking(move || {
        // POST form-encoded pour éviter les limites de longueur d'URL (HTTP 414) sur les textes longs.
        let resp = http_agent()
            .post("https://translate.googleapis.com/translate_a/single")
            .set(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            )
            .query("client", "gtx")
            .query("sl", &sl)
            .query("tl", &tl)
            .query("dt", "t")
            .send_form(&[("q", &text)])
            .map_err(|e| match e {
                ureq::Error::Status(code, _) => {
                    ToolError::Message(format!("Translation service returned HTTP {code}"))
                }
                ureq::Error::Transport(t) => ToolError::Message(format!("Network error: {t}")),
            })?;

        let mut body = Vec::new();
        resp.into_reader()
            .take(MAX_TRANSLATE_RESPONSE_BYTES + 1)
            .read_to_end(&mut body)?;
        if body.len() as u64 > MAX_TRANSLATE_RESPONSE_BYTES {
            return Err(ToolError::Message("Translation response too large".into()));
        }

        let response: serde_json::Value = serde_json::from_slice(&body)?;

        let sentences = response
            .as_array()
            .and_then(|arr| arr.first())
            .and_then(|val| val.as_array())
            .ok_or_else(|| ToolError::Message("Invalid response format".to_string()))?;

        let mut translated_text = String::new();
        for sentence in sentences {
            if let Some(trans) = sentence
                .as_array()
                .and_then(|s| s.first())
                .and_then(|s| s.as_str())
            {
                translated_text.push_str(trans);
            }
        }

        if translated_text.is_empty() {
            return Err(ToolError::Message("Empty translation response".to_string()));
        }

        let detected_lang = response
            .as_array()
            .and_then(|arr| arr.get(2))
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_uppercase())
            .filter(|s| !s.is_empty());

        Ok(TranslationResult {
            translated_text,
            detected_lang,
        })
    })
    .await
    .map_err(|e| ToolError::Message(format!("join error: {e}")))?
}

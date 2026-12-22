use serde::Serialize;
use std::time::Duration;

use crate::error::{ToolError, ToolResult};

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

    tauri::async_runtime::spawn_blocking(move || {
        let sl = if source_lang.trim().is_empty() {
            "auto".to_string()
        } else {
            source_lang.to_lowercase()
        };
        let tl = target_lang.to_lowercase();

        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(10))
            .build();

        // POST form-encoded pour éviter les limites de longueur d'URL (HTTP 414) sur les textes longs.
        let response: serde_json::Value = agent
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
            .map_err(|e| {
                if let ureq::Error::Status(code, resp) = e {
                    let err_msg = resp
                        .into_string()
                        .unwrap_or_else(|_| "Unknown error".to_string());
                    ToolError::Message(format!("HTTP {code}: {err_msg}"))
                } else {
                    ToolError::Message(format!("Network error: {e}"))
                }
            })?
            .into_json()?;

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

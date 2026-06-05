use crate::error::{ToolError, ToolResult};

#[tauri::command]
pub fn translate_text(
    text: String,
    source_lang: String,
    target_lang: String,
) -> ToolResult<String> {
    if text.trim().is_empty() {
        return Err(ToolError::InvalidInput("Le texte à traduire est vide.".to_string()));
    }

    let sl = if source_lang.trim().is_empty() {
        "auto"
    } else {
        &source_lang
    };

    let response: serde_json::Value = ureq::get("https://translate.googleapis.com/translate_a/single")
        .set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
        .query("client", "gtx")
        .query("sl", sl)
        .query("tl", &target_lang)
        .query("dt", "t")
        .query("q", &text)
        .call()
        .map_err(|e| {
            if let ureq::Error::Status(code, resp) = e {
                let err_msg = resp.into_string().unwrap_or_else(|_| "Unknown error".to_string());
                ToolError::Message(format!("Erreur Google Translate (code {}): {}", code, err_msg))
            } else {
                ToolError::Message(format!("Erreur réseau lors de la traduction : {}", e))
            }
        })?
        .into_json()?;

    let sentences = response
        .as_array()
        .and_then(|arr| arr.first())
        .and_then(|val| val.as_array())
        .ok_or_else(|| ToolError::Message("Format de réponse invalide".to_string()))?;

    let mut translated_text = String::new();
    for sentence in sentences {
        if let Some(trans) = sentence.as_array().and_then(|s| s.first()).and_then(|s| s.as_str()) {
            translated_text.push_str(trans);
        }
    }

    if translated_text.is_empty() {
        return Err(ToolError::Message("Aucune traduction retournée par Google Translate.".to_string()));
    }

    Ok(translated_text)
}

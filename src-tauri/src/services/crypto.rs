//! Primitives cryptographiques locales natives Windows (zéro dépendance externe) :
//! - **DPAPI** (`CryptProtectData` / `CryptUnprotectData`, `CRYPTPROTECT_UI_FORBIDDEN`)
//!   pour le chiffrement transparent au repos des stores JSON sensibles lié à la
//!   session utilisateur Windows.
//! - **CNG (`BCrypt`)** : dérivation PBKDF2-HMAC-SHA256 (200 000 itérations) +
//!   **AES-256-GCM** authentifié pour les archives de sauvegarde chiffrées par mot de passe.

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};

use rand::rngs::OsRng;
use rand::RngCore;

use crate::error::{ToolError, ToolResult};

pub const DPAPI_ENVELOPE_KEY: &str = "__tyrolabs_dpapi_v1";
pub const BACKUP_ENC_MAGIC: &[u8; 8] = b"TYROENC1";
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;
const TAG_LEN: usize = 16;
const PBKDF2_ITERATIONS: u64 = 200_000;

static ENCRYPT_AT_REST: AtomicBool = AtomicBool::new(false);

pub fn is_encrypt_at_rest_enabled() -> bool {
    ENCRYPT_AT_REST.load(Ordering::Relaxed)
}

pub fn set_encrypt_at_rest_flag(enabled: bool) {
    ENCRYPT_AT_REST.store(enabled, Ordering::Relaxed);
}

// ──────────────────────────── Base64 RFC 4648 ────────────────────────────────

const B64_TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn base64_encode(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64_TABLE[((n >> 18) & 0x3F) as usize] as char);
        out.push(B64_TABLE[((n >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(B64_TABLE[((n >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(B64_TABLE[(n & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

pub fn base64_decode(input: &str) -> Option<Vec<u8>> {
    let bytes: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if bytes.is_empty() || !bytes.len().is_multiple_of(4) {
        return None;
    }
    let val = |b: u8| -> Option<u32> {
        match b {
            b'A'..=b'Z' => Some((b - b'A') as u32),
            b'a'..=b'z' => Some((b - b'a' + 26) as u32),
            b'0'..=b'9' => Some((b - b'0' + 52) as u32),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let mut out = Vec::with_capacity((bytes.len() / 4) * 3);
    for chunk in bytes.chunks_exact(4) {
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        let pad_c = chunk[2] == b'=';
        let pad_d = chunk[3] == b'=';
        let c = if pad_c { 0 } else { val(chunk[2])? };
        let d = if pad_d { 0 } else { val(chunk[3])? };
        let n = (a << 18) | (b << 12) | (c << 6) | d;
        out.push(((n >> 16) & 0xFF) as u8);
        if !pad_c {
            out.push(((n >> 8) & 0xFF) as u8);
        }
        if !pad_d {
            out.push((n & 0xFF) as u8);
        }
    }
    Some(out)
}

// ──────────────────────────── Windows DPAPI ──────────────────────────────────

#[cfg(windows)]
pub fn dpapi_protect(plaintext: &[u8]) -> ToolResult<Vec<u8>> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: plaintext.len() as u32,
        pbData: plaintext.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptProtectData(
            &in_blob,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| ToolError::Message(format!("DPAPI protect: {e}")))?;
    }
    let slice = unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) };
    let owned = slice.to_vec();
    unsafe {
        let _ = LocalFree(Some(HLOCAL(out_blob.pbData as *mut c_void)));
    }
    Ok(owned)
}

#[cfg(not(windows))]
pub fn dpapi_protect(plaintext: &[u8]) -> ToolResult<Vec<u8>> {
    Ok(plaintext.to_vec())
}

#[cfg(windows)]
pub fn dpapi_unprotect(ciphertext: &[u8]) -> ToolResult<Vec<u8>> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: ciphertext.len() as u32,
        pbData: ciphertext.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptUnprotectData(
            &in_blob,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| ToolError::Message(format!("DPAPI unprotect: {e}")))?;
    }
    let slice = unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) };
    let owned = slice.to_vec();
    unsafe {
        let _ = LocalFree(Some(HLOCAL(out_blob.pbData as *mut c_void)));
    }
    Ok(owned)
}

#[cfg(not(windows))]
pub fn dpapi_unprotect(ciphertext: &[u8]) -> ToolResult<Vec<u8>> {
    Ok(ciphertext.to_vec())
}

/// Protège une valeur JSON par DPAPI si `encrypt == true`, sinon la renvoie telle quelle.
pub fn protect_json_value(value: serde_json::Value, encrypt: bool) -> serde_json::Value {
    if !encrypt {
        return value;
    }
    let Ok(bytes) = serde_json::to_vec(&value) else {
        return value;
    };
    match dpapi_protect(&bytes) {
        Ok(protected) => {
            let mut map = serde_json::Map::new();
            map.insert(
                DPAPI_ENVELOPE_KEY.to_string(),
                serde_json::Value::String(base64_encode(&protected)),
            );
            serde_json::Value::Object(map)
        }
        Err(_) => value,
    }
}

/// Déchiffre une enveloppe DPAPI si présente, ou renvoie la valeur JSON en clair inchangée.
pub fn unprotect_json_value(value: serde_json::Value) -> Option<serde_json::Value> {
    if let Some(obj) = value.as_object() {
        if obj.len() == 1 {
            if let Some(b64) = obj.get(DPAPI_ENVELOPE_KEY).and_then(|v| v.as_str()) {
                let raw = base64_decode(b64)?;
                let plain = dpapi_unprotect(&raw).ok()?;
                return serde_json::from_slice(&plain).ok();
            }
        }
    }
    Some(value)
}

// ────────────────── Chiffrement Backup AES-256-GCM + PBKDF2 ──────────────────

#[cfg(windows)]
fn derive_pbkdf2_sha256(password: &str, salt: &[u8]) -> ToolResult<[u8; 32]> {
    use windows::Win32::Security::Cryptography::{
        BCryptCloseAlgorithmProvider, BCryptDeriveKeyPBKDF2, BCryptOpenAlgorithmProvider,
        BCRYPT_ALG_HANDLE, BCRYPT_ALG_HANDLE_HMAC_FLAG, BCRYPT_SHA256_ALGORITHM,
    };

    let mut alg = BCRYPT_ALG_HANDLE::default();
    unsafe {
        BCryptOpenAlgorithmProvider(
            &mut alg,
            BCRYPT_SHA256_ALGORITHM,
            None,
            BCRYPT_ALG_HANDLE_HMAC_FLAG,
        )
        .ok()
        .map_err(|e| ToolError::Message(format!("PBKDF2 alg open: {e}")))?;
    }

    let mut key = [0u8; 32];
    let res = unsafe {
        BCryptDeriveKeyPBKDF2(
            alg,
            Some(password.as_bytes()),
            Some(salt),
            PBKDF2_ITERATIONS,
            &mut key,
            0,
        )
        .ok()
    };
    unsafe {
        let _ = BCryptCloseAlgorithmProvider(alg, 0);
    }
    res.map_err(|e| ToolError::Message(format!("PBKDF2 derive: {e}")))?;
    Ok(key)
}

#[cfg(windows)]
pub fn encrypt_backup_bytes(plaintext: &[u8], password: &str) -> ToolResult<Vec<u8>> {
    use windows::Win32::Security::Cryptography::{
        BCryptCloseAlgorithmProvider, BCryptDestroyKey, BCryptEncrypt, BCryptGenerateSymmetricKey,
        BCryptOpenAlgorithmProvider, BCryptSetProperty, BCRYPT_AES_ALGORITHM, BCRYPT_ALG_HANDLE,
        BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO, BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO_VERSION,
        BCRYPT_CHAINING_MODE, BCRYPT_CHAIN_MODE_GCM, BCRYPT_FLAGS, BCRYPT_KEY_HANDLE,
    };

    let mut salt = [0u8; SALT_LEN];
    let mut nonce = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut salt);
    OsRng.fill_bytes(&mut nonce);

    let key = derive_pbkdf2_sha256(password, &salt)?;

    let mut alg = BCRYPT_ALG_HANDLE::default();
    unsafe {
        BCryptOpenAlgorithmProvider(&mut alg, BCRYPT_AES_ALGORITHM, None, Default::default())
            .ok()
            .map_err(|e| ToolError::Message(format!("AES open: {e}")))?;
    }

    let gcm_mode_u16 = unsafe { BCRYPT_CHAIN_MODE_GCM.as_wide() };
    let mut gcm_mode_bytes = Vec::with_capacity((gcm_mode_u16.len() + 1) * 2);
    for w in gcm_mode_u16 {
        gcm_mode_bytes.extend_from_slice(&w.to_le_bytes());
    }
    gcm_mode_bytes.extend_from_slice(&0u16.to_le_bytes());

    let set_res =
        unsafe { BCryptSetProperty(alg.into(), BCRYPT_CHAINING_MODE, &gcm_mode_bytes, 0).ok() };
    if let Err(e) = set_res {
        unsafe {
            let _ = BCryptCloseAlgorithmProvider(alg, 0);
        }
        return Err(ToolError::Message(format!("AES GCM mode: {e}")));
    }

    let mut h_key = BCRYPT_KEY_HANDLE::default();
    let key_res = unsafe { BCryptGenerateSymmetricKey(alg, &mut h_key, None, &key, 0).ok() };
    if let Err(e) = key_res {
        unsafe {
            let _ = BCryptCloseAlgorithmProvider(alg, 0);
        }
        return Err(ToolError::Message(format!("AES key gen: {e}")));
    }

    let mut tag = [0u8; TAG_LEN];
    let mut aad = *BACKUP_ENC_MAGIC;
    let mut nonce_copy = nonce;
    let auth_info = BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO {
        cbSize: std::mem::size_of::<BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO>() as u32,
        dwInfoVersion: BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO_VERSION,
        pbNonce: nonce_copy.as_mut_ptr(),
        cbNonce: NONCE_LEN as u32,
        pbAuthData: aad.as_mut_ptr(),
        cbAuthData: aad.len() as u32,
        pbTag: tag.as_mut_ptr(),
        cbTag: TAG_LEN as u32,
        ..Default::default()
    };

    let mut ciphertext = vec![0u8; plaintext.len()];
    let mut written: u32 = 0;
    let enc_res = unsafe {
        BCryptEncrypt(
            h_key,
            Some(plaintext),
            Some(&auth_info as *const _ as *const c_void),
            None,
            Some(&mut ciphertext),
            &mut written,
            BCRYPT_FLAGS(0),
        )
        .ok()
    };

    unsafe {
        let _ = BCryptDestroyKey(h_key);
        let _ = BCryptCloseAlgorithmProvider(alg, 0);
    }

    enc_res.map_err(|e| ToolError::Message(format!("AES-GCM encrypt: {e}")))?;
    ciphertext.truncate(written as usize);

    let mut out = Vec::with_capacity(8 + SALT_LEN + NONCE_LEN + TAG_LEN + ciphertext.len());
    out.extend_from_slice(BACKUP_ENC_MAGIC);
    out.extend_from_slice(&salt);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&tag);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

#[cfg(windows)]
pub fn decrypt_backup_bytes(blob: &[u8], password: &str) -> ToolResult<Vec<u8>> {
    use windows::Win32::Security::Cryptography::{
        BCryptCloseAlgorithmProvider, BCryptDestroyKey, BCryptDecrypt, BCryptGenerateSymmetricKey,
        BCryptOpenAlgorithmProvider, BCryptSetProperty, BCRYPT_AES_ALGORITHM, BCRYPT_ALG_HANDLE,
        BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO, BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO_VERSION,
        BCRYPT_CHAINING_MODE, BCRYPT_CHAIN_MODE_GCM, BCRYPT_FLAGS, BCRYPT_KEY_HANDLE,
    };

    let header_len = 8 + SALT_LEN + NONCE_LEN + TAG_LEN;
    if blob.len() < header_len || &blob[..8] != BACKUP_ENC_MAGIC {
        return Err(ToolError::InvalidInput("archive chiffrée invalide".into()));
    }

    let salt = &blob[8..8 + SALT_LEN];
    let mut nonce = [0u8; NONCE_LEN];
    nonce.copy_from_slice(&blob[8 + SALT_LEN..8 + SALT_LEN + NONCE_LEN]);
    let mut tag = [0u8; TAG_LEN];
    tag.copy_from_slice(&blob[8 + SALT_LEN + NONCE_LEN..header_len]);
    let ciphertext = &blob[header_len..];

    let key = derive_pbkdf2_sha256(password, salt)?;

    let mut alg = BCRYPT_ALG_HANDLE::default();
    unsafe {
        BCryptOpenAlgorithmProvider(&mut alg, BCRYPT_AES_ALGORITHM, None, Default::default())
            .ok()
            .map_err(|e| ToolError::Message(format!("AES open: {e}")))?;
    }

    let gcm_mode_u16 = unsafe { BCRYPT_CHAIN_MODE_GCM.as_wide() };
    let mut gcm_mode_bytes = Vec::with_capacity((gcm_mode_u16.len() + 1) * 2);
    for w in gcm_mode_u16 {
        gcm_mode_bytes.extend_from_slice(&w.to_le_bytes());
    }
    gcm_mode_bytes.extend_from_slice(&0u16.to_le_bytes());

    let set_res =
        unsafe { BCryptSetProperty(alg.into(), BCRYPT_CHAINING_MODE, &gcm_mode_bytes, 0).ok() };
    if let Err(e) = set_res {
        unsafe {
            let _ = BCryptCloseAlgorithmProvider(alg, 0);
        }
        return Err(ToolError::Message(format!("AES GCM mode: {e}")));
    }

    let mut h_key = BCRYPT_KEY_HANDLE::default();
    let key_res = unsafe { BCryptGenerateSymmetricKey(alg, &mut h_key, None, &key, 0).ok() };
    if let Err(e) = key_res {
        unsafe {
            let _ = BCryptCloseAlgorithmProvider(alg, 0);
        }
        return Err(ToolError::Message(format!("AES key gen: {e}")));
    }

    let mut aad = *BACKUP_ENC_MAGIC;
    let auth_info = BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO {
        cbSize: std::mem::size_of::<BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO>() as u32,
        dwInfoVersion: BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO_VERSION,
        pbNonce: nonce.as_mut_ptr(),
        cbNonce: NONCE_LEN as u32,
        pbAuthData: aad.as_mut_ptr(),
        cbAuthData: aad.len() as u32,
        pbTag: tag.as_mut_ptr(),
        cbTag: TAG_LEN as u32,
        ..Default::default()
    };

    let mut plaintext = vec![0u8; ciphertext.len()];
    let mut written: u32 = 0;
    let dec_res = unsafe {
        BCryptDecrypt(
            h_key,
            Some(ciphertext),
            Some(&auth_info as *const _ as *const c_void),
            None,
            Some(&mut plaintext),
            &mut written,
            BCRYPT_FLAGS(0),
        )
        .ok()
    };

    unsafe {
        let _ = BCryptDestroyKey(h_key);
        let _ = BCryptCloseAlgorithmProvider(alg, 0);
    }

    if dec_res.is_err() {
        return Err(ToolError::InvalidInput("BACKUP_WRONG_PASSWORD".into()));
    }
    plaintext.truncate(written as usize);
    Ok(plaintext)
}

#[cfg(not(windows))]
pub fn encrypt_backup_bytes(_plaintext: &[u8], _password: &str) -> ToolResult<Vec<u8>> {
    Err(ToolError::Message("unsupported platform".into()))
}

#[cfg(not(windows))]
pub fn decrypt_backup_bytes(_blob: &[u8], _password: &str) -> ToolResult<Vec<u8>> {
    Err(ToolError::Message("unsupported platform".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_roundtrip_all_lengths() {
        for input in [
            b"".as_slice(),
            b"a",
            b"ab",
            b"abc",
            b"TyroLabs DPAPI & AES-256-GCM!",
        ] {
            let enc = base64_encode(input);
            if input.is_empty() {
                assert!(enc.is_empty());
            } else {
                let dec = base64_decode(&enc).expect("decode");
                assert_eq!(dec, input);
            }
        }
    }

    #[cfg(windows)]
    #[test]
    fn dpapi_json_roundtrip_and_plaintext_passthrough() {
        let orig = serde_json::json!([{"id": 1, "text": "secret clip"}]);
        let protected = protect_json_value(orig.clone(), true);
        assert!(protected.get(DPAPI_ENVELOPE_KEY).is_some());
        let restored = unprotect_json_value(protected).expect("unprotect");
        assert_eq!(restored, orig);

        // Plaintext JSON passes through transparently
        let plain_restored = unprotect_json_value(orig.clone()).expect("plain");
        assert_eq!(plain_restored, orig);
    }

    #[cfg(windows)]
    #[test]
    fn aes_gcm_backup_roundtrip_and_wrong_password_rejected() {
        let payload = b"PK\x03\x04fake-zip-archive-contents-for-tyrolabs-backup-test";
        let encrypted = encrypt_backup_bytes(payload, "StrongPass!2026").expect("encrypt");
        assert_eq!(&encrypted[..8], BACKUP_ENC_MAGIC);
        let decrypted = decrypt_backup_bytes(&encrypted, "StrongPass!2026").expect("decrypt");
        assert_eq!(decrypted, payload);

        let wrong = decrypt_backup_bytes(&encrypted, "WrongPassword");
        assert!(wrong.is_err());
    }
}

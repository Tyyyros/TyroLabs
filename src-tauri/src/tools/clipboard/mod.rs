//! Outil Clipboard : watcher du presse-papiers, historique, collections.

use std::sync::{Mutex, OnceLock};

pub mod commands;
pub mod state;
pub mod storage;
pub mod watcher;
#[cfg(windows)]
pub mod win_files;

pub use commands::*;
pub use state::{ClipboardState, SuppressNext, SuppressState};
pub use watcher::start_clipboard_watcher;

/// Verrou léger partagé entre le watcher et les commandes d'écriture presse-papiers
/// pour éviter toute collision `OpenClipboard` sur Windows.
pub(crate) fn clipboard_io_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

//! Services transverses, partagés entre tous les outils.
//! Pas de logique métier — uniquement de l'infrastructure
//! (persistance, system tray, primitives OS, etc.).

pub mod app_settings;
pub mod backup;
pub mod crypto;
pub mod hardware;
pub mod maintenance;
pub mod store;
pub mod sync;
pub mod system;
pub mod tray;

# TyroLabs — Roadmap Produit & Technique

> Plan d'évolution officiel de **TyroLabs** (boîte à outils desktop Windows modulaire — Tauri v2, Rust, React 19, TypeScript).
> Pour l'architecture actuelle et les conventions de développement, voir [AGENTS.md](./AGENTS.md).

## Vision produit

TyroLabs évolue vers une **boîte à outils power-user modulaire** centrée sur la rapidité et la confidentialité :
- Chaque outil (Presse-papiers, Notes, Capture/OCR, Mots de passe, Traduction, Emoji/Unicode, Infos Système) reste une unité autonome Rust + React.
- À terme, l'utilisateur pourra **activer ou masquer** librement les onglets dans Réglages afin de garder une barre latérale épurée selon son usage.
- **Zéro UAC, zéro télémétrie, zéro dépendance cloud obligatoire**, et chiffrement local transparent des données sensibles.

---

## Phase 0 — `v0.5.1` · Durcissement Sécurité, Persistance & Nettoyage *(livrée)*

**Objectif** : Livrer les résultats de l'audit complet réalisé sur `v0.5.0`.

- [x] Verrouillage `open_file_or_url` (liste blanche stricte `http`/`https`/`mailto`) + `reveal_in_explorer` (`/select` sans exécution) + validation liens TipTap.
- [x] Dialogues natifs *Enregistrer / Ouvrir* déplacés côté Rust pour l'export `.md` et les backups `.zip` (suppression de tout chemin disque arbitraire sur IPC).
- [x] Protection anti-Zip Bomb, anti-path traversal (`hash`), anti-SSRF sur `import_image_from_url`, `image::Limits` anti-bombe de décompression, et capacités Tauri minimales par fenêtre (`default.json`, `capture.json`, `image-editor.json`).
- [x] Copie sécurisée des mots de passe générés (`copy_sensitive_password` avec formats d'exclusion Windows `Win+V` & Cloud Sync + auto-clear géré côté Rust), wordlist passphrases étendue (>2 200 mots) et score plafonné par l'entropie réelle.
- [x] Persistance partitionnée en 3 stores (`clipboard_history.json`, `notes_store.json`, `app_settings.json`) avec écriture coalescée hors mutex, watcher 300 ms vérifiant `GetClipboardOwner()` + `GetForegroundWindow()`, et `collect_system_info()` parallélisé.
- [x] Code-splitting par route/onglet et polices `.woff2` Latin/Latin-Ext uniquement (`dist/` réduit de 2,19 Mo à 1,36 Mo ; JS cold boot −62,6 %).
- [x] Nettoyage du code mort, export `.md` préservant les liens, 18 tests Rust, 0 warning Clippy.
- [x] Commit, bump `0.5.1`, build NSIS/MSI et publication GitHub Release `v0.5.1`.

---

## Phase 1 — `v0.6.0` · Refonte Performances de l'onglet Images *(livrée dans v0.7.0)*

**Problème constaté** : L'onglet Images lag/freeze au scroll dès que l'historique contient plusieurs dizaines de captures 2K/4K, car chaque vignette décode le PNG pleine résolution (jusqu'à 33 Mo de VRAM par carte), chaque badge `source_app` applique `backdropFilter: blur(4px)`, et toutes les cartes restent montées dans le DOM.

### Architecture livrée

1. **Cache de miniatures disque (`$APPDATA/images/thumbs/<hash>.jpg`)** — **[Fait]**
   - **Génération à l'écriture** : à chaque nouvelle image (watcher, capture, import drag & drop, sauvegarde éditeur), génération directe depuis le buffer RGBA d'une miniature JPEG `max 360×240 px` (qualité 82, ~10–20 Ko au lieu de 3–10 Mo, damier neutre sous transparence).
   - **Backfill paresseux** : `spawn_thumbnail_backfill()` génère en arrière-plan à basse priorité les miniatures manquantes au démarrage et après restauration backup (fallback transparent sur `<hash>.png` tant que la miniature n'est pas prête).
   - **Scope, Drag & GC** : `$APPDATA/images/thumbs/**` ajouté à `assetProtocol.scope`, `delete_image_file` nettoie à la fois le PNG et sa miniature, `build_drag_preview_icon` réutilise la miniature pour un drag-out instantané, et les `.zip` de backup restent allégés (miniatures régénérées à la volée à l'import).
2. **Grille virtualisée (`@tanstack/react-virtual`)** — **[Fait]**
   - Virtualisation par **lignes de grille** avec calcul dynamique du nombre de colonnes via `ResizeObserver` (`overscan: 3`), bornant le DOM et `useDraggable()` aux seules cartes visibles.
3. **Optimisations GPU & React sur `ImagesTab.tsx`** — **[Fait]**
   - Suppression de `backdropFilter: "blur(4px)"` sur le badge `source_app`, stabilisation de `onSelect` via `imagesRef` pour préserver `React.memo`, et `resolveImageThumb()` O(1) via `get_thumbs_dir()`.

### Critères de validation
- Scroll fluide à 60 FPS sur un historique de 500+ captures 1440p/4K sans pique CPU/VRAM.
- Temps de premier affichage de l'onglet Images < 100 ms.
- Zéro fichier orphelin dans `images/thumbs/` après suppression ou purge.

---

## Phase 2 — `v0.7.0` · Nouvel onglet Emoji & Caractères Unicode *(livrée dans v0.7.0)*

**Objectif** : Remplacer avantageusement le sélecteur `Win+.` de Windows par un outil rapide, bilingue FR/EN, 100 % hors-ligne et intégré au flux de collage instantané de TyroLabs.

### Périmètre livré

1. **Catalogue 100 % hors-ligne (`src/data/unicode-catalog.ts`, lazy chunk dédié)** — **[Fait]**
   - **9 catégories d'emojis standards** (Smileys, Gestes, Nature, Cuisine, Voyages, Loisirs, Objets, Symboles, Drapeaux) avec **sélecteur global de teinte de peau** (skin tone modifier persistant).
   - **7 blocs Unicode du quotidien** : Flèches, Mathématiques & logique, Devises, Typographie & ponctuation, Lettres grecques, Exposants/indices/fractions, et Symboles techniques/box-drawing.
2. **Recherche bilingue FR / EN instantanée** — **[Fait]**
   - Indexation NFD sans accents par mots-clés français **et** anglais + codepoints (`U+XXXX`), branchée sur la barre de recherche unifiée de la `TitleBar`.
3. **Ergonomie & interactions (`src/components/tabs/EmojiTab.tsx`)** — **[Fait]**
   - **Clic simple** : copie silencieuse (`copyTextSilently` — ne pollue pas l'historique Texte) + particule vers le logo 3D + mise à jour des **Récents** + **collage instantané automatique** si TyroLabs a été ouvert via raccourci global.
   - **Barre Récents & Favoris** en haut de l'onglet + bandeau inspecteur au survol (nom FR/EN, `U+XXXX`, entité HTML), persistés dans `app_settings.json` (et inclus dans les backups `.zip`).
   - **Clic droit** : *Copier*, *Épingler / Retirer des favoris*, *Copier le codepoint (`U+XXXX`)*, *Copier l'entité HTML (`&rarr;` / `&#x...;`)*, *Insérer dans une note* (`NotePickerModal`).
   - **Raccourci global dédié** (`shortcut_emoji`, défaut `Alt+.`, configurable dans Réglages) qui ouvre TyroLabs directement sur l'onglet Emoji/Unicode en mode collage instantané et focus la recherche.

---

## Phase 3 — `v0.8.0` · Revamp Informations Système façon OCCT

**Objectif** : Transformer l'actuel tiroir `SysDrawer` en un **vrai onglet pleine page** inspiré d'OCCT, offrant un inventaire matériel complet et un monitoring temps réel léger **100 % sans UAC ni pilote noyau** (aucun conflit Windows Defender / anti-cheat).

### Navigation & sections (façon OCCT)

Onglet dédié `system` dans la sidebar avec sous-navigation latérale ou onglets internes :

1. **Vue d'ensemble (Summary)** : carte synthétique OS / CPU / Carte mère / RAM totale & config (ex. `32 Go DDR5 @ 6000 MT/s — 2/4 slots`) / GPU principal + VRAM / Stockage total / Réseau + bouton **Exporter le rapport** (Copier Texte, Copier Markdown, Enregistrer `.json` via dialogue Rust).
2. **Processeur (CPU)** : nom exact, socket/architecture, cœurs physiques / threads logiques, fréquences base & actuelle, tailles de **caches L1 / L2 / L3** (`GetLogicalProcessorInformationEx`), jeux d'instructions (`AVX2`, `AVX-512`, `AES-NI`, `SSE4.2`, etc.), + **charge globale & par cœur en temps réel** (barres / mini-sparkline).
3. **Carte mère & BIOS** : fabricant, modèle exact, révision, chipset, version & date BIOS/UEFI, mode UEFI / Secure Boot (`Win32_BaseBoard`, `Win32_BIOS`, `Win32_ComputerSystem`), numéros de série masqués par défaut avec bouton révéler (confidentialité captures d'écran).
4. **Mémoire (RAM)** : capacité totale, canaux/slots occupés (`N / M`), **tableau détaillé par barrette DIMM** (`Win32_PhysicalMemory` : slot `DIMM_A2`, fabricant, référence part number, capacité, génération DDR4/DDR5, vitesse configurée MT/s / profil XMP-EXPO, tension mV) + jauge RAM / Swap en direct.
5. **Carte(s) graphique(s) (GPU)** : nom exact, vendeur, **vraie VRAM dédiée via Win32 DXGI** (corrige la limite 4 Go de WMI), version & date driver, écrans connectés (résolution + Hz), + **sondes live sans admin via NVML (`nvml.dll` sur NVIDIA)** : température °C, charge GPU %, VRAM utilisée, horloges core/mémoire, vitesse ventilateur %, consommation Watts.
6. **Stockage (SSD / NVMe / HDD)** : liste des disques physiques (`MSFT_PhysicalDisk` / `Win32_DiskDrive` : modèle, bus NVMe/SATA/USB, capacité, firmware, santé, température & usure SSD via `MSFT_StorageReliabilityCounter` si exposé par le contrôleur) + partitions logiques avec barres d'occupation.
7. **Réseau, OS & Runtimes** : IP locales/publique, MAC, DNS, adaptateurs actifs & vitesse de lien (Gbps), version/build Windows, uptime, et runtimes détectés (Java via `<JDK>/release`, etc.).

### Architecture & performances
- **Split statique vs live** :
  - `get_system_hardware_report()` (appelé 1 fois à l'ouverture de l'onglet + sur clic Refresh, mis en cache en mémoire) : collecte CPU/caches/CM/BIOS/DIMMs/DXGI/disques/réseau en parallèle sans bloquer le runtime async.
  - `get_system_live_metrics()` (poll léger 1–2 s **strictement quand l'onglet Système est visible et la fenêtre focalisée**, 0 % CPU dès qu'on quitte l'onglet) : charge CPU globale + par cœur, RAM utilisée, sondes GPU NVML si disponibles.
- Suppression de l'ancien overlay `SysDrawer.tsx` une fois l'onglet migré.

---

## Phase 4 — `v0.9.0` → `v1.0.0` · Modularité, Confidentialité, Chiffrement & Auto-Updater

**Objectif** : Consolider TyroLabs en produit durable, maîtrisé en espace disque, discret en partage d'écran, chiffré au repos et capable de se mettre à jour proprement.

### 4.1 Modularité de la barre latérale
- Nouvelle section **Modules** dans `Settings.tsx` permettant d'activer/masquer chaque onglet facultatif (Notes, Mots de passe, Traduction, Emoji/Unicode, Infos Système, Capture/OCR).
- Persisté via `app_settings.disabled_tabs: Vec<String>` ; les onglets désactivés sont retirés de la sidebar et ne sont jamais montés en mémoire.

### 4.2 Mode Confidentialité (Hide / Blur) façon wallet crypto
- **Bouton dédié (`Ic.Eye` / `Ic.EyeOff`)** placé directement dans la `TitleBar` **à côté du bouton Pause** (idéal pour les partages d'écran, streams ou travail en open space).
- **Masquage / floutage instantané** :
  - **Texte & Liens** : lignes floutées (`filter: blur(6px)`) ou remplacées par des pastilles masquées (`••••••••`), tout en gardant les métadonnées discrètes (date/heure, badge type) et la copie/double-clic fonctionnels.
  - **Images** : miniatures et aperçus drag-and-drop floutés (`filter: blur(14px)` + léger voile sombre) et légendes masquées.
  - **Option « Aperçu au survol »** (peek on hover, désactivable) pour jeter un œil rapide sur un seul élément sans désactiver le mode complet.
  - **Optionnel** : raccourci clavier rapide et persistance de l'état `privacy_blur` dans `app_settings.json`.

### 4.3 Stockage disque & Purge médias
- Commande Rust `get_storage_stats()` calculant la taille exacte sur disque de `clipboard_history.json`, `notes_store.json`, `images/`, `images/thumbs/`, `notes_assets/`.
- Indicateur visuel dans Réglages + actions de maintenance sécurisées : *Purger les images non épinglées / hors collections de plus de 30 / 90 jours*, *Nettoyer les fichiers orphelins*.

### 4.4 Chiffrement au repos (Windows DPAPI) & Backups `.zip` chiffrés
- **Stockage local** : option activable dans Réglages protégeant les stores JSON sensibles (`clipboard_history.json`, `notes_store.json`) via Windows DPAPI (`CryptProtectData` / `CryptUnprotectData` avec `CRYPTPROTECT_UI_FORBIDDEN`) — **zéro mot de passe à taper**, déchiffrement transparent lié à la session Windows de l'utilisateur.
- **Backups `.zip` chiffrés** : option lors de l'export permettant de protéger l'archive par un mot de passe (AES-256-GCM + Argon2id/PBKDF2), demandé à l'import si l'archive est chiffrée (rétrocompatible avec les `.zip` non chiffrés existants).

### 4.5 Auto-Updater GitHub Releases (`tauri-plugin-updater`)
- Génération d'une paire de clés de signature Minisign pour les manifestes `latest.json` publiés sur GitHub Releases.
- Vérification silencieuse au démarrage (et manuelle dans Réglages → À propos) avec bannière discrète + bouton **« Mettre à jour »** (téléchargement vérifié par signature cryptographique + installation en 1 clic).

### 4.6 Polish visuel — Étoile 3D TyroLabs (`AnimatedLogo`)
- **Rendu mat sans reflets** : adoucir l'éclairage du modèle 3D de l'étoile (suppression des reflets spéculaires / brillants pour un aspect mat uniforme et soigné).
- **Boost de rotation à l'impact** : lorsque la particule d'animation de copie atteint l'étoile dans la `TitleBar`, accélérer temporairement la vitesse de spin 3D pendant quelques secondes puis décélérer progressivement vers la rotation lente normale.

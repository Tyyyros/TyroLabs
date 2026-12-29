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

## Phase 3 — `v0.8.0` · Revamp Informations Système façon OCCT *(livrée dans v1.0.0)*

**Objectif** : Transformer l'actuel tiroir `SysDrawer` en un **vrai onglet pleine page** inspiré d'OCCT, offrant un inventaire matériel complet et un monitoring temps réel léger **100 % sans UAC ni pilote noyau** (aucun conflit Windows Defender / anti-cheat).

### Périmètre livré (`src-tauri/src/services/hardware.rs` + `src/components/tabs/SystemTab.tsx`)

1. **Vue d'ensemble (Summary)** — **[Fait]** : grille bento interactive (CPU + sparkline, RAM + DIMM + jauge, GPU + VRAM 64 bits + sonde NVML, Carte mère/BIOS + Secure Boot, Stockage, OS/Réseau + Uptime) + bouton **Exporter** (*Texte*, *Markdown*, *Enregistrer `.json`* via dialogue natif Rust) et masquage des numéros de série par défaut.
2. **Processeur (CPU)** — **[Fait]** : modèle, socket, cœurs/threads, fréquences base/max/live, **caches L1 Data / L1 Inst / L2 / L3** (`GetLogicalProcessorInformationEx`), jeux d'instructions (`SSE4.2`, `AVX`, `AVX2`, `AVX-512`, `FMA`, `AES-NI`, `SHA`, `BMI2`, `F16C`, `POPCNT`, `RDRAND`), sparkline 30 points et barres de charge **par cœur en temps réel**.
3. **Carte mère & BIOS** — **[Fait]** : fabricant, modèle, révision, constructeur système, BIOS/UEFI, mode d'amorçage (`UEFI`/`Legacy`), statut `Secure Boot`, numéros de série masqués par défaut avec bouton révéler.
4. **Mémoire (RAM)** — **[Fait]** : jauges RAM & Swap en direct, synthèse (`DDR4/DDR5 @ MT/s — N/M slots`), fiches détaillées par barrette **DIMM** (`Win32_PhysicalMemory` : slot, capacité, génération SMBIOS, vitesse MT/s, tension mV, fabricant, référence).
5. **Carte(s) graphique(s) (GPU) & Écrans** — **[Fait]** : **vraie VRAM dédiée/partagée 64 bits via Win32 DXGI** (fusionnée avec les métadonnées pilote CIM), écrans connectés (résolution, Hz, DPI, principal), + **sondes live NVIDIA sans UAC via `nvml.dll` dynamique** (température °C, charge GPU %, VRAM utilisée/totale, horloges GPU/VRAM, ventilateur %, puissance W).
6. **Stockage (SSD / NVMe / HDD)** — **[Fait]** : disques physiques (`Get-PhysicalDisk` + `Get-StorageReliabilityCounter` best-effort : bus, média, capacité, santé, firmware, température, usure SSD, heures de marche) + partitions logiques avec barres d'occupation colorées.
7. **Réseau, OS & Runtimes** — **[Fait]** : hostname, édition Windows, noyau, uptime live, IPs locales & publique, DNS, adaptateurs actifs (`LinkSpeed`, MAC) et runtimes Java détectés.
8. **Performances & nettoyage** — **[Fait]** : inventaire statique parallélisé et mis en cache (`get_system_hardware_report`), polling live 1,5 s (`get_system_live_metrics`) actif **uniquement** quand l'onglet Système est affiché et la fenêtre focalisée (0 % CPU sinon), et suppression de l'ancien `SysDrawer.tsx`.

---

## Phase 4 — `v0.9.0` → `v1.0.0` · Modularité, Confidentialité, Chiffrement, MAJ & Polish 3D *(livrée dans v1.0.0)*

**Objectif** : Consolider TyroLabs en produit durable, maîtrisé en espace disque, discret en partage d'écran, chiffré au repos et capable de notifier les nouvelles versions.

### 4.1 Modularité de la barre latérale — **[Fait]**
- Section **Modules de la barre latérale** dans `Settings.tsx` permettant d'activer/masquer chaque onglet facultatif (`notes`, `password`, `translation`, `emoji`, `system`, `capture`, `ocr`).
- Persisté via `app_settings.disabled_tabs: Vec<String>` ; les onglets désactivés sont retirés de la sidebar (bascule auto sur `text` si actif) et jamais montés en mémoire.

### 4.2 Mode Confidentialité (Hide / Blur) façon wallet crypto — **[Fait]**
- **Bouton dédié (`Ic.Eye` / `Ic.EyeOff`)** placé dans la `TitleBar` **juste à gauche du bouton Pause** (état `privacy_blur` persisté dans `app_settings.json`).
- **Masquage / floutage instantané** : lignes Texte & Liens floutées (`blur(6px)`), miniatures Images floutées (`blur(16px)` + voile sombre) et légendes + aperçus drag-and-drop masqués sans fuite de tooltip.
- **Option « Aperçu au survol »** (`privacy_peek_on_hover`, activée par défaut, désactivable dans Réglages) pour révéler temporairement un seul élément au survol.

### 4.3 Stockage disque & Purge médias — **[Fait]**
- Commandes Rust `get_storage_stats()`, `purge_old_images(older_than_days)` (préserve les favoris & collections) et `cleanup_orphan_media()` (`images/`, `images/thumbs/`, `notes_assets/`).
- Tableau de bord disque et boutons de maintenance en 1 clic dans `Settings.tsx` (*Purger > 30 j*, *Purger > 90 j*, *Nettoyer fichiers orphelins*).

### 4.4 Chiffrement au repos (Windows DPAPI) & Backups `.zip` chiffrés — **[Fait]**
- **Stockage local DPAPI** (`services/crypto.rs`) : option activable dans Réglages chiffrant de manière transparente `clipboard.history` et `notes.entries` via `CryptProtectData` / `CryptUnprotectData` (`CRYPTPROTECT_UI_FORBIDDEN`) — zéro mot de passe, lié à la session Windows.
- **Backups chiffrés AES-256-GCM** : mot de passe optionnel (min. 6 car.) dans Réglages chiffrant l'archive complète via Windows CNG (`BCryptDeriveKeyPBKDF2` SHA-256 200 000 itérations + `AES-256-GCM`, entête `TYROENC1`, `.tyrobackup`), rétrocompatible avec les `.zip` non chiffrés existants (déchiffrement DPAPI automatique à l'export pour rester portable sur un autre PC).

### 4.5 Vérificateur de mises à jour GitHub Releases — **[Fait]**
- Commande Rust `check_for_updates()` interrogeant `api.github.com/repos/Tyyyros/TyroLabs/releases/latest` (comparaison SemVer stricte, URL validée sur `github.com/Tyyyros/tyrolabs/releases/`).
- Vérification silencieuse au démarrage (pilule discrète `vX.Y.Z ↗` dans la `TitleBar` si une version plus récente existe) + bouton manuel dans *Réglages → À propos*. *(Option future : signature Minisign `tauri-plugin-updater` pour téléchargement/installation in-app).*

### 4.6 Polish visuel — Étoile 3D TyroLabs (`AnimatedLogo`) — **[Fait]**
- **Rendu mat sans reflets** : éclairage Lambert diffus pur sans reflets spéculaires ni point brillant interne pour une finition mate uniforme.
- **Boost de rotation à l'impact** : impulsion angulaire fluide à 60 FPS (accélération et durée progressives en combo) quand la particule de copie atteint l'étoile, puis décélération exponentielle douce vers la rotation lente normale.

---

## Stabilisation `v1.0.1` → `v1.0.5` · Qualité, Capture/OCR Pro, Recherche & Confidentialité globale *(livrée)*

- [x] **Identité & Icône unifiée** (`v1.0.3` / `v1.0.4`) : étoile 8 branches épaisse haute lisibilité unifiée sur l'icône Windows, le tray, la barre des tâches (`window.set_icon`) et le logo 3D `AnimatedLogo`.
- [x] **Système simplifié & fiable** (`v1.0.4`) : vue d'ensemble unique en 6 cartes (zéro sous-onglet superflu) et télémétrie CPU/RAM native Win32 (`GetSystemTimes` + `GlobalMemoryStatusEx`) alignée sur le Gestionnaire des tâches et OCCT.
- [x] **Capture & OCR perfectionnés** (`v1.0.5`) :
  - Correction du décalage vers la droite de l'overlay (`.shadow(false)` + `SetWindowPos` physique synchrone `HWND_TOPMOST` + suivi live du viewport).
  - Option persistée **« Garder TyroLabs visible pendant la capture »** dans les menus Capture/OCR et Réglages.
  - Pipeline **OCR multi-passes adaptatif** (upscaling bicubique, auto-inversion dark mode, séparation par distance couleur perceptuelle pour texte stylisé/coloré, seuillage doux d'Otsu, préservation des sauts de ligne via `OcrResult.Lines()`).
  - **Onglet dédié « Historique OCR »** séparé de l'onglet Texte, bascule automatique après capture OCR, **flèches split 34×15 px** sur Capture et OCR, et **grand décompte 5s centré** (`CaptureCountdownOverlay`) avec anneau SVG animé.
- [x] **Barre de recherche intelligente** (`v1.0.5`) : popover interactif sans lag de focus, filtres rapides (`is:pinned`, `date:today` / `7d` / `30d`, `in:all` toutes collections, puces `app:<nom>`), résultats inter-onglets cliquables (Texte / Liens / Images / OCR / Notes), recherches récentes, syntaxe `"phrase"` & `-exclure`, et surlignage inline.
- [x] **Confidentialité étendue à 100 % des onglets** (`v1.0.5`) : floutage (avec aperçu au survol optionnel) sur Texte, Liens, Images, Historique OCR, Notes (cartes & éditeur), Mot de passe (sortie & historique), Traduction, Système (hostname & cartes), tags d'applis sources et aperçus drag-and-drop ; icônes Confidentialité et Pause agrandies et alignées (`34×34`, `18×18`).

---

## Roadmap v2 — Évolutions validées (`v1.1` → `v2.0`)

### Phase 5 — `v1.1` · Presse-papiers *Power-User* & Automatisation *(livrée)*

**Objectif** : Enrichir le cœur presse-papiers avec des actions contextuelles automatiques, des modèles réutilisables et un contrôle fin du flux de copie/collage.

- [x] **Détecteurs intelligents inline (Smart Clips)** (`src/lib/smart-clips.ts`, `TextTab.tsx`, `CtxMenu.tsx`) :
  - Couleurs (`#HEX`, `rgb(...)`, `hsl(...)`) → pastille couleur directe sur la ligne + conversion rapide `HEX` / `RGB` / `HSL` au clic droit.
  - Timestamps Unix → aperçu de la date lisible + copie date locale / ISO 8601.
  - JSON / JWT / UUID / Base64 → badge discret (dont alerte JWT expiré) + actions rapides (formater/minifier JSON, décoder Base64, inspecter payload JWT, casse UUID).
- [x] **Snippets / Modèles dynamiques** (`src/lib/snippets.ts`, `SnippetsTab.tsx`, `app_settings.rs`) :
  - Onglet dédié (lazy-loaded & désactivable dans Réglages) avec variables résolues à la volée lors de la copie/collage (`{date}`, `{date:iso}`, `{time}`, `{datetime}`, `{clipboard}`, `{uuid}` via `read_clipboard_text`).
  - Création/édition avec aperçu résolu en direct, insertion de variables 1-clic, mots-clés, épinglage, recherche unifiée, floutage confidentialité et action clic droit *« Enregistrer comme snippet »*.
- [x] **File de collage séquentiel (*Paste Stack*)** (`PasteStackBar.tsx`, `paste_stack_paste_item`, `StatusBar.tsx`) :
  - Mode *Pile* activable depuis la barre d'état ou via clic droit *« Ajouter à la file de collage »* : empile automatiquement les copies consécutives (`1 → 2 → 3…`), bascule FIFO/LIFO, et colle l'élément suivant directement dans la fenêtre active via le raccourci global `Alt+Shift+V` (configurable dans Réglages).
- [x] **Liste personnalisable d'applications exclues** (`ClipboardSettings.excluded_apps`, `win_files.rs`, `watcher.rs`, `Settings.tsx`) :
  - Interface dans Réglages pour ajouter/retirer librement tout processus ou nom d'application (avec suggestions 1-clic depuis les applications récemment détectées) ignoré par le watcher, en plus des gestionnaires de mots de passe filtrés automatiquement.

---

### Phase 6 — `v1.2` · Outils Visuels & Capture Pro *(livrée)*

**Objectif** : Étendre la suite capture/image pour couvrir les usages visuels quotidiens sans outil tiers.

- [x] **Pipette couleur plein écran (Eyedropper)** (`CaptureOverlay.tsx`, `complete_eyedropper`) : loupe `×8` pixel-par-pixel sous le curseur, copie instantanée en `HEX` / `RGB` / `HSL` / `OKLCH` (touches `1`–`4`) et mini historique des couleurs prélevées dans le menu Capture.
- [x] **Épingler à l'écran (*Pin to Screen*, façon Snipaste)** (`PinnedImageWindow.tsx`, `open_pinned_image`, `/pin`) : transforme toute image de l'historique ou de l'éditeur en fenêtre flottante sans bordure toujours au premier plan (zoom molette, transparence `Alt+molette`, déplacement libre, fermeture `Échap`).
- [x] **Générateur & lecteur de QR Code (100 % hors-ligne)** (`QrCodeModal.tsx`, `generate_qr_png`, `decode_qr_from_clip` via `qrcode` + `rqrr`) :
  - Générer un QR Code depuis n'importe quel lien/texte (clic droit) avec copie PNG ou ajout dans Images.
  - Décoder automatiquement un QR Code depuis une image ou capture (clic droit *Lire le QR Code*).
- [x] **Éditeur d'images v2** (`/editor`, `ImageEditorWindow.tsx`) :
  - Étapes & flèches numérotées (`① ② ③`) pour annotations de tutoriels / rapports de bug.
  - Caviardage 1-clic (masque noir opaque).
  - Mise en valeur pour partage (fond dégradé/uni, marge, coins arrondis, ombre portée) + bouton *Épingler à l'écran*.

---

### Phase 7 — `v1.3` · Notes v2 *(livrée)*

**Objectif** : Rendre le module Notes plus riche, plus sûr contre les suppressions accidentelles et mieux adapté aux workflows quotidiens.

- [x] **Blocs enrichis** (`RichTextEditor.tsx`, `CodeBlockCopy.tsx`) : listes à cocher interactives (`@tiptap/extension-task-list`/`task-item`), tableaux simples (`@tiptap/extension-table*`) et blocs de code avec sélecteur de langage + bouton *Copier* 1-clic intégré.
- [x] **Corbeille 30 jours & historique de versions** (`tools/notes/commands.rs`, `NotesPanel.tsx`, `NoteEditor.tsx`) : suppression douce avec rétention 30 jours (restauration, suppression définitive, vidage corbeille) et jusqu'à 15 snapshots automatiques par note avec restauration 1-clic.
- [x] **Liens internes `[[Note]]`** (`WikiLink.ts`) : autocomplétion en tapant `[[` et navigation en 1 clic entre notes liées.
- [x] **Export PDF / HTML** (`notes-conversion.ts`, `export_note_to_html_file`, `printNoteAsPdf`) : export `.html` autonome via dialogue natif Rust et impression / enregistrement PDF propre (en complément de `.md`).
- [x] **Notes flottantes (*Post-it*)** (`StickyNoteWindow.tsx`, `open_sticky_note`, `/sticky`) : détache n'importe quelle note dans une fenêtre compacte toujours au premier plan, teintable et synchronisée en direct.

---

### Phase 8 — `v1.4` · Boîte à outils Dev & Diagnostics Réseau *(livrée)*

**Objectif** : Ajouter une boîte à outils technique optionnelle (lazy-loaded et désactivable dans Réglages — 0 coût au démarrage).

- [x] **Onglet optionnel `Outils techniques`** (`DevUtilsTab.tsx`, `src/lib/dev-utils.ts`) :
  - Décodeur **JWT** (en-tête, contenu, statut valide/expiré).
  - Testeur **Regex** en direct avec liste des correspondances et groupes capturés.
  - **Comparateur de texte (Diff)** ligne par ligne.
  - Générateur **UUID v4 / ULID** et calcul d'empreintes (**SHA-256**, **SHA-512**, **SHA-1**, **MD5**, **HMAC-SHA256**).
  - Convertisseur **JSON ↔ YAML ↔ TOML ↔ CSV** et convertisseur **Horodatage Unix ↔ Date**.
- [x] **Diagnostics réseau à la demande dans l'onglet Système** (`hardware.rs`, `SystemTab.tsx`) : carte **Diagnostic réseau** avec **Ping**, **DNS** et **Test de port TCP** lancés uniquement sur action utilisateur.

---

### Phase 9 — `v1.5` → `v2.0` · Performances extrêmes, MAJ 1-clic & Écosystème *(livrée)*

**Objectif** : Supporter sans effort des historiques massifs, simplifier les mises à jour et offrir une synchronisation multi-PC souveraine.

- [x] **Virtualisation complète (`TextTab`, `LinksTab`, `OcrTab`)** via `@tanstack/react-virtual` (scroll 60 FPS garanti à 10 000–25 000+ clips) + **recherche floue** (`fuzzyContains` dans `search-query.ts`) tolérante aux fautes de frappe.
- [x] **Mises à jour 1-clic** (`download_and_install_update` dans `maintenance.rs`) : téléchargement de l'installeur Windows officiel depuis GitHub Releases (URL strictement vérifiée) et lancement direct depuis Réglages.
- [x] **Synchronisation chiffrée de bout en bout par dossier (E2EE)** (`services/sync.rs`, `Settings.tsx`) : fusion bidirectionnelle non-destructive (clips texte/liens, notes avec conservation des conflits en révision, modèles, collections) chiffrée en AES-256-GCM + PBKDF2-SHA256 via n'importe quel dossier synchronisé (OneDrive, Google Drive, Syncthing, NAS).
- [x] **Éditeur de thèmes personnalisés** (`ThemeEditorModal.tsx`, `resolveTheme`, `app_settings.custom_themes`) : création, prévisualisation en direct, édition, suppression et import/export JSON de thèmes sur mesure appliqués dans toutes les fenêtres.

---

### Phase 10 — `v2.0.0` · Écosystème de Connaissances Connectées, Système v2 & Mode Compact / Avancé *(livrée)*

**Objectif** : Connecter naturellement le presse-papiers, les captures/OCR et les notes (façon Obsidian sans jargon), affiner l'onglet Système et proposer une bascule 1-clic entre une interface quotidienne épurée et la boîte à outils complète.

- [x] **Notes connectées & traçabilité Presse-papiers/OCR** (`knowledge-graph.ts`, `NoteConnectionsPanel.tsx`, `NoteHoverPreview.tsx`, `CalloutBlock.tsx`, `CollapsibleBlock.tsx`, `note-templates.ts`) : liens bidirectionnels (`Cité dans` / `Liens` / `Mentions possibles`), traçabilité Note ↔ Clips/Captures/OCR protégée des purges, Note du jour (`Ctrl+J`), encadrés `/encadre`, sections `/repliable`, aperçu au survol `[[Note]]` et modèles réutilisables.
- [x] **Carte des liens interactive** (`GraphTab.tsx`, `graph-layout.ts`, `components/tabs/graph/`) : graphe Canvas 2D lazy-loaded (global ou local à 1–2 niveaux, regroupement par site web ou application, zoom/pan/drag, compatible mode Confidentialité).
- [x] **Accès rapide unifié (`Ctrl+P` / `Ctrl+O`)** (`QuickJumpModal.tsx` + boussole en TitleBar) : recherche floue instantanée sur Notes (`Maj+Entrée` → post-it), clips récents/épinglés, modèles et actions rapides.
- [x] **Onglet Système harmonisé** (`SystemTab.tsx`, `hardware.rs`) : bandeau *Diagnostic réseau* pleine largeur avec latence live (`ms`), 6 cartes alignées, sonde température CPU sans UAC (`°C`), FPS live, taux de rafraîchissement écrans exacts via Win32 (`Hz`) et durée d'allumage Windows clairement libellée (`Allumé · …`).
- [x] **File de collage fiabilisée sous Windows** (`services/system.rs`, `tools/clipboard/commands.rs`, `watcher.rs`) : attente de relâchement physique des touches (`GetAsyncKeyState`), envoi `SendInput` séquentiel, retries presse-papiers et suivi continu de la dernière fenêtre externe.
- [x] **Switch persistant Mode Compact / Mode Avancé** (`ui_mode` dans `app_settings.json`, `src/lib/ui-mode.ts`, `StatusBar.tsx`, `Settings.tsx`) : défaut `Compact` (10 onglets essentiels, clic droit allégé, boussole/pipette/couleurs/réglages préservés), bascule additive en 1 clic vers `Avancé` (Modèles, Carte des liens, Outils Dev, File de collage, options PKM/techniques) sans rien perdre.
- [x] **Notes modernes Liste + Split & Fenêtre Note épinglée complète** (`v2.0.1`) : remplacement des grosses cartes/tuile par une liste éditoriale groupée par période (*Épinglées / Aujourd'hui / 7 jours / Ce mois-ci / Plus ancien*), barre fine *Note rapide* + bouton `+` compact, switch 1-clic `Liste` / `Split` (côte à côte avec l'éditeur en direct), et fenêtre Note épinglée au premier plan style TyroLabs avec édition complète (`NoteEditor` complet, réduire/agrandir/fermer, teintes, export `.md`/`.html`/PDF, historique de versions) + commandes `open_sticky_note` / `open_pinned_image` passées en `async` (zéro deadlock WebView2).

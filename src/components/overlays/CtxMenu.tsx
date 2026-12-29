import { useMemo, useState, type ReactNode } from "react";
import type { AnyClip, ItemType, TextClip, ImageClip } from "../../types";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C } from "../../lib/colors";
import { detectSmartClip } from "../../lib/smart-clips";
import { Ic } from "../icons";

export interface LinkedNoteShortcut {
  id: string;
  title: string;
}

export interface CtxHandlers {
  copy: () => void;
  edit: () => void;
  pin: () => void;
  delete: () => void;
  copyPlain?: () => void;
  copySmartValue?: (value: string) => void;
  translate?: () => void;
  open?: () => void;
  viewImage?: () => void;
  pinToScreen?: () => void;
  ocrImage?: () => void;
  decodeQr?: () => void;
  generateQr?: () => void;
  addToNote: () => void;
  addToDailyNote?: () => void;
  linkToNote?: () => void;
  linkedNotes?: LinkedNoteShortcut[];
  onOpenLinkedNote?: (noteId: string) => void;
  viewConnections?: () => void;
  saveAsSnippet?: () => void;
  addToPasteStack?: () => void;
}

interface Props {
  x: number;
  y: number;
  item: AnyClip;
  itemType: ItemType;
  selectedCount?: number;
  advancedMode?: boolean;
  handlers: CtxHandlers;
}

interface RowDef {
  label: string;
  icon: ReactNode;
  action: () => void;
  danger?: boolean;
}

export function CtxMenu({
  x,
  y,
  item,
  itemType,
  selectedCount = 1,
  advancedMode = true,
  handlers,
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const smart = useMemo(() => {
    if (itemType !== "text") return null;
    const detected = detectSmartClip((item as TextClip).text);
    if (!detected) return null;
    // En mode Compact, on conserve uniquement les pastilles/conversions de couleur.
    if (!advancedMode && detected.kind !== "color") return null;
    return detected;
  }, [advancedMode, item, itemType]);
  const menuW = 248;
  const menuH = smart ? 500 : 460;
  const ax = Math.max(8, Math.min(x, window.innerWidth - menuW - 8));
  const ay = Math.max(8, Math.min(y, window.innerHeight - menuH - 8));

  const preview =
    itemType === "image"
      ? (item as ImageClip).text?.trim() || (item as ImageClip).hash
      : (() => {
          const txt = (item as TextClip).text || "";
          return txt.substring(0, 52) + (txt.length > 52 ? "\u2026" : "");
        })();

  const isPinned = (item as TextClip | ImageClip).pinned;
  const pinIcon = isPinned ? (
    <Ic.PinFill width={16} height={16} />
  ) : (
    <Ic.Pin width={16} height={16} strokeWidth={2} />
  );
  const pinLabel = isPinned ? t("ctx.unpin") : t("ctx.pin");

  const addToNoteRow: RowDef = {
    label: t("ctx.addToNote"),
    icon: <Ic.Note width={16} height={16} strokeWidth={2} />,
    action: handlers.addToNote,
  };

  const knowledgeRows: RowDef[] = [
    addToNoteRow,
    ...(handlers.addToDailyNote
      ? [
          {
            label: t("ctx.addToDailyNote"),
            icon: <Ic.Calendar width={15} height={15} strokeWidth={2} />,
            action: handlers.addToDailyNote,
          },
        ]
      : []),
    ...(handlers.linkToNote
      ? [
          {
            label: t("ctx.linkToNote"),
            icon: <Ic.Link width={15} height={15} strokeWidth={2} />,
            action: handlers.linkToNote,
          },
        ]
      : []),
    ...(handlers.linkedNotes && handlers.linkedNotes.length > 0 && handlers.onOpenLinkedNote
      ? handlers.linkedNotes.slice(0, 3).map((ln) => ({
          label: `${t("notes.links.button")} · ${ln.title || t("notes.untitled")}`,
          icon: <Ic.ExternalLink width={14} height={14} strokeWidth={2} />,
          action: () => handlers.onOpenLinkedNote?.(ln.id),
        }))
      : []),
    ...(handlers.viewConnections
      ? [
          {
            label: t("ctx.viewConnections"),
            icon: <Ic.Graph width={15} height={15} strokeWidth={2} />,
            action: handlers.viewConnections,
          },
        ]
      : []),
  ];

  const pasteStackRow: RowDef | null = handlers.addToPasteStack
    ? {
        label:
          selectedCount > 1
            ? t("ctx.addToStackMany", { n: selectedCount })
            : t("ctx.addToStack"),
        icon: <Ic.ListOrdered width={16} height={16} strokeWidth={2} />,
        action: handlers.addToPasteStack,
      }
    : null;

  const saveSnippetRow: RowDef | null = handlers.saveAsSnippet
    ? {
        label: t("ctx.saveAsSnippet"),
        icon: <Ic.Zap width={16} height={16} strokeWidth={2} />,
        action: handlers.saveAsSnippet,
      }
    : null;

  const smartRows: RowDef[] =
    smart && handlers.copySmartValue
      ? smart.actions.map((act) => ({
          label: t(act.labelKey),
          icon: smart.swatchCss ? (
            <span
              style={{
                width: 13,
                height: 13,
                borderRadius: 3,
                background: smart.swatchCss,
                border: `1px solid ${C.border}`,
                display: "inline-block",
              }}
            />
          ) : (
            <Ic.Zap width={15} height={15} strokeWidth={2} />
          ),
          action: () => handlers.copySmartValue?.(act.value),
        }))
      : [];

  let rows: (RowDef | null)[];
  if (itemType === "text") {
    const copyLabel =
      selectedCount > 1 ? t("ctx.copyMerged", { n: selectedCount }) : t("ctx.copy");
    rows = [
      { label: copyLabel, icon: <Ic.Copy width={16} height={16} strokeWidth={2} />, action: handlers.copy },
      ...(smartRows.length > 0 ? [null, ...smartRows] : []),
      null,
      { label: t("ctx.edit"), icon: <Ic.Edit width={16} height={16} strokeWidth={2} />, action: handlers.edit },
      { label: pinLabel, icon: pinIcon, action: handlers.pin },
      { label: t("ctx.copyPlain"), icon: <Ic.Clip width={16} height={16} strokeWidth={2} />, action: handlers.copyPlain ?? (() => {}) },
      ...(handlers.translate
        ? [{ label: t("ctx.translate"), icon: <Ic.Translate width={16} height={16} strokeWidth={2} />, action: handlers.translate }]
        : []),
      ...(handlers.generateQr
        ? [{ label: t("ctx.generateQr"), icon: <Ic.QrCode width={16} height={16} strokeWidth={2} />, action: handlers.generateQr }]
        : []),
      ...(pasteStackRow ? [pasteStackRow] : []),
      ...(saveSnippetRow ? [saveSnippetRow] : []),
      null,
      ...knowledgeRows,
      null,
      { label: t("ctx.delete"), icon: <Ic.Trash width={16} height={16} strokeWidth={2} />, action: handlers.delete, danger: true },
    ];
  } else if (itemType === "image") {
    const copyLabel =
      selectedCount > 1 ? t("ctx.copyImages", { n: selectedCount }) : t("ctx.copyImage");
    rows = [
      { label: copyLabel, icon: <Ic.Copy width={16} height={16} strokeWidth={2} />, action: handlers.copy },
      ...(handlers.viewImage
        ? [{ label: t("ctx.openViewer"), icon: <Ic.Eye width={16} height={16} strokeWidth={2} />, action: handlers.viewImage }]
        : []),
      ...(handlers.pinToScreen
        ? [{ label: t("ctx.pinToScreen"), icon: <Ic.Pin width={16} height={16} strokeWidth={2} />, action: handlers.pinToScreen }]
        : []),
      ...(handlers.ocrImage
        ? [{ label: t("ctx.ocrImage"), icon: <Ic.ScanText width={16} height={16} strokeWidth={2} />, action: handlers.ocrImage }]
        : []),
      ...(handlers.decodeQr
        ? [{ label: t("ctx.decodeQr"), icon: <Ic.QrCode width={16} height={16} strokeWidth={2} />, action: handlers.decodeQr }]
        : []),
      { label: t("ctx.openInPaint"), icon: <Ic.Paint width={16} height={16} strokeWidth={2} />, action: handlers.open ?? (() => {}) },
      { label: t("ctx.rename"), icon: <Ic.Edit width={16} height={16} strokeWidth={2} />, action: handlers.edit },
      { label: pinLabel, icon: pinIcon, action: handlers.pin },
      null,
      ...(pasteStackRow ? [pasteStackRow] : []),
      ...knowledgeRows,
      null,
      { label: t("ctx.delete"), icon: <Ic.Trash width={16} height={16} strokeWidth={2} />, action: handlers.delete, danger: true },
    ];
  } else {
    const copyLabel =
      selectedCount > 1 ? t("ctx.copyMerged", { n: selectedCount }) : t("ctx.copy");
    rows = [
      { label: t("ctx.open"), icon: <Ic.ArrowUp width={16} height={16} strokeWidth={2} />, action: handlers.open ?? (() => {}) },
      { label: copyLabel, icon: <Ic.Copy width={16} height={16} strokeWidth={2} />, action: handlers.copy },
      { label: t("ctx.edit"), icon: <Ic.Edit width={16} height={16} strokeWidth={2} />, action: handlers.edit },
      { label: pinLabel, icon: pinIcon, action: handlers.pin },
      null,
      ...(handlers.translate
        ? [{ label: t("ctx.translate"), icon: <Ic.Translate width={16} height={16} strokeWidth={2} />, action: handlers.translate }]
        : []),
      ...(handlers.generateQr
        ? [{ label: t("ctx.generateQr"), icon: <Ic.QrCode width={16} height={16} strokeWidth={2} />, action: handlers.generateQr }]
        : []),
      ...(pasteStackRow ? [pasteStackRow] : []),
      ...(saveSnippetRow ? [saveSnippetRow] : []),
      null,
      ...knowledgeRows,
      null,
      { label: t("ctx.delete"), icon: <Ic.Trash width={16} height={16} strokeWidth={2} />, action: handlers.delete, danger: true },
    ];
  }

  return (
    <div
      data-ctx-menu
      onClick={(e) => e.stopPropagation()}
      style={{
        position: "fixed",
        left: ax,
        top: ay,
        background: C.surface3,
        border: `1px solid ${C.border}`,
        borderRadius: 11,
        overflowY: "auto",
        maxHeight: "calc(100vh - 16px)",
        zIndex: 500,
        width: menuW,
        maxWidth: "calc(100vw - 16px)",
        boxShadow: C.shadowElevated,
        backdropFilter: "blur(14px)",
        padding: "4px",
      }}
    >
      <div style={{ padding: "7px 10px 7px", borderBottom: `1px solid ${C.borderDim}`, marginBottom: 3 }}>
        <div
          style={{
            fontSize: 10,
            color: theme.accent,
            fontWeight: 600,
            fontFamily: theme.fontMono,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            opacity: 0.9,
          }}
        >
          {preview}
        </div>
      </div>
      {rows.map((it, i) =>
        it === null ? (
          <div key={i} style={{ height: 1, background: C.borderDim, margin: "4px 6px" }} />
        ) : (
          <CtxItem key={i} {...it} />
        ),
      )}
    </div>
  );
}

function CtxItem({ label, icon, action, danger }: RowDef) {
  const [hov, setHov] = useState(false);
  const theme = useTheme();
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        action();
      }}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        width: "100%",
        padding: "7px 10px",
        display: "flex",
        alignItems: "center",
        gap: 10,
        background: hov ? (danger ? C.danger : theme.accent) : "transparent",
        border: "none",
        borderRadius: 7,
        cursor: "pointer",
        transition: "background 0.1s ease, color 0.1s ease",
        color: hov ? "#fff" : danger ? C.danger : C.t1,
        fontSize: 12.5,
        textAlign: "left",
        fontFamily: theme.fontUI,
      }}
    >
      <span style={{ display: "flex", opacity: hov ? 1 : 0.78 }}>{icon}</span>
      <span style={{ fontWeight: hov ? 600 : 400 }}>{label}</span>
    </button>
  );
}

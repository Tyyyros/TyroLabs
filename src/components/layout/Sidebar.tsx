import { useState, useEffect, useRef, useMemo, useCallback, type ComponentType, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type Modifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  arrayMove,
} from "@dnd-kit/sortable";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import type { StringKey } from "../../lib/strings";
import { C, hexToRgba } from "../../lib/colors";
import { Ic, type IcProps } from "../icons";
import type { TabId } from "../../types";

const restrictToVerticalAxis: Modifier = ({ transform }) => ({
  ...transform,
  x: 0,
});

const SB_ICON = 18;

type IcComponent = ComponentType<IcProps>;

/** Identifiants stables des items sidebar — utilisés pour le DnD et la
 *  persistance (clé `app.settings.sidebar_order`). Tout nouvel item doit
 *  être ajouté ici ; les ids inconnus au chargement sont ignorés et les
 *  canoniques manquants append à la fin (résilient aux migrations). */
type SidebarItemId =
  | "text"
  | "images"
  | "links"
  | "snippets"
  | "notes"
  | "graph"
  | "password"
  | "translation"
  | "emoji"
  | "devutils"
  | "capture"
  | "ocr"
  | "system";

const CANONICAL_ORDER: SidebarItemId[] = [
  "text",
  "images",
  "links",
  "snippets",
  "notes",
  "graph",
  "password",
  "translation",
  "emoji",
  "devutils",
  "capture",
  "ocr",
  "system",
];

const NAV_META: Record<SidebarItemId, { Icon: IcComponent; labelKey: StringKey }> = {
  text: { Icon: Ic.Text, labelKey: "nav.text" },
  images: { Icon: Ic.Image, labelKey: "nav.images" },
  links: { Icon: Ic.Link, labelKey: "nav.links" },
  snippets: { Icon: Ic.Zap, labelKey: "nav.snippets" },
  notes: { Icon: Ic.Note, labelKey: "nav.notes" },
  graph: { Icon: Ic.Graph, labelKey: "nav.graph" },
  password: { Icon: Ic.Lock, labelKey: "nav.password" },
  translation: { Icon: Ic.Translate, labelKey: "nav.translation" },
  emoji: { Icon: Ic.Smile, labelKey: "nav.emoji" },
  devutils: { Icon: Ic.Wrench, labelKey: "nav.devutils" },
  capture: { Icon: Ic.Camera, labelKey: "nav.capture" },
  ocr: { Icon: Ic.ScanText, labelKey: "nav.ocr.history" },
  system: { Icon: Ic.Cpu, labelKey: "nav.system" },
};

function reconcileOrder(persisted: string[] | null | undefined): SidebarItemId[] {
  if (!persisted) return [...CANONICAL_ORDER];
  const known = new Set(CANONICAL_ORDER as string[]);
  const cleaned = persisted.filter((id): id is SidebarItemId => known.has(id));
  const seen = new Set(cleaned);
  for (const id of CANONICAL_ORDER) {
    if (!seen.has(id)) cleaned.push(id);
  }
  return cleaned;
}

interface SbBtnProps {
  Icon: IcComponent;
  label: string;
  active?: boolean;
  onClick: () => void;
  isDragging?: boolean;
}

function SbBtn({ Icon, label, active, onClick, isDragging }: SbBtnProps) {
  const [hov, setHov] = useState(false);
  const theme = useTheme();
  return (
    <button
      onClick={onClick}
      title={label}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        width: "100%",
        height: 42,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: active
          ? C.accentDim
          : isDragging
            ? `rgba(${theme.accentRGB}, 0.18)`
            : hov
              ? C.hover
              : "transparent",
        border: "none",
        borderLeft: active ? `2px solid ${C.accent}` : "2px solid transparent",
        cursor: isDragging ? "grabbing" : "pointer",
        color: active ? theme.accent : hov ? "var(--t1)" : `rgba(${theme.accentRGB}, 0.7)`,
        transition: "all 0.12s",
        flexShrink: 0,
      }}
    >
      <Icon width={SB_ICON} height={SB_ICON} strokeWidth={theme.iconStroke} />
    </button>
  );
}

interface CaptureMenuItemProps {
  label: string;
  shortcut?: string;
  icon?: React.ReactNode;
  onClick: () => void;
}

function CaptureMenuItem({ label, shortcut, icon, onClick }: CaptureMenuItemProps) {
  const [hov, setHov] = useState(false);
  const theme = useTheme();
  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        padding: "7px 10px",
        fontSize: 12,
        cursor: "pointer",
        borderRadius: 6,
        color: hov ? theme.accent : C.t1,
        background: hov ? C.rowHov : "transparent",
        transition: "background 0.12s, color 0.12s",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
      }}
    >
      <span style={{ display: "inline-flex", alignItems: "center", gap: 7, minWidth: 0 }}>
        {icon}
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {label}
        </span>
      </span>
      {shortcut && (
        <span
          style={{
            fontFamily: theme.fontMono,
            fontSize: 10,
            color: hov ? theme.accent : C.t3,
            letterSpacing: "0.03em",
            flexShrink: 0,
          }}
        >
          {shortcut}
        </span>
      )}
    </div>
  );
}

function KeepVisibleMenuToggle({
  checked,
  onToggle,
}: {
  checked: boolean;
  onToggle: () => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  return (
    <>
      <div style={{ height: 1, background: C.borderDim, margin: "4px 6px" }} />
      <div
        onClick={onToggle}
        style={{
          padding: "7px 10px",
          fontSize: 11.5,
          cursor: "pointer",
          borderRadius: 6,
          color: checked ? theme.accent : C.t2,
          background: checked ? hexToRgba(theme.accent, 0.1) : "transparent",
          transition: "background 0.12s, color 0.12s",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          userSelect: "none",
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {t("nav.capture.keepVisible")}
        </span>
        <span
          style={{
            width: 15,
            height: 15,
            borderRadius: 4,
            border: `1.5px solid ${checked ? theme.accent : C.border}`,
            background: checked ? theme.accent : "transparent",
            color: "#fff",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          {checked && <Ic.Check width={10} height={10} strokeWidth={3} />}
        </span>
      </div>
    </>
  );
}

/**
 * Bouton split de la sidebar avec zone flèche généreuse (34×15 px) facile à cliquer
 * pour les menus Capture Image et Capture OCR.
 */
function SplitSidebarBtn({
  Icon,
  label,
  arrowTitle,
  active,
  pulsing,
  countdownValue,
  isDragging,
  onPrimaryClick,
  menuContent,
  menuOpen,
  setMenuOpen,
}: {
  Icon: IcComponent;
  label: string;
  arrowTitle: string;
  active?: boolean;
  pulsing?: boolean;
  countdownValue?: number | null;
  isDragging?: boolean;
  onPrimaryClick: () => void;
  menuContent: React.ReactNode;
  menuOpen: boolean;
  setMenuOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
}) {
  const [hov, setHov] = useState(false);
  const [arrowHov, setArrowHov] = useState(false);
  const [menuPos, setMenuPos] = useState<{ left: number; bottom: number } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const theme = useTheme();

  const openMenu = () => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    setMenuPos({
      left: rect.right + 6,
      bottom: window.innerHeight - rect.bottom,
    });
    setMenuOpen(true);
  };

  const toggleMenu = () => {
    if (menuOpen) setMenuOpen(false);
    else openMenu();
  };

  useEffect(() => {
    if (!menuOpen) return;
    const close = () => setMenuOpen(false);
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [menuOpen, setMenuOpen]);

  return (
    <div
      ref={containerRef}
      style={{
        position: "relative",
        width: "100%",
        height: 48,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        background: active
          ? C.accentDim
          : pulsing
            ? `rgba(${theme.accentRGB}, 0.3)`
            : isDragging
              ? `rgba(${theme.accentRGB}, 0.18)`
              : hov || menuOpen
                ? C.hover
                : "transparent",
        borderLeft: active ? `2px solid ${C.accent}` : "2px solid transparent",
        boxShadow: pulsing ? `0 0 0 2px ${theme.accent} inset` : "none",
        transition: "all 0.14s ease",
        flexShrink: 0,
      }}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu();
      }}
    >
      {/* Zone principale (icône) */}
      <button
        type="button"
        onClick={onPrimaryClick}
        title={label}
        style={{
          width: "100%",
          flex: 1,
          minHeight: 30,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          paddingTop: 2,
          background: "transparent",
          border: "none",
          cursor: isDragging ? "grabbing" : "pointer",
          color:
            active || pulsing
              ? theme.accent
              : hov || menuOpen
                ? "var(--t1)"
                : `rgba(${theme.accentRGB}, 0.74)`,
          transition: "color 0.12s ease",
        }}
      >
        {countdownValue != null ? (
          <span
            style={{
              fontSize: 14,
              fontWeight: 700,
              color: theme.accent,
              fontFamily: theme.fontMono,
            }}
          >
            {countdownValue}
          </span>
        ) : (
          <Icon width={SB_ICON} height={SB_ICON} strokeWidth={theme.iconStroke} />
        )}
      </button>

      {/* Flèche de menu dédiée : zone cliquable large et nette (34×15 px) */}
      <button
        type="button"
        title={arrowTitle}
        aria-label={arrowTitle}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          toggleMenu();
        }}
        onMouseEnter={() => setArrowHov(true)}
        onMouseLeave={() => setArrowHov(false)}
        style={{
          width: 34,
          height: 15,
          marginBottom: 2,
          borderRadius: 5,
          border: `1px solid ${
            menuOpen || arrowHov
              ? hexToRgba(theme.accent, 0.55)
              : hov
                ? hexToRgba(theme.accent, 0.25)
                : "transparent"
          }`,
          background:
            menuOpen || arrowHov
              ? hexToRgba(theme.accent, 0.2)
              : hov
                ? hexToRgba(theme.accent, 0.08)
                : "transparent",
          color: menuOpen || arrowHov ? theme.accent : hov ? C.t2 : C.t3,
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 0,
          transition: "all 0.12s ease",
          flexShrink: 0,
        }}
      >
        <Ic.ChevD
          width={11}
          height={11}
          strokeWidth={2.6}
          style={{
            transform: menuOpen ? "rotate(180deg)" : "none",
            transition: "transform 0.14s ease",
          }}
        />
      </button>

      {menuOpen &&
        menuPos &&
        createPortal(
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "fixed",
              left: menuPos.left,
              bottom: Math.max(12, Math.min(menuPos.bottom, window.innerHeight - 140)),
              background: C.surface3,
              color: C.t1,
              border: `1px solid ${C.border}`,
              borderRadius: 10,
              padding: 4,
              zIndex: 1000,
              width: 224,
              fontFamily: theme.fontUI,
              boxShadow: C.shadowElevated,
              backdropFilter: "blur(12px)",
              animation: "dragOverlayFadeIn 100ms cubic-bezier(.22,1,.36,1)",
            }}
          >
            {menuContent}
          </div>,
          document.body,
        )}
    </div>
  );
}

interface CaptureBtnProps {
  onCapture: () => void;
  onStartDelayedCapture: () => void;
  onEyedropper: () => void;
  onCopyPickedColor: (hex: string) => void;
  onCancelCountdown: () => void;
  countdownRemaining: number | null;
  pulse: number;
  shortcutCapture: string;
  captureKeepVisible: boolean;
  onToggleCaptureKeepVisible: () => void;
  isDragging?: boolean;
}

function readRecentPickedColors(): string[] {
  try {
    const raw = localStorage.getItem("tyrolabs_picked_colors");
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((c): c is string => typeof c === "string").slice(0, 8) : [];
  } catch {
    return [];
  }
}

function CaptureBtn({
  onCapture,
  onStartDelayedCapture,
  onEyedropper,
  onCopyPickedColor,
  onCancelCountdown,
  countdownRemaining,
  pulse,
  shortcutCapture,
  captureKeepVisible,
  onToggleCaptureKeepVisible,
  isDragging,
}: CaptureBtnProps) {
  const [showMenu, setShowMenu] = useState(false);
  const [pulsing, setPulsing] = useState(false);
  const { t } = useI18n();
  const theme = useTheme();
  const pulseTimerRef = useRef<number | null>(null);
  const recentColors = showMenu ? readRecentPickedColors() : [];

  useEffect(() => {
    if (pulse === 0) return;
    setPulsing(true);
    if (pulseTimerRef.current) window.clearTimeout(pulseTimerRef.current);
    pulseTimerRef.current = window.setTimeout(() => {
      setPulsing(false);
      pulseTimerRef.current = null;
    }, 450);
    return () => {
      if (pulseTimerRef.current) {
        window.clearTimeout(pulseTimerRef.current);
        pulseTimerRef.current = null;
      }
    };
  }, [pulse]);

  return (
    <SplitSidebarBtn
      Icon={Ic.Camera}
      label={countdownRemaining === null ? t("nav.capture") : t("nav.capture.cancel_delayed")}
      arrowTitle={t("nav.capture.options")}
      pulsing={pulsing}
      countdownValue={countdownRemaining}
      isDragging={isDragging}
      menuOpen={showMenu}
      setMenuOpen={setShowMenu}
      onPrimaryClick={() => {
        setShowMenu(false);
        if (countdownRemaining !== null) onCancelCountdown();
        else onCapture();
      }}
      menuContent={
        <>
          <CaptureMenuItem
            label={t("nav.capture.normal")}
            shortcut={shortcutCapture}
            icon={<Ic.Camera width={13} height={13} strokeWidth={2} />}
            onClick={() => {
              setShowMenu(false);
              onCapture();
            }}
          />
          <CaptureMenuItem
            label={t("nav.capture.delayed")}
            icon={<Ic.Clock width={13} height={13} strokeWidth={2} />}
            onClick={() => {
              setShowMenu(false);
              onStartDelayedCapture();
            }}
          />
          <CaptureMenuItem
            label={t("nav.capture.eyedropper")}
            icon={<Ic.Pipette width={13} height={13} strokeWidth={2} />}
            onClick={() => {
              setShowMenu(false);
              onEyedropper();
            }}
          />
          {recentColors.length > 0 && (
            <div style={{ padding: "5px 10px 3px" }}>
              <div
                style={{
                  fontSize: 9,
                  fontFamily: theme.fontMono,
                  fontWeight: 700,
                  color: C.t3,
                  marginBottom: 4,
                  letterSpacing: 0.4,
                }}
              >
                {t("nav.capture.recentColors")}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                {recentColors.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    title={hex}
                    onClick={() => {
                      setShowMenu(false);
                      onCopyPickedColor(hex);
                    }}
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: 4,
                      background: hex,
                      border: `1px solid ${C.border}`,
                      cursor: "pointer",
                      padding: 0,
                    }}
                  />
                ))}
              </div>
            </div>
          )}
          <KeepVisibleMenuToggle
            checked={captureKeepVisible}
            onToggle={onToggleCaptureKeepVisible}
          />
        </>
      }
    />
  );
}

interface OcrBtnProps {
  active: boolean;
  onOpenTab: () => void;
  onOcrCapture: () => void;
  onStartDelayedOcr: () => void;
  onCancelCountdown: () => void;
  countdownRemaining: number | null;
  shortcutOcr: string;
  captureKeepVisible: boolean;
  onToggleCaptureKeepVisible: () => void;
  isDragging?: boolean;
}

function OcrBtn({
  active,
  onOpenTab,
  onOcrCapture,
  onStartDelayedOcr,
  onCancelCountdown,
  countdownRemaining,
  shortcutOcr,
  captureKeepVisible,
  onToggleCaptureKeepVisible,
  isDragging,
}: OcrBtnProps) {
  const [showMenu, setShowMenu] = useState(false);
  const { t } = useI18n();

  return (
    <SplitSidebarBtn
      Icon={Ic.ScanText}
      label={countdownRemaining === null ? t("nav.ocr.history") : t("nav.capture.cancel_delayed")}
      arrowTitle={t("nav.ocr.options")}
      active={active}
      countdownValue={countdownRemaining}
      isDragging={isDragging}
      menuOpen={showMenu}
      setMenuOpen={setShowMenu}
      onPrimaryClick={() => {
        setShowMenu(false);
        if (countdownRemaining !== null) onCancelCountdown();
        else onOpenTab();
      }}
      menuContent={
        <>
          <CaptureMenuItem
            label={t("nav.capture.ocr")}
            shortcut={shortcutOcr}
            icon={<Ic.ScanText width={13} height={13} strokeWidth={2} />}
            onClick={() => {
              setShowMenu(false);
              onOcrCapture();
            }}
          />
          <CaptureMenuItem
            label={t("nav.ocr.delayed")}
            icon={<Ic.Clock width={13} height={13} strokeWidth={2} />}
            onClick={() => {
              setShowMenu(false);
              onStartDelayedOcr();
            }}
          />
          <KeepVisibleMenuToggle
            checked={captureKeepVisible}
            onToggle={onToggleCaptureKeepVisible}
          />
        </>
      }
    />
  );
}

interface SortableSlotProps {
  id: SidebarItemId;
  children: (drag: { isDragging: boolean }) => React.ReactNode;
}

function SortableSlot({ id, children }: SortableSlotProps) {
  const theme = useTheme();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style: CSSProperties = {
    transform: transform ? `translate3d(0, ${Math.round(transform.y)}px, 0)` : undefined,
    transition,
    position: "relative",
    zIndex: isDragging ? 0 : 1,
  };
  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners}>
      {isDragging ? (
        <div
          aria-hidden
          style={{
            height: 36,
            margin: "3px 5px",
            borderRadius: 7,
            border: `1.5px dashed ${hexToRgba(theme.accent, 0.7)}`,
            background: hexToRgba(theme.accent, 0.1),
          }}
        />
      ) : (
        children({ isDragging: false })
      )}
    </div>
  );
}

interface Props {
  activeTab: TabId;
  onTab: (id: TabId) => void;
  onCapture: () => void;
  onStartDelayedCapture: () => void;
  onEyedropper: () => void;
  onCopyPickedColor: (hex: string) => void;
  onOcrCapture: () => void;
  onStartDelayedOcr: () => void;
  onCancelCountdown: () => void;
  countdownMode: "image" | "ocr" | null;
  countdownRemaining: number | null;
  capturePulse: number;
  shortcutCapture: string;
  shortcutOcr: string;
  captureKeepVisible: boolean;
  onToggleCaptureKeepVisible: () => void;
  initialOrder?: string[] | null;
  disabledTabs?: string[];
}

export function Sidebar({
  activeTab,
  onTab,
  onCapture,
  onStartDelayedCapture,
  onEyedropper,
  onCopyPickedColor,
  onOcrCapture,
  onStartDelayedOcr,
  onCancelCountdown,
  countdownMode,
  countdownRemaining,
  capturePulse,
  shortcutCapture,
  shortcutOcr,
  captureKeepVisible,
  onToggleCaptureKeepVisible,
  initialOrder,
  disabledTabs = [],
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const [order, setOrder] = useState<SidebarItemId[]>(() => reconcileOrder(initialOrder));
  const [draggingId, setDraggingId] = useState<SidebarItemId | null>(null);
  const visibleOrder = useMemo(() => {
    if (disabledTabs.length === 0) return order;
    const hidden = new Set(disabledTabs);
    return order.filter((id) => !hidden.has(id));
  }, [order, disabledTabs]);

  useEffect(() => {
    if (initialOrder !== undefined) {
      setOrder(reconcileOrder(initialOrder));
    }
  }, [initialOrder]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const handleDragStart = (event: DragStartEvent) => {
    setDraggingId(event.active.id as SidebarItemId);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setDraggingId(null);
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setOrder((prev) => {
      const oldIndex = prev.indexOf(active.id as SidebarItemId);
      const newIndex = prev.indexOf(over.id as SidebarItemId);
      if (oldIndex === -1 || newIndex === -1) return prev;
      const next = arrayMove(prev, oldIndex, newIndex);
      invoke("set_app_settings", { settings: { sidebar_order: next } }).catch((e) => {
        console.error("[set_app_settings] sidebar_order failed:", e);
      });
      return next;
    });
  };

  const renderItem = useMemo(
    () => (id: SidebarItemId, isDragging: boolean) => {
      const meta = NAV_META[id];
      const label = t(meta.labelKey);
      switch (id) {
        case "capture":
          return (
            <CaptureBtn
              onCapture={onCapture}
              onStartDelayedCapture={onStartDelayedCapture}
              onEyedropper={onEyedropper}
              onCopyPickedColor={onCopyPickedColor}
              onCancelCountdown={onCancelCountdown}
              countdownRemaining={countdownMode === "image" ? countdownRemaining : null}
              pulse={capturePulse}
              shortcutCapture={shortcutCapture}
              captureKeepVisible={captureKeepVisible}
              onToggleCaptureKeepVisible={onToggleCaptureKeepVisible}
              isDragging={isDragging}
            />
          );
        case "ocr":
          return (
            <OcrBtn
              active={activeTab === "ocr"}
              onOpenTab={() => onTab("ocr")}
              onOcrCapture={onOcrCapture}
              onStartDelayedOcr={onStartDelayedOcr}
              onCancelCountdown={onCancelCountdown}
              countdownRemaining={countdownMode === "ocr" ? countdownRemaining : null}
              shortcutOcr={shortcutOcr}
              captureKeepVisible={captureKeepVisible}
              onToggleCaptureKeepVisible={onToggleCaptureKeepVisible}
              isDragging={isDragging}
            />
          );
        default: {
          return (
            <SbBtn
              Icon={meta.Icon}
              label={label}
              active={activeTab === id}
              onClick={() => onTab(id as TabId)}
              isDragging={isDragging}
            />
          );
        }
      }
    },
    [
      activeTab,
      onTab,
      onCapture,
      onStartDelayedCapture,
      onEyedropper,
      onCopyPickedColor,
      onOcrCapture,
      onStartDelayedOcr,
      onCancelCountdown,
      countdownMode,
      countdownRemaining,
      capturePulse,
      shortcutCapture,
      shortcutOcr,
      captureKeepVisible,
      onToggleCaptureKeepVisible,
      t,
    ],
  );

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [canScrollUp, setCanScrollUp] = useState(false);
  const [canScrollDown, setCanScrollDown] = useState(false);

  const updateScrollHints = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 2) {
      setCanScrollUp(false);
      setCanScrollDown(false);
      return;
    }
    setCanScrollUp(el.scrollTop > 2);
    setCanScrollDown(el.scrollTop < maxScroll - 2);
  }, []);

  useEffect(() => {
    updateScrollHints();
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(updateScrollHints);
    ro.observe(el);
    window.addEventListener("resize", updateScrollHints);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", updateScrollHints);
    };
  }, [updateScrollHints, visibleOrder.length]);

  const scrollSidebarBy = useCallback((deltaY: number) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ top: deltaY, behavior: "smooth" });
  }, []);

  const forwardWheel = useCallback((e: React.WheelEvent) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop += e.deltaY;
  }, []);

  return (
    <div
      style={{
        position: "relative",
        width: 44,
        background: "var(--sidebar)",
        display: "flex",
        flexDirection: "column",
        flexShrink: 0,
        borderRight: `1px solid ${C.border}`,
        overflow: "hidden",
      }}
    >
      {canScrollUp && (
        <SidebarScrollBtn
          direction="up"
          title={t("nav.scrollUp")}
          onClick={() => scrollSidebarBy(-126)}
          onWheel={forwardWheel}
        />
      )}

      <div
        ref={scrollRef}
        onScroll={updateScrollHints}
        className="tyro-sidebar-scroll"
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          paddingTop: 4,
          paddingBottom: 4,
          overflowY: "auto",
          overflowX: "hidden",
        }}
      >
        <DndContext
          sensors={sensors}
          autoScroll={false}
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis]}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={() => setDraggingId(null)}
        >
          <SortableContext items={visibleOrder} strategy={verticalListSortingStrategy}>
            {visibleOrder.map((id) => (
              <SortableSlot key={id} id={id}>
                {({ isDragging }) => renderItem(id, isDragging)}
              </SortableSlot>
            ))}
          </SortableContext>
          <DragOverlay dropAnimation={null} modifiers={[restrictToVerticalAxis]}>
            {draggingId && (() => {
              const meta = NAV_META[draggingId];
              const Icon = meta.Icon;
              return (
                <div
                  style={{
                    position: "relative",
                    width: 36,
                    height: 36,
                    margin: "3px 4px",
                    borderRadius: 8,
                    background: C.surface3,
                    border: `1.5px solid ${theme.accent}`,
                    color: theme.accent,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    boxShadow: `0 6px 18px rgba(0,0,0,0.4), 0 0 0 2px ${hexToRgba(theme.accent, 0.22)}`,
                    cursor: "grabbing",
                    pointerEvents: "none",
                  }}
                >
                  <Icon width={SB_ICON} height={SB_ICON} strokeWidth={theme.iconStroke} />
                  <span
                    style={{
                      position: "absolute",
                      left: 44,
                      whiteSpace: "nowrap",
                      padding: "3px 8px",
                      borderRadius: 6,
                      background: C.surface3,
                      border: `1px solid ${C.border}`,
                      color: C.t1,
                      fontSize: 11,
                      fontFamily: theme.fontUI,
                      fontWeight: 600,
                      boxShadow: "0 4px 12px rgba(0,0,0,0.35)",
                    }}
                  >
                    {t(meta.labelKey)}
                  </span>
                </div>
              );
            })()}
          </DragOverlay>
        </DndContext>
      </div>

      {canScrollDown && (
        <SidebarScrollBtn
          direction="down"
          title={t("nav.scrollDown")}
          onClick={() => scrollSidebarBy(126)}
          onWheel={forwardWheel}
        />
      )}
    </div>
  );
}

function SidebarScrollBtn({
  direction,
  title,
  onClick,
  onWheel,
}: {
  direction: "up" | "down";
  title: string;
  onClick: () => void;
  onWheel: (e: React.WheelEvent) => void;
}) {
  const [hov, setHov] = useState(false);
  const theme = useTheme();
  const isDown = direction === "down";

  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      onWheel={onWheel}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        ...(isDown ? { bottom: 0 } : { top: 0 }),
        height: 24,
        zIndex: 4,
        border: "none",
        borderTop: isDown ? `1px solid ${C.borderDim}` : "none",
        borderBottom: !isDown ? `1px solid ${C.borderDim}` : "none",
        background: hov
          ? hexToRgba(theme.accent, theme.light ? 0.14 : 0.2)
          : "var(--sidebar)",
        boxShadow: isDown
          ? `0 -8px 14px var(--sidebar)`
          : `0 8px 14px var(--sidebar)`,
        color: hov ? theme.accent : C.t2,
        cursor: "pointer",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        transition: "background 0.14s ease, color 0.14s ease",
      }}
    >
      <Ic.ChevD
        width={13}
        height={13}
        strokeWidth={2.4}
        style={{
          transform: isDown ? "none" : "rotate(180deg)",
          transition: "transform 0.14s ease",
        }}
      />
    </button>
  );
}

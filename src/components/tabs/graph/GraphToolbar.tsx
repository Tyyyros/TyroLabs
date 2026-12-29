import type { GraphFilterOptions } from "../../../lib/knowledge-graph";
import type { GraphLayoutMode } from "../../../lib/graph-layout";
import { useTheme } from "../../../lib/theme";
import { useI18n } from "../../../lib/i18n";
import { C, hexToRgba } from "../../../lib/colors";
import { Ic } from "../../icons";

interface Props {
  filters: GraphFilterOptions;
  onChangeFilters: (patch: Partial<GraphFilterOptions>) => void;
  layout: GraphLayoutMode;
  onChangeLayout: (layout: GraphLayoutMode) => void;
  hasSelection: boolean;
  hasSearch: boolean;
  nodeCount: number;
  edgeCount: number;
  compact?: boolean;
}

export function GraphToolbar({
  filters,
  onChangeFilters,
  layout,
  onChangeLayout,
  hasSelection,
  hasSearch,
  nodeCount,
  edgeCount,
  compact = false,
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();

  return (
    <div
      style={{
        borderBottom: `1px solid ${C.border}`,
        background: C.surface1,
        padding: compact ? "6px 8px" : "7px 12px",
        display: "flex",
        flexDirection: "column",
        gap: 6,
        flexShrink: 0,
      }}
    >
      {/* Row 1 : Mode (Carte complète / Autour) + Disposition + Compteur */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          flexWrap: "wrap",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <div
            style={{
              display: "inline-flex",
              background: C.surface2,
              border: `1px solid ${C.border}`,
              borderRadius: 7,
              padding: 2,
              gap: 2,
            }}
          >
            <SegBtn
              active={filters.mode === "all"}
              accent={theme.accent}
              label={t("graph.mode.all")}
              onClick={() => onChangeFilters({ mode: "all" })}
            />
            <SegBtn
              active={filters.mode === "local"}
              accent={theme.accent}
              label={t("graph.mode.local")}
              disabled={!hasSelection && !filters.focusNodeId}
              onClick={() => {
                onChangeFilters({ mode: "local" });
                onChangeLayout("radial");
              }}
            />
          </div>

          {filters.mode === "local" && (
            <div
              style={{
                display: "inline-flex",
                background: C.surface2,
                border: `1px solid ${C.border}`,
                borderRadius: 7,
                padding: 2,
                gap: 2,
              }}
            >
              <SegBtn
                active={filters.localDepth === 1}
                accent={theme.accent}
                label={t("graph.depth.1")}
                onClick={() => onChangeFilters({ localDepth: 1 })}
              />
              <SegBtn
                active={filters.localDepth === 2}
                accent={theme.accent}
                label={t("graph.depth.2")}
                onClick={() => onChangeFilters({ localDepth: 2 })}
              />
            </div>
          )}

          <select
            value={layout}
            onChange={(e) => onChangeLayout(e.target.value as GraphLayoutMode)}
            style={{
              height: 25,
              padding: "0 8px",
              borderRadius: 7,
              border: `1px solid ${C.border}`,
              background: C.surface2,
              color: C.t1,
              fontSize: 11,
              fontFamily: theme.fontUI,
              cursor: "pointer",
              outline: "none",
            }}
          >
            <option value="auto">{t("graph.layout.auto")}</option>
            <option value="grouped">{t("graph.layout.grouped")}</option>
            <option value="radial">{t("graph.layout.radial")}</option>
          </select>
        </div>

        <span
          style={{
            fontSize: 10,
            fontFamily: theme.fontMono,
            color: C.t3,
            whiteSpace: "nowrap",
          }}
        >
          {nodeCount} · {edgeCount}
        </span>
      </div>

      {/* Row 2 : Puces de filtres cliquables (scrollable horizontalement sans casser la fenêtre) */}
      <div
        className="tyro-sidebar-scroll"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 5,
          overflowX: "auto",
          paddingBottom: 1,
        }}
      >
        <Chip
          active={filters.showNotes}
          color={theme.accent}
          label={t("graph.filter.notes")}
          icon={<Ic.Note width={10} height={10} />}
          onClick={() => onChangeFilters({ showNotes: !filters.showNotes })}
        />
        <Chip
          active={filters.showTags}
          color="#a855f7"
          label={t("graph.filter.tags")}
          icon={<Ic.Tag width={10} height={10} />}
          onClick={() => onChangeFilters({ showTags: !filters.showTags })}
        />
        <Chip
          active={filters.showCollections}
          color="#f59e0b"
          label={t("graph.filter.collections")}
          icon={<Ic.Layers width={10} height={10} />}
          onClick={() => onChangeFilters({ showCollections: !filters.showCollections })}
        />
        <Chip
          active={filters.showLinks}
          color="#06b6d4"
          label={t("graph.filter.links")}
          icon={<Ic.Link width={10} height={10} />}
          onClick={() => onChangeFilters({ showLinks: !filters.showLinks })}
        />
        <Chip
          active={filters.showOcr}
          color="#10b981"
          label={t("graph.filter.ocr")}
          icon={<Ic.ScanText width={10} height={10} />}
          onClick={() => onChangeFilters({ showOcr: !filters.showOcr })}
        />
        <Chip
          active={filters.showImages}
          color="#ec4899"
          label={t("graph.filter.images")}
          icon={<Ic.Image width={10} height={10} />}
          onClick={() => onChangeFilters({ showImages: !filters.showImages })}
        />
        <Chip
          active={filters.showTexts}
          color="#64748b"
          label={t("graph.filter.texts")}
          icon={<Ic.Text width={10} height={10} />}
          onClick={() => onChangeFilters({ showTexts: !filters.showTexts })}
        />

        <span style={{ width: 1, height: 14, background: C.borderDim, flexShrink: 0, margin: "0 2px" }} />

        <Chip
          active={filters.hideUnlinked}
          color={theme.accent}
          label={t("graph.filter.hideUnlinked")}
          onClick={() => onChangeFilters({ hideUnlinked: !filters.hideUnlinked })}
        />
        <Chip
          active={filters.includeRecentClips}
          color={theme.accent}
          label={t("graph.filter.includeRecentClips")}
          onClick={() => onChangeFilters({ includeRecentClips: !filters.includeRecentClips })}
        />
        {hasSearch && (
          <Chip
            active={filters.isolateSearch}
            color={theme.accent}
            label={t("graph.filter.isolateSearch")}
            onClick={() => onChangeFilters({ isolateSearch: !filters.isolateSearch })}
          />
        )}
        <Chip
          active={filters.groupByDomain}
          color="#06b6d4"
          label={t("graph.filter.groupByDomain")}
          onClick={() => onChangeFilters({ groupByDomain: !filters.groupByDomain })}
        />
        <Chip
          active={filters.groupByApp}
          color="#8b5cf6"
          label={t("graph.filter.groupByApp")}
          onClick={() => onChangeFilters({ groupByApp: !filters.groupByApp })}
        />
      </div>
    </div>
  );
}

function SegBtn({
  active,
  accent,
  label,
  disabled,
  onClick,
}: {
  active: boolean;
  accent: string;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      style={{
        height: 21,
        padding: "0 8px",
        borderRadius: 5,
        border: "none",
        background: active ? hexToRgba(accent, 0.2) : "transparent",
        color: active ? accent : disabled ? C.t3 : C.t2,
        opacity: disabled ? 0.45 : 1,
        fontSize: 10.5,
        fontWeight: active ? 700 : 500,
        cursor: disabled ? "default" : "pointer",
        whiteSpace: "nowrap",
      }}
    >
      {label}
    </button>
  );
}

function Chip({
  active,
  color,
  label,
  icon,
  onClick,
}: {
  active: boolean;
  color: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        height: 22,
        padding: "0 7px",
        borderRadius: 99,
        border: `1px solid ${active ? hexToRgba(color, 0.5) : C.borderDim}`,
        background: active ? hexToRgba(color, 0.14) : "transparent",
        color: active ? color : C.t3,
        fontSize: 10.5,
        fontWeight: active ? 600 : 500,
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        whiteSpace: "nowrap",
        flexShrink: 0,
      }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

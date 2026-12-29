import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { AnyClip, Collection, ImageClip, ItemType, Note, TextClip } from "../../types";
import { isImageClip } from "../../types";
import { isLinkText } from "../../lib/clips";
import {
  buildGraphData,
  type GraphFilterOptions,
  type GraphNode,
} from "../../lib/knowledge-graph";
import type { GraphLayoutMode } from "../../lib/graph-layout";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import { Ic } from "../icons";
import { GraphToolbar } from "./graph/GraphToolbar";
import { GraphCanvas } from "./graph/GraphCanvas";
import { GraphPreviewDrawer } from "./graph/GraphPreviewDrawer";

interface Props {
  notes: Note[];
  noteCollections: Collection[];
  textClips: TextClip[];
  imageClips: ImageClip[];
  textCollections: Collection[];
  linkCollections: Collection[];
  imageCollections: Collection[];
  search: string;
  focusNodeId?: string | null;
  onFocusConsumed?: () => void;
  onOpenNote: (noteId: string) => void;
  onOpenSticky: (noteId: string) => void;
  onLinkNoteToAnother: (noteId: string) => void;
  onCopyClip: (clip: AnyClip, itemType: ItemType) => void;
  onJumpToClip: (clip: AnyClip) => void;
  onOpenImageEditor: (clipId: number) => void;
  onAddClipToNote: (clip: AnyClip, itemType: ItemType) => void;
  onCtxClip: (e: React.MouseEvent, clip: AnyClip, itemType: ItemType) => void;
  onNodeCountChange?: (count: number) => void;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
}

const DEFAULT_FILTERS: GraphFilterOptions = {
  showNotes: true,
  showTags: true,
  showCollections: false,
  showLinks: true,
  showOcr: true,
  showImages: true,
  showTexts: true,
  hideUnlinked: false,
  includeRecentClips: false,
  isolateSearch: false,
  groupByDomain: false,
  groupByApp: false,
  mode: "all",
  focusNodeId: null,
  localDepth: 1,
  search: "",
  recentClipsCap: 250,
};

function clipToItemType(clip: AnyClip): ItemType {
  if (isImageClip(clip)) return "image";
  if (isLinkText(clip.text)) return "link";
  return "text";
}

export function GraphTab({
  notes,
  noteCollections,
  textClips,
  imageClips,
  textCollections,
  linkCollections,
  imageCollections,
  search,
  focusNodeId,
  onFocusConsumed,
  onOpenNote,
  onOpenSticky,
  onLinkNoteToAnother,
  onCopyClip,
  onJumpToClip,
  onOpenImageEditor,
  onAddClipToNote,
  onCtxClip,
  onNodeCountChange,
  privacyBlur = false,
  privacyPeek = true,
}: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  const [filters, setFilters] = useState<GraphFilterOptions>(DEFAULT_FILTERS);
  const [layout, setLayout] = useState<GraphLayoutMode>("auto");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 800;
      setNarrow(w < 580);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Consomme une demande externe de focus (ex. "Voir sur la carte" depuis NoteEditor ou CtxMenu)
  useEffect(() => {
    if (!focusNodeId) return;
    setSelectedId(focusNodeId);
    setFilters((prev) => ({
      ...prev,
      mode: "local",
      focusNodeId,
      localDepth: 1,
    }));
    setLayout("radial");
    onFocusConsumed?.();
  }, [focusNodeId, onFocusConsumed]);

  // Escape ferme l'aperçu
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const effectiveFilters = useMemo<GraphFilterOptions>(
    () => ({ ...filters, search }),
    [filters, search],
  );

  const graph = useMemo(
    () =>
      buildGraphData({
        notes,
        noteCollections,
        textClips,
        imageClips,
        textCollections,
        linkCollections,
        imageCollections,
        filters: effectiveFilters,
        untitledLabel: t("notes.untitled"),
      }),
    [
      notes,
      noteCollections,
      textClips,
      imageClips,
      textCollections,
      linkCollections,
      imageCollections,
      effectiveFilters,
      t,
    ],
  );

  useEffect(() => {
    onNodeCountChange?.(graph.nodes.length);
  }, [graph.nodes.length, onNodeCountChange]);

  const nodeById = useMemo(() => {
    const m = new Map<string, GraphNode>();
    for (const n of graph.nodes) m.set(n.id, n);
    return m;
  }, [graph.nodes]);

  const selectedNode = selectedId ? nodeById.get(selectedId) ?? null : null;

  const selectedNeighbors = useMemo(() => {
    if (!selectedNode) return [];
    const ids = new Set<string>();
    for (const e of graph.edges) {
      if (e.source === selectedNode.id) ids.add(e.target);
      else if (e.target === selectedNode.id) ids.add(e.source);
    }
    const list: GraphNode[] = [];
    for (const id of ids) {
      const nb = nodeById.get(id);
      if (nb) list.push(nb);
    }
    return list;
  }, [graph.edges, nodeById, selectedNode]);

  const updateFilters = useCallback((patch: Partial<GraphFilterOptions>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleCenterHere = useCallback((nodeId: string) => {
    setSelectedId(nodeId);
    setFilters((prev) => ({ ...prev, mode: "local", focusNodeId: nodeId }));
    setLayout("radial");
  }, []);

  const handleDoubleClickNode = useCallback(
    (node: GraphNode) => {
      if (node.note) {
        onOpenNote(node.note.id);
      } else if (node.clip) {
        onCopyClip(node.clip, clipToItemType(node.clip));
      } else {
        handleCenterHere(node.id);
      }
    },
    [handleCenterHere, onCopyClip, onOpenNote],
  );

  const handleContextMenuNode = useCallback(
    (e: React.MouseEvent, node: GraphNode) => {
      setSelectedId(node.id);
      if (node.clip) {
        onCtxClip(e, node.clip, clipToItemType(node.clip));
      }
    },
    [onCtxClip],
  );

  return (
    <div
      ref={containerRef}
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        display: "flex",
        flexDirection: "column",
        position: "relative",
      }}
    >
      <GraphToolbar
        filters={effectiveFilters}
        onChangeFilters={updateFilters}
        layout={layout}
        onChangeLayout={setLayout}
        hasSelection={Boolean(selectedNode)}
        hasSearch={search.trim().length > 0}
        nodeCount={graph.nodes.length}
        edgeCount={graph.edges.length}
        compact={narrow}
      />

      {graph.cappedClipsCount > 0 && (
        <div
          style={{
            padding: "4px 12px",
            background: hexToRgba(theme.accent, 0.08),
            borderBottom: `1px solid ${C.borderDim}`,
            fontSize: 10.5,
            color: C.t2,
            flexShrink: 0,
          }}
        >
          {t("graph.cappedHint", { n: effectiveFilters.recentClipsCap ?? 250 })}
        </div>
      )}

      <div
        style={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          display: "flex",
          flexDirection: narrow ? "column" : "row",
          position: "relative",
        }}
      >
        {graph.nodes.length === 0 ? (
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 10,
              padding: 24,
              textAlign: "center",
              color: C.t3,
            }}
          >
            <Ic.Graph width={36} height={36} strokeWidth={1.4} style={{ opacity: 0.3 }} />
            <div style={{ fontSize: 13.5, fontWeight: 600, color: C.t2 }}>
              {t("graph.empty.title")}
            </div>
            <div style={{ fontSize: 11.5, maxWidth: 340, lineHeight: 1.5 }}>
              {t("graph.empty.desc")}
            </div>
          </div>
        ) : (
          <GraphCanvas
            nodes={graph.nodes}
            edges={graph.edges}
            layout={layout}
            selectedId={selectedId}
            focusNodeId={effectiveFilters.focusNodeId}
            hasSearch={search.trim().length > 0}
            privacyBlur={privacyBlur}
            privacyPeek={privacyPeek}
            onSelect={setSelectedId}
            onDoubleClickNode={handleDoubleClickNode}
            onContextMenuNode={handleContextMenuNode}
          />
        )}

        {selectedNode && (
          <GraphPreviewDrawer
            node={selectedNode}
            neighbors={selectedNeighbors}
            narrow={narrow}
            onClose={() => setSelectedId(null)}
            onSelectNode={(id) => setSelectedId(id)}
            onCenterHere={handleCenterHere}
            onOpenNote={onOpenNote}
            onOpenSticky={onOpenSticky}
            onLinkNoteToAnother={onLinkNoteToAnother}
            onCopyClip={(n) => n.clip && onCopyClip(n.clip, clipToItemType(n.clip))}
            onJumpToClip={(n) => n.clip && onJumpToClip(n.clip)}
            onOpenImageEditor={onOpenImageEditor}
            onAddClipToNote={(n) => n.clip && onAddClipToNote(n.clip, clipToItemType(n.clip))}
            privacyBlur={privacyBlur}
            privacyPeek={privacyPeek}
          />
        )}
      </div>
    </div>
  );
}

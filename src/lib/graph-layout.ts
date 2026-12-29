import type { GraphEdge, GraphNode } from "./knowledge-graph";

export type GraphLayoutMode = "auto" | "grouped" | "radial";

export interface SimNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  pinned?: boolean;
  groupKey: string;
}

export interface CameraTransform {
  x: number;
  y: number;
  scale: number;
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

export function nodeVisualRadius(node: GraphNode): number {
  if (node.kind === "collection") return Math.min(20, 12 + Math.sqrt(node.degree) * 2.2);
  if (node.kind === "note") return Math.min(18, 8.5 + Math.sqrt(node.degree) * 2.3);
  if (node.kind === "tag") return Math.min(13, 6.5 + Math.sqrt(node.degree) * 1.6);
  if (node.kind === "clip_image") return 11;
  return Math.min(12, 6.5 + Math.sqrt(node.degree) * 1.2);
}

function deriveGroupKey(node: GraphNode): string {
  if (node.kind === "collection") return `col:${node.id}`;
  if (node.note?.collection_id) return `col:notes:${node.note.collection_id}`;
  if (node.note?.tags?.[0]) return `tag:${node.note.tags[0].toLowerCase()}`;
  if (node.kind === "tag") return `tag:${node.tag?.toLowerCase() ?? ""}`;
  return `kind:${node.kind}`;
}

/** Initialise ou met à jour les positions de simulation en préservant les nœuds déjà placés. */
export function initSimNodes(
  nodes: GraphNode[],
  edges: GraphEdge[],
  prevMap: Map<string, SimNode>,
  layout: GraphLayoutMode,
  focusNodeId: string | null,
): Map<string, SimNode> {
  const next = new Map<string, SimNode>();

  if (layout === "radial") {
    const centerId =
      focusNodeId && nodes.some((n) => n.id === focusNodeId)
        ? focusNodeId
        : [...nodes].sort((a, b) => b.degree - a.degree)[0]?.id ?? null;

    const adj = new Map<string, Set<string>>();
    for (const e of edges) {
      if (!adj.has(e.source)) adj.set(e.source, new Set());
      if (!adj.has(e.target)) adj.set(e.target, new Set());
      adj.get(e.source)!.add(e.target);
      adj.get(e.target)!.add(e.source);
    }

    const ring1: GraphNode[] = [];
    const ring2: GraphNode[] = [];
    const ring1Set = centerId ? adj.get(centerId) ?? new Set<string>() : new Set<string>();

    for (const n of nodes) {
      if (n.id === centerId) continue;
      if (ring1Set.has(n.id)) ring1.push(n);
      else ring2.push(n);
    }

    if (centerId) {
      const cn = nodes.find((n) => n.id === centerId)!;
      next.set(centerId, {
        id: centerId,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        radius: nodeVisualRadius(cn) + 2,
        pinned: true,
        groupKey: deriveGroupKey(cn),
      });
    }

    const r1 = Math.max(105, ring1.length * 14);
    ring1.forEach((n, i) => {
      const a = (i / Math.max(1, ring1.length)) * Math.PI * 2 - Math.PI / 2;
      next.set(n.id, {
        id: n.id,
        x: Math.cos(a) * r1,
        y: Math.sin(a) * r1,
        vx: 0,
        vy: 0,
        radius: nodeVisualRadius(n),
        groupKey: deriveGroupKey(n),
      });
    });

    const r2 = r1 + Math.max(115, Math.min(260, ring2.length * 8));
    ring2.forEach((n, i) => {
      const a = (i / Math.max(1, ring2.length)) * Math.PI * 2 - Math.PI / 2 + 0.17;
      next.set(n.id, {
        id: n.id,
        x: Math.cos(a) * r2,
        y: Math.sin(a) * r2,
        vx: 0,
        vy: 0,
        radius: nodeVisualRadius(n),
        groupKey: deriveGroupKey(n),
      });
    });

    return next;
  }

  const spread = Math.max(140, Math.sqrt(Math.max(1, nodes.length)) * 52);
  for (const n of nodes) {
    const existing = prevMap.get(n.id);
    if (existing) {
      next.set(n.id, {
        ...existing,
        radius: nodeVisualRadius(n),
        pinned: false,
        groupKey: deriveGroupKey(n),
      });
    } else {
      const angle = hashSeed(n.id) * Math.PI * 2;
      const dist = (0.25 + hashSeed(n.id + ":r") * 0.75) * spread;
      next.set(n.id, {
        id: n.id,
        x: Math.cos(angle) * dist,
        y: Math.sin(angle) * dist,
        vx: 0,
        vy: 0,
        radius: nodeVisualRadius(n),
        groupKey: deriveGroupKey(n),
      });
    }
  }
  return next;
}

/**
 * Exécute 1 pas de simulation physique bornée.
 * Retourne le nouvel `alpha` ; quand `alpha < 0.005`, la simulation se fige (0 % CPU).
 */
export function stepForceSimulation(
  simNodes: SimNode[],
  nodeById: Map<string, SimNode>,
  edges: GraphEdge[],
  layout: GraphLayoutMode,
  alpha: number,
  draggedId: string | null,
): number {
  if (layout === "radial" || simNodes.length <= 1 || alpha < 0.004) {
    return 0;
  }

  const count = simNodes.length;
  // Répulsion bornée (grille spatiale simplifiée si > 160 nœuds pour rester 60 FPS)
  const repulsion = count > 200 ? 1150 : 1850;
  const maxDistSq = 280 * 280;

  if (count <= 180) {
    for (let i = 0; i < count; i++) {
      const a = simNodes[i];
      for (let j = i + 1; j < count; j++) {
        const b = simNodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d2 = dx * dx + dy * dy;
        if (d2 > maxDistSq) continue;
        if (d2 < 4) {
          dx = (i % 2 === 0 ? 1 : -1) * 1.5;
          dy = (j % 2 === 0 ? 1 : -1) * 1.5;
          d2 = dx * dx + dy * dy;
        }
        const f = (repulsion / d2) * alpha;
        const fx = (dx / Math.sqrt(d2)) * f;
        const fy = (dy / Math.sqrt(d2)) * f;
        a.vx -= fx;
        a.vy -= fy;
        b.vx += fx;
        b.vy += fy;
      }
    }
  } else {
    // Hachage par cellule 140px pour rester quasi-linéaire sur 300-800 nœuds
    const cellSize = 140;
    const grid = new Map<string, SimNode[]>();
    for (const n of simNodes) {
      const cx = Math.floor(n.x / cellSize);
      const cy = Math.floor(n.y / cellSize);
      const key = `${cx},${cy}`;
      const bucket = grid.get(key);
      if (bucket) bucket.push(n);
      else grid.set(key, [n]);
    }
    for (const n of simNodes) {
      const cx = Math.floor(n.x / cellSize);
      const cy = Math.floor(n.y / cellSize);
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          const bucket = grid.get(`${cx + ox},${cy + oy}`);
          if (!bucket) continue;
          for (const other of bucket) {
            if (other.id <= n.id) continue;
            let dx = other.x - n.x;
            let dy = other.y - n.y;
            let d2 = dx * dx + dy * dy;
            if (d2 > maxDistSq) continue;
            if (d2 < 4) {
              dx = 1.5;
              dy = -1.5;
              d2 = 4.5;
            }
            const dist = Math.sqrt(d2);
            const f = (repulsion / d2) * alpha;
            const fx = (dx / dist) * f;
            const fy = (dy / dist) * f;
            n.vx -= fx;
            n.vy -= fy;
            other.vx += fx;
            other.vy += fy;
          }
        }
      }
    }
  }

  // Ressorts sur les arêtes
  for (const e of edges) {
    const a = nodeById.get(e.source);
    const b = nodeById.get(e.target);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.sqrt(dx * dx + dy * dy) || 1;
    const targetLen =
      e.kind === "note_link" ? 92 : e.kind === "note_clip" ? 82 : e.kind === "note_tag" ? 76 : 108;
    const strength = e.kind === "same_domain" ? 0.025 : 0.065;
    const force = (dist - targetLen) * strength * alpha;
    const fx = (dx / dist) * force;
    const fy = (dy / dist) * force;
    a.vx += fx;
    a.vy += fy;
    b.vx -= fx;
    b.vy -= fy;
  }

  // Ancres de groupes pour le mode "Par collections et tags"
  let groupCenters: Map<string, { x: number; y: number }> | null = null;
  if (layout === "grouped") {
    const uniqueGroups = Array.from(new Set(simNodes.map((n) => n.groupKey))).sort();
    groupCenters = new Map();
    const ringR = Math.max(130, uniqueGroups.length * 24);
    uniqueGroups.forEach((g, idx) => {
      const a = (idx / Math.max(1, uniqueGroups.length)) * Math.PI * 2;
      groupCenters!.set(g, { x: Math.cos(a) * ringR, y: Math.sin(a) * ringR });
    });
  }

  // Gravité douce + intégration + amortissement
  const damping = 0.78;
  for (const n of simNodes) {
    if (n.pinned || n.id === draggedId) {
      n.vx = 0;
      n.vy = 0;
      continue;
    }
    if (groupCenters) {
      const target = groupCenters.get(n.groupKey);
      if (target) {
        n.vx += (target.x - n.x) * 0.032 * alpha;
        n.vy += (target.y - n.y) * 0.032 * alpha;
      }
    } else {
      n.vx += -n.x * 0.014 * alpha;
      n.vy += -n.y * 0.014 * alpha;
    }
    n.vx *= damping;
    n.vy *= damping;
    const maxStep = 28;
    const speed = Math.hypot(n.vx, n.vy);
    if (speed > maxStep) {
      n.vx = (n.vx / speed) * maxStep;
      n.vy = (n.vy / speed) * maxStep;
    }
    n.x += n.vx;
    n.y += n.vy;
  }

  const nextAlpha = alpha * 0.965;
  return nextAlpha < 0.005 ? 0 : nextAlpha;
}

export function computeFitTransform(
  simNodes: SimNode[],
  width: number,
  height: number,
): CameraTransform {
  if (!simNodes.length || width <= 0 || height <= 0) {
    return { x: width / 2, y: height / 2, scale: 1 };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of simNodes) {
    const pad = n.radius + 32;
    if (n.x - pad < minX) minX = n.x - pad;
    if (n.x + pad > maxX) maxX = n.x + pad;
    if (n.y - pad < minY) minY = n.y - pad;
    if (n.y + pad > maxY) maxY = n.y + pad;
  }
  const spanW = Math.max(80, maxX - minX);
  const spanH = Math.max(80, maxY - minY);
  const pad = 42;
  const scale = Math.max(
    0.22,
    Math.min(1.5, Math.min((width - pad * 2) / spanW, (height - pad * 2) / spanH)),
  );
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return {
    x: width / 2 - cx * scale,
    y: height / 2 - cy * scale,
    scale,
  };
}

export function hitTestNode(
  worldX: number,
  worldY: number,
  simNodes: SimNode[],
  scale: number,
): SimNode | null {
  const extraTol = Math.max(4, 7 / Math.max(0.3, scale));
  for (let i = simNodes.length - 1; i >= 0; i--) {
    const n = simNodes[i];
    const r = n.radius + extraTol;
    const dx = worldX - n.x;
    const dy = worldY - n.y;
    if (dx * dx + dy * dy <= r * r) {
      return n;
    }
  }
  return null;
}

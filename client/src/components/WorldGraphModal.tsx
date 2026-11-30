import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Eye,
  EyeOff,
  Flag,
  Frame,
  GitBranch,
  Hand,
  Link2,
  Lock,
  Magnet,
  MapPin,
  Maximize2,
  Minus,
  MousePointer2,
  Package,
  PanelRight,
  Plus,
  RefreshCw,
  Search,
  Skull,
  Sparkles,
  StickyNote,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import type {
  CampaignItem,
  CampaignMonster,
  CampaignSnapshot,
  Character,
  EntityRelation,
  Location,
  Npc,
  PlotThread,
  RelationType,
  Role,
  StickyNoteColor,
  WorldGraphGroup,
  WorldGraphNodePos,
  WorldGraphState,
  WorldGraphStickyNote,
} from '../types';
import type { InspectTarget } from './EntityInspectModal';
import { translate, useI18n } from '../i18n';

interface WorldGraphModalProps {
  snapshot: CampaignSnapshot;
  role: Role;
  onSaveWorldGraph?: (worldGraph: WorldGraphState, skipUndo?: boolean) => Promise<void>;
  onCreateRelation?: (data: {
    sourceName: string;
    targetName: string;
    relationType: RelationType;
    description: string;
    secretDm: boolean;
  }) => Promise<void>;
  onUpdateRelation?: (
    relationId: number,
    patch: { relationType?: RelationType; description?: string; secretDm?: boolean }
  ) => Promise<void>;
  onDeleteRelation?: (relationId: number) => Promise<void> | void;
  onInspectEntity?: (target: InspectTarget) => void;
  onClose: () => void;
}

type NodeKind = 'pc' | 'npc' | 'thread' | 'loc' | 'item' | 'monster' | 'faction';
type ToolMode = 'select' | 'pan' | 'connect';

interface BoardNode {
  id: string;
  kind: NodeKind;
  entityId: number;
  label: string;
  fullName: string;
  sublabel: string;
  x: number;
  y: number;
  width: number;
  height: number;
  imageUrl: string | null;
  hasSecret: boolean;
  badges: Array<{ text: string; tone: 'sky' | 'emerald' | 'amber' | 'rose' | 'violet' | 'slate' }>;
  details: string[];
  pc?: Character;
  npc?: Npc;
  loc?: Location;
  thread?: PlotThread;
  item?: CampaignItem;
  monster?: CampaignMonster;
}

interface BoardEdge {
  id: string;
  kind: 'relation' | 'attitude' | 'thread_link' | 'npc_location';
  fromId: string;
  toId: string;
  label: string;
  color: string;
  dashed: boolean;
  dotted?: boolean;
  secretDm: boolean;
  relation?: EntityRelation;
}

type Selection =
  | { type: 'node'; id: string }
  | { type: 'edge'; id: string }
  | { type: 'note'; id: string }
  | { type: 'group'; id: string }
  | null;

// Display labels: i18n keys `worldGraph.relation.<type>` (the type is the stored value).
const RELATION_META: Record<RelationType, { color: string }> = {
  alleato: { color: '#34d399' },
  famiglia: { color: '#38bdf8' },
  fazione: { color: '#f59e0b' },
  rivale: { color: '#fb923c' },
  nemico: { color: '#fb7185' },
  debito: { color: '#a78bfa' },
  segreto: { color: '#e879f9' },
};

const STICKY_THEMES: Record<
  StickyNoteColor,
  {
    bg: string;
    border: string;
    header: string;
    frameBg: string;
    frameBorder: string;
    swatch: string;
  }
> = {
  amber: {
    bg: 'bg-amber-950/90',
    border: 'border-amber-400/70',
    header: 'bg-amber-500/25 text-amber-200',
    frameBg: 'rgba(245, 158, 11, 0.06)',
    frameBorder: 'rgba(245, 158, 11, 0.45)',
    swatch: 'bg-amber-400',
  },
  sky: {
    bg: 'bg-sky-950/90',
    border: 'border-sky-400/70',
    header: 'bg-sky-500/25 text-sky-200',
    frameBg: 'rgba(56, 189, 248, 0.06)',
    frameBorder: 'rgba(56, 189, 248, 0.45)',
    swatch: 'bg-sky-400',
  },
  emerald: {
    bg: 'bg-emerald-950/90',
    border: 'border-emerald-400/70',
    header: 'bg-emerald-500/25 text-emerald-200',
    frameBg: 'rgba(16, 185, 129, 0.06)',
    frameBorder: 'rgba(16, 185, 129, 0.45)',
    swatch: 'bg-emerald-400',
  },
  rose: {
    bg: 'bg-rose-950/90',
    border: 'border-rose-400/70',
    header: 'bg-rose-500/25 text-rose-200',
    frameBg: 'rgba(244, 63, 94, 0.06)',
    frameBorder: 'rgba(244, 63, 94, 0.45)',
    swatch: 'bg-rose-400',
  },
  violet: {
    bg: 'bg-violet-950/90',
    border: 'border-violet-400/70',
    header: 'bg-violet-500/25 text-violet-200',
    frameBg: 'rgba(167, 139, 250, 0.06)',
    frameBorder: 'rgba(167, 139, 250, 0.45)',
    swatch: 'bg-violet-400',
  },
};

const NODE_DIMENSIONS: Record<NodeKind, { width: number; height: number }> = {
  pc: { width: 220, height: 88 },
  npc: { width: 220, height: 88 },
  thread: { width: 230, height: 84 },
  loc: { width: 210, height: 82 },
  item: { width: 205, height: 78 },
  monster: { width: 210, height: 82 },
  faction: { width: 205, height: 78 },
};

const SWIMLANE_X: Record<NodeKind, number> = {
  pc: 80,
  npc: 380,
  thread: 680,
  loc: 990,
  item: 1280,
  monster: 1560,
  faction: 1840,
};

function computeSwimlanePositions(
  items: Array<{ id: string; kind: NodeKind }>
): Record<string, WorldGraphNodePos> {
  const byKind: Record<NodeKind, Array<{ id: string; kind: NodeKind }>> = {
    pc: [],
    npc: [],
    thread: [],
    loc: [],
    item: [],
    monster: [],
    faction: [],
  };
  for (const it of items) {
    byKind[it.kind].push(it);
  }
  const result: Record<string, WorldGraphNodePos> = {};
  let runningX = 80;
  for (const kind of ['pc', 'npc', 'thread', 'loc', 'item', 'monster', 'faction'] as NodeKind[]) {
    const group = byKind[kind];
    if (group.length === 0) continue;
    const cols = Math.ceil(group.length / 6);
    const colWidth = NODE_DIMENSIONS[kind].width + 75;
    group.forEach((item, idx) => {
      const col = Math.floor(idx / 6);
      const row = idx % 6;
      result[item.id] = {
        x: Math.max(SWIMLANE_X[kind], runningX) + col * colWidth,
        y: 100 + row * 124,
      };
    });
    runningX = Math.max(SWIMLANE_X[kind], runningX) + cols * colWidth + 25;
  }
  return result;
}

function slugifyBoardName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'entita';
}

function resolveEntityNode(queryName: string, nodes: BoardNode[]): BoardNode | undefined {
  const q = queryName.trim().toLowerCase();
  if (!q) return undefined;
  return (
    nodes.find((n) => n.fullName.toLowerCase() === q) ??
    nodes.find((n) => n.label.toLowerCase() === q) ??
    nodes.find((n) => n.fullName.toLowerCase().includes(q) || q.includes(n.fullName.toLowerCase())) ??
    nodes.find((n) => n.label.toLowerCase().includes(q) || q.includes(n.label.toLowerCase()))
  );
}

function computeBezierConnector(
  from: { x: number; y: number; width: number; height: number },
  to: { x: number; y: number; width: number; height: number }
): { path: string; midX: number; midY: number } {
  const fcx = from.x + from.width / 2;
  const fcy = from.y + from.height / 2;
  const tcx = to.x + to.width / 2;
  const tcy = to.y + to.height / 2;
  const dx = tcx - fcx;
  const dy = tcy - fcy;

  let sx = fcx;
  let sy = fcy;
  let ex = tcx;
  let ey = tcy;
  let c1x = fcx;
  let c1y = fcy;
  let c2x = tcx;
  let c2y = tcy;

  if (Math.abs(dx) >= Math.abs(dy)) {
    const dir = dx >= 0 ? 1 : -1;
    sx = fcx + dir * (from.width / 2);
    sy = fcy;
    ex = tcx - dir * (to.width / 2);
    ey = tcy;
    const pull = Math.max(52, Math.min(180, Math.abs(ex - sx) * 0.45));
    c1x = sx + dir * pull;
    c1y = sy;
    c2x = ex - dir * pull;
    c2y = ey;
  } else {
    const dir = dy >= 0 ? 1 : -1;
    sx = fcx;
    sy = fcy + dir * (from.height / 2);
    ex = tcx;
    ey = tcy - dir * (to.height / 2);
    const pull = Math.max(48, Math.min(160, Math.abs(ey - sy) * 0.45));
    c1x = sx;
    c1y = sy + dir * pull;
    c2x = ex;
    c2y = ey - dir * pull;
  }

  const midX = 0.125 * sx + 0.375 * c1x + 0.375 * c2x + 0.125 * ex;
  const midY = 0.125 * sy + 0.375 * c1y + 0.375 * c2y + 0.125 * ey;
  return {
    path: `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${ex} ${ey}`,
    midX,
    midY,
  };
}

export const WorldGraphModal: React.FC<WorldGraphModalProps> = ({
  snapshot,
  role,
  onSaveWorldGraph,
  onCreateRelation,
  onUpdateRelation,
  onDeleteRelation,
  onInspectEntity,
  onClose,
}) => {
  const { t, tOr } = useI18n();
  // Content written into the board (default note/section text) follows the campaign language.
  const campaignLang = snapshot.campaign.language ?? 'it';
  const relationLabel = (rt: string) => tOr(`worldGraph.relation.${rt}`, rt);
  const savedGraph: WorldGraphState = snapshot.campaign.worldGraph ?? {
    positions: {},
    notes: [],
    groups: [],
  };

  const [graphState, setGraphState] = useState<WorldGraphState>(savedGraph);
  const graphStateRef = useRef<WorldGraphState>(savedGraph);
  graphStateRef.current = graphState;

  const [tool, setTool] = useState<ToolMode>('select');
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 40, y: 40 });
  const [zoom, setZoom] = useState(0.82);
  const [selection, setSelection] = useState<Selection>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  // Tablet portrait: start with the board full width (the inspector opens on selection or from its toggle).
  const [showInspector, setShowInspector] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  const [filters, setFilters] = useState({
    pc: true,
    npc: true,
    thread: true,
    loc: true,
    item: true,
    monster: true,
    faction: true,
    notes: true,
    npcLocation: true,
    onlyDmSecrets: false,
  });

  // Connect flow state
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [cursorWorld, setCursorWorld] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [pendingConnect, setPendingConnect] = useState<{
    fromNode: BoardNode;
    toNode: BoardNode;
  } | null>(null);
  const [pendingRelType, setPendingRelType] = useState<RelationType>('alleato');
  const [pendingRelDesc, setPendingRelDesc] = useState('');
  const [pendingRelSecret, setPendingRelSecret] = useState(false);

  // Quick add relation in inspector
  const [newRelFrom, setNewRelFrom] = useState('');
  const [newRelTo, setNewRelTo] = useState('');
  const [newRelType, setNewRelType] = useState<RelationType>('alleato');
  const [newRelDesc, setNewRelDesc] = useState('');
  const [newRelSecret, setNewRelSecret] = useState(false);

  // Selected relation edit draft
  const [editRelType, setEditRelType] = useState<RelationType>('alleato');
  const [editRelDesc, setEditRelDesc] = useState('');
  const [editRelSecret, setEditRelSecret] = useState(false);

  // Active pointer interaction
  const dragRef = useRef<
    | null
    | {
        mode: 'pan';
        startClientX: number;
        startClientY: number;
        origPanX: number;
        origPanY: number;
      }
    | {
        mode: 'node';
        id: string;
        startClientX: number;
        startClientY: number;
        origX: number;
        origY: number;
        moved: boolean;
      }
    | {
        mode: 'note';
        id: string;
        startClientX: number;
        startClientY: number;
        origX: number;
        origY: number;
        moved: boolean;
      }
    | {
        mode: 'group';
        id: string;
        startClientX: number;
        startClientY: number;
        origX: number;
        origY: number;
        moved: boolean;
      }
    | {
        mode: 'resize_group';
        id: string;
        startClientX: number;
        startClientY: number;
        origW: number;
        origH: number;
        moved: boolean;
      }
  >(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const didAutoFitRef = useRef(false);
  const [spaceHeld, setSpaceHeld] = useState(false);

  // Sync external server updates when not dragging
  useEffect(() => {
    if (!dragRef.current) {
      setGraphState(savedGraph);
    }
  }, [snapshot.campaign.worldGraph]);

  const unmatchedRelationEntities = useMemo(() => {
    const knownNames = [
      ...snapshot.characters.map((c) => c.name),
      ...snapshot.npcs.map((n) => n.name),
      ...snapshot.plotThreads.map((t) => t.title),
      ...snapshot.locations.map((l) => l.name),
      ...snapshot.campaignItems.map((i) => i.name),
      ...snapshot.campaignMonsters.map((m) => m.name),
    ].map((s) => s.trim().toLowerCase());

    const matchesKnown = (q: string) => {
      const lower = q.trim().toLowerCase();
      if (!lower) return true;
      return knownNames.some((kn) => kn === lower || kn.includes(lower) || lower.includes(kn));
    };

    const virtualMap = new Map<string, string>();
    for (const rel of snapshot.entityRelations ?? []) {
      for (const candidate of [rel.sourceName, rel.targetName]) {
        const trimmed = candidate.trim();
        if (!trimmed || matchesKnown(trimmed)) continue;
        const id = `faction-${slugifyBoardName(trimmed)}`;
        if (!virtualMap.has(id)) {
          virtualMap.set(id, trimmed);
        }
      }
    }
    return Array.from(virtualMap.entries()).map(([id, name]) => ({ id, name }));
  }, [snapshot]);

  const rawEntities = useMemo(() => {
    const items: Array<{ id: string; kind: NodeKind }> = [];
    snapshot.characters.forEach((pc) => items.push({ id: `pc-${pc.id}`, kind: 'pc' }));
    snapshot.npcs.forEach((npc) => items.push({ id: `npc-${npc.id}`, kind: 'npc' }));
    snapshot.plotThreads.forEach((th) => items.push({ id: `thread-${th.id}`, kind: 'thread' }));
    snapshot.locations.forEach((loc) => items.push({ id: `loc-${loc.id}`, kind: 'loc' }));
    snapshot.campaignItems.forEach((it) => items.push({ id: `item-${it.id}`, kind: 'item' }));
    snapshot.campaignMonsters.forEach((m) => items.push({ id: `monster-${m.id}`, kind: 'monster' }));
    unmatchedRelationEntities.forEach((f) => items.push({ id: f.id, kind: 'faction' }));
    return items;
  }, [
    snapshot.characters,
    snapshot.npcs,
    snapshot.plotThreads,
    snapshot.locations,
    snapshot.campaignItems,
    snapshot.campaignMonsters,
    unmatchedRelationEntities,
  ]);

  const autoPositions = useMemo(() => computeSwimlanePositions(rawEntities), [rawEntities]);

  const allNodes = useMemo<BoardNode[]>(() => {
    const out: BoardNode[] = [];
    const posOf = (id: string) => graphState.positions[id] ?? autoPositions[id] ?? { x: 100, y: 100 };

    snapshot.characters.forEach((pc) => {
      const id = `pc-${pc.id}`;
      const p = posOf(id);
      const dims = NODE_DIMENSIONS.pc;
      out.push({
        id,
        kind: 'pc',
        entityId: pc.id,
        label: pc.name.split(' ')[0],
        fullName: pc.name,
        sublabel: t('common.raceClassLevel', { race: pc.race, charClass: pc.charClass, level: pc.level }),
        x: p.x,
        y: p.y,
        width: dims.width,
        height: dims.height,
        imageUrl: pc.referenceImagePath || pc.fullBodyImageUrl || null,
        hasSecret: Boolean(role === 'dm' && pc.secrets),
        badges: [
          { text: t('common.hpValue', { hp: pc.hp, maxHp: pc.maxHp }), tone: 'emerald' },
          { text: t('common.acValue', { ac: pc.ac }), tone: 'sky' },
        ],
        details: [
          t('common.raceClassLevel', { race: pc.race, charClass: pc.charClass, level: pc.level }),
          ...(pc.traits ? [t('worldGraph.traits', { text: pc.traits })] : []),
          ...(pc.bonds ? [t('worldGraph.bonds', { text: pc.bonds })] : []),
          ...(pc.flaws ? [t('worldGraph.flaws', { text: pc.flaws })] : []),
          ...(pc.oaths ? [t('worldGraph.oaths', { text: pc.oaths })] : []),
          ...(role === 'dm' && pc.secrets ? [t('worldGraph.dmSecret', { text: pc.secrets })] : []),
        ],
        pc,
      });
    });

    snapshot.npcs.forEach((npc) => {
      const id = `npc-${npc.id}`;
      const p = posOf(id);
      const dims = NODE_DIMENSIONS.npc;
      out.push({
        id,
        kind: 'npc',
        entityId: npc.id,
        label: npc.name,
        fullName: npc.name,
        sublabel: npc.role || t('worldGraph.npcFallbackRole'),
        x: p.x,
        y: p.y,
        width: dims.width,
        height: dims.height,
        imageUrl: npc.referenceImagePath || npc.fullBodyImageUrl || null,
        hasSecret: Boolean(role === 'dm' && npc.secrets),
        badges: [
          {
            text: tOr(`worldGraph.npcStatus.${npc.status}`, npc.status),
            tone:
              npc.status === 'vivo'
                ? 'emerald'
                : npc.status === 'ostile' || npc.status === 'morto'
                  ? 'rose'
                  : 'amber',
          },
        ],
        details: [
          t('worldGraph.npcRoleLine', {
            role: npc.role || '—',
            status: tOr(`worldGraph.npcStatus.${npc.status}`, npc.status),
          }),
          ...(npc.personality ? [t('worldGraph.personality', { text: npc.personality })] : []),
          ...(npc.goals ? [t('worldGraph.goals', { text: npc.goals })] : []),
          ...(role === 'dm' && npc.secrets ? [t('worldGraph.dmSecret', { text: npc.secrets })] : []),
        ],
        npc,
      });
    });

    snapshot.plotThreads.forEach((th) => {
      const id = `thread-${th.id}`;
      const p = posOf(id);
      const dims = NODE_DIMENSIONS.thread;
      out.push({
        id,
        kind: 'thread',
        entityId: th.id,
        label: th.title,
        fullName: th.title,
        sublabel: t('worldGraph.threadSublabel', { status: th.status }),
        x: p.x,
        y: p.y,
        width: dims.width,
        height: dims.height,
        imageUrl: null,
        hasSecret: false,
        badges: [
          { text: t('worldGraph.urgency', { urgency: th.urgency }), tone: th.urgency >= 4 ? 'rose' : 'amber' },
          { text: th.status, tone: th.status === 'active' ? 'emerald' : 'slate' },
        ],
        details: [
          th.title,
          th.description,
          ...(th.linkedEntities.length > 0
            ? [t('worldGraph.linkedEntities', { list: th.linkedEntities.join(', ') })]
            : []),
        ],
        thread: th,
      });
    });

    snapshot.locations.forEach((loc) => {
      const id = `loc-${loc.id}`;
      const p = posOf(id);
      const dims = NODE_DIMENSIONS.loc;
      const isActive = snapshot.campaign.activeLocationId === loc.id;
      out.push({
        id,
        kind: 'loc',
        entityId: loc.id,
        label: loc.name,
        fullName: loc.name,
        sublabel: t('worldGraph.locationSublabel', { mood: loc.mood }),
        x: p.x,
        y: p.y,
        width: dims.width,
        height: dims.height,
        imageUrl: loc.imageUrl || loc.mapImageUrl || null,
        hasSecret: false,
        badges: [
          ...(isActive ? [{ text: t('worldGraph.activeBadge'), tone: 'amber' as const }] : []),
          { text: loc.mood, tone: 'sky' as const },
        ],
        details: [
          loc.name,
          loc.description || t('worldGraph.noDescription'),
          t('worldGraph.atmosphere', { mood: loc.mood, ambience: loc.ambience }),
        ],
        loc,
      });
    });

    snapshot.campaignItems.forEach((it) => {
      const id = `item-${it.id}`;
      const p = posOf(id);
      const dims = NODE_DIMENSIONS.item;
      const itemTypeLabel = tOr(`worldGraph.itemType.${it.itemType}`, it.itemType.replace('_', ' '));
      out.push({
        id,
        kind: 'item',
        entityId: it.id,
        label: it.name,
        fullName: it.name,
        sublabel: `${itemTypeLabel} • ${it.rarity}`,
        x: p.x,
        y: p.y,
        width: dims.width,
        height: dims.height,
        imageUrl: it.imageUrl || null,
        hasSecret: Boolean(role === 'dm' && (it.dmSecret || !it.revealedToPlayers)),
        badges: [
          { text: it.rarity, tone: 'violet' },
          {
            text: it.revealedToPlayers ? t('worldGraph.revealedBadge') : t('worldGraph.dmBadge'),
            tone: it.revealedToPlayers ? 'emerald' : 'slate' },
        ],
        details: [
          `${it.name} (${itemTypeLabel} • ${it.rarity})`,
          it.description || t('worldGraph.noDescription'),
          ...(role === 'dm' && it.dmSecret ? [t('worldGraph.dmSecret', { text: it.dmSecret })] : []),
        ],
        item: it,
      });
    });

    snapshot.campaignMonsters.forEach((m) => {
      const id = `monster-${m.id}`;
      const p = posOf(id);
      const dims = NODE_DIMENSIONS.monster;
      out.push({
        id,
        kind: 'monster',
        entityId: m.id,
        label: m.name,
        fullName: m.name,
        sublabel: t('worldGraph.monsterSublabel', { cr: m.cr }),
        x: p.x,
        y: p.y,
        width: dims.width,
        height: dims.height,
        imageUrl: m.imageUrl || m.fullBodyImageUrl || null,
        hasSecret: role === 'dm',
        badges: [
          { text: t('worldGraph.hpBadge', { hp: m.hp }), tone: 'rose' },
          { text: t('common.acValue', { ac: m.ac }), tone: 'sky' },
        ],
        details: [
          t('worldGraph.monsterSummary', { name: m.name, cr: m.cr, hp: m.hp, ac: m.ac }),
          ...(m.attacks ? [t('worldGraph.attacks', { text: m.attacks })] : []),
          ...(m.abilities ? [t('worldGraph.abilities', { text: m.abilities })] : []),
          ...(role === 'dm' && m.notes ? [t('worldGraph.dmNotes', { text: m.notes })] : []),
        ],
        monster: m,
      });
    });

    unmatchedRelationEntities.forEach((f, idx) => {
      const p = posOf(f.id);
      const dims = NODE_DIMENSIONS.faction;
      out.push({
        id: f.id,
        kind: 'faction',
        entityId: -(idx + 1),
        label: f.name,
        fullName: f.name,
        sublabel: t('worldGraph.factionSublabel'),
        x: p.x,
        y: p.y,
        width: dims.width,
        height: dims.height,
        imageUrl: null,
        hasSecret: false,
        badges: [{ text: t('worldGraph.factionBadge'), tone: 'slate' }],
        details: [
          f.name,
          t('worldGraph.factionDetail'),
        ],
      });
    });

    return out;
  }, [snapshot, graphState.positions, autoPositions, role, unmatchedRelationEntities, t, tOr]);

  const visibleNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allNodes.filter((n) => {
      if (!filters[n.kind]) return false;
      if (filters.onlyDmSecrets && role === 'dm' && !n.hasSecret) return false;
      if (q && !n.fullName.toLowerCase().includes(q) && !n.sublabel.toLowerCase().includes(q)) {
        return true; // keep context nodes visible, highlight search matches visually
      }
      return true;
    });
  }, [allNodes, filters, role, searchQuery]);

  const visibleNodeMap = useMemo(() => new Map(visibleNodes.map((n) => [n.id, n])), [visibleNodes]);

  const allEdges = useMemo<BoardEdge[]>(() => {
    const out: BoardEdge[] = [];
    // 1. EntityRelation records
    for (const rel of snapshot.entityRelations ?? []) {
      const from = resolveEntityNode(rel.sourceName, allNodes);
      const to = resolveEntityNode(rel.targetName, allNodes);
      if (!from || !to || from.id === to.id) continue;
      if (!visibleNodeMap.has(from.id) || !visibleNodeMap.has(to.id)) continue;
      if (filters.onlyDmSecrets && role === 'dm' && !rel.secretDm) continue;
      const meta = RELATION_META[rel.relationType] ?? { color: '#34d399' };
      out.push({
        id: `rel-${rel.id}`,
        kind: 'relation',
        fromId: from.id,
        toId: to.id,
        label: relationLabel(rel.relationType),
        color: meta.color,
        dashed: Boolean(rel.secretDm),
        secretDm: Boolean(rel.secretDm),
        relation: rel,
      });
    }

    // 2. NPC <-> PC attitude edges
    for (const npc of snapshot.npcs) {
      const npcId = `npc-${npc.id}`;
      if (!visibleNodeMap.has(npcId)) continue;
      for (const pc of snapshot.characters) {
        const pcId = `pc-${pc.id}`;
        if (!visibleNodeMap.has(pcId)) continue;
        if (filters.onlyDmSecrets && role === 'dm') continue;
        const score = npc.attitudeByPc[String(pc.id)] ?? 0;
        if (score !== 0) {
          out.push({
            id: `att-${npc.id}-${pc.id}`,
            kind: 'attitude',
            fromId: pcId,
            toId: npcId,
            label: score > 0 ? `+${score}` : `${score}`,
            color: score > 0 ? '#34d399' : '#fb7185',
            dashed: false,
            secretDm: false,
          });
        }
      }
    }

    // 3. PlotThread linked entities
    for (const th of snapshot.plotThreads) {
      const thId = `thread-${th.id}`;
      if (!visibleNodeMap.has(thId)) continue;
      if (filters.onlyDmSecrets && role === 'dm') continue;
      for (const ent of th.linkedEntities) {
        const target = resolveEntityNode(ent, allNodes);
        if (target && target.id !== thId && visibleNodeMap.has(target.id)) {
          out.push({
            id: `th-${th.id}-${target.id}`,
            kind: 'thread_link',
            fromId: thId,
            toId: target.id,
            label: '',
            color: 'rgba(245, 158, 11, 0.55)',
            dashed: true,
            secretDm: false,
          });
        }
      }
    }

    // 4. NPC -> Location
    if (filters.npcLocation) {
      for (const npc of snapshot.npcs) {
        if (!npc.locationId) continue;
        const npcId = `npc-${npc.id}`;
        const locId = `loc-${npc.locationId}`;
        if (!visibleNodeMap.has(npcId) || !visibleNodeMap.has(locId)) continue;
        if (filters.onlyDmSecrets && role === 'dm') continue;
        out.push({
          id: `npcloc-${npc.id}-${npc.locationId}`,
          kind: 'npc_location',
          fromId: npcId,
          toId: locId,
          label: '',
          color: 'rgba(129, 140, 248, 0.45)',
          dashed: true,
          dotted: true,
          secretDm: false,
        });
      }
    }

    return out;
  }, [snapshot, allNodes, visibleNodeMap, filters, role, tOr]);

  const visibleNotes = useMemo(() => {
    if (!filters.notes) return [];
    if (filters.onlyDmSecrets && role === 'dm') {
      return graphState.notes.filter((n) => n.secretDm);
    }
    return graphState.notes;
  }, [filters.notes, filters.onlyDmSecrets, graphState.notes, role]);

  const visibleGroups = useMemo(() => {
    if (filters.onlyDmSecrets && role === 'dm') {
      return graphState.groups.filter((g) => g.secretDm);
    }
    return graphState.groups;
  }, [filters.onlyDmSecrets, graphState.groups, role]);

  const fitView = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const boxes: Array<{ minX: number; minY: number; maxX: number; maxY: number }> = [];
    visibleNodes.forEach((n) =>
      boxes.push({ minX: n.x, minY: n.y, maxX: n.x + n.width, maxY: n.y + n.height })
    );
    visibleNotes.forEach((n) =>
      boxes.push({ minX: n.x, minY: n.y, maxX: n.x + 196, maxY: n.y + 124 })
    );
    visibleGroups.forEach((g) =>
      boxes.push({ minX: g.x, minY: g.y, maxX: g.x + g.width, maxY: g.y + g.height })
    );

    if (boxes.length === 0) {
      setPan({ x: 40, y: 40 });
      setZoom(0.9);
      return;
    }

    const minX = Math.min(...boxes.map((b) => b.minX));
    const minY = Math.min(...boxes.map((b) => b.minY));
    const maxX = Math.max(...boxes.map((b) => b.maxX));
    const maxY = Math.max(...boxes.map((b) => b.maxY));
    const contentW = Math.max(240, maxX - minX);
    const contentH = Math.max(200, maxY - minY);
    const pad = 96;
    const nextZoom = Math.max(
      0.38,
      Math.min(1.05, Math.min((rect.width - pad * 2) / contentW, (rect.height - pad * 2) / contentH))
    );
    const nextPanX = (rect.width - contentW * nextZoom) / 2 - minX * nextZoom;
    const nextPanY = (rect.height - contentH * nextZoom) / 2 - minY * nextZoom;
    setZoom(Math.round(nextZoom * 100) / 100);
    setPan({ x: Math.round(nextPanX), y: Math.round(nextPanY) });
  }, [visibleGroups, visibleNodes, visibleNotes]);

  useEffect(() => {
    if (!didAutoFitRef.current && visibleNodes.length > 0) {
      didAutoFitRef.current = true;
      const t = setTimeout(() => fitView(), 20);
      return () => clearTimeout(t);
    }
  }, [fitView, visibleNodes.length]);

  const persistGraph = useCallback(
    async (nextState: WorldGraphState, skipUndo = false) => {
      graphStateRef.current = nextState;
      setGraphState(nextState);
      if (role === 'dm' && onSaveWorldGraph) {
        await onSaveWorldGraph(nextState, skipUndo);
      }
    },
    [onSaveWorldGraph, role]
  );

  const screenToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    },
    [pan, zoom]
  );

  const zoomAtPoint = useCallback(
    (nextZoomRaw: number, centerScreenX?: number, centerScreenY?: number) => {
      const vp = viewportRef.current;
      if (!vp) return;
      const rect = vp.getBoundingClientRect();
      const sx = centerScreenX !== undefined ? centerScreenX - rect.left : rect.width / 2;
      const sy = centerScreenY !== undefined ? centerScreenY - rect.top : rect.height / 2;
      const nextZoom = Math.max(0.35, Math.min(1.85, Math.round(nextZoomRaw * 100) / 100));
      const worldX = (sx - pan.x) / zoom;
      const worldY = (sy - pan.y) / zoom;
      setPan({
        x: Math.round(sx - worldX * nextZoom),
        y: Math.round(sy - worldY * nextZoom),
      });
      setZoom(nextZoom);
    },
    [pan, zoom]
  );

  const zoomAtPointRef = useRef(zoomAtPoint);
  const zoomValRef = useRef(zoom);
  zoomAtPointRef.current = zoomAtPoint;
  zoomValRef.current = zoom;

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.91;
      zoomAtPointRef.current(zoomValRef.current * factor, e.clientX, e.clientY);
    };
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, []);

  const addStickyNote = useCallback(() => {
    if (role !== 'dm') return;
    const vp = viewportRef.current;
    const rect = vp?.getBoundingClientRect();
    const cx = rect ? rect.left + rect.width / 2 : 500;
    const cy = rect ? rect.top + rect.height / 2 : 360;
    const wPos = screenToWorld(cx, cy);
    const id = `note-${Date.now()}`;
    const note: WorldGraphStickyNote = {
      id,
      text: translate(campaignLang, 'worldGraph.defaultNoteText'),
      x: Math.round(wPos.x - 98),
      y: Math.round(wPos.y - 62),
      color: 'amber',
      secretDm: true,
    };
    const next: WorldGraphState = {
      ...graphStateRef.current,
      notes: [...graphStateRef.current.notes, note],
    };
    setSelection({ type: 'note', id });
    setShowInspector(true);
    setTool('select');
    void persistGraph(next);
  }, [campaignLang, persistGraph, role, screenToWorld]);

  const addGroupFrame = useCallback(() => {
    if (role !== 'dm') return;
    const vp = viewportRef.current;
    const rect = vp?.getBoundingClientRect();
    const cx = rect ? rect.left + rect.width / 2 : 500;
    const cy = rect ? rect.top + rect.height / 2 : 360;
    const wPos = screenToWorld(cx, cy);
    const id = `group-${Date.now()}`;
    const group: WorldGraphGroup = {
      id,
      title: translate(campaignLang, 'worldGraph.defaultGroupTitle'),
      x: Math.round(wPos.x - 190),
      y: Math.round(wPos.y - 140),
      width: 380,
      height: 280,
      color: 'sky',
      secretDm: false,
    };
    const next: WorldGraphState = {
      ...graphStateRef.current,
      groups: [...graphStateRef.current.groups, group],
    };
    setSelection({ type: 'group', id });
    setShowInspector(true);
    setTool('select');
    void persistGraph(next);
  }, [campaignLang, persistGraph, role, screenToWorld]);

  const handleAutoArrange = useCallback(() => {
    if (role !== 'dm') return;
    const freshPositions = computeSwimlanePositions(rawEntities);
    const next: WorldGraphState = {
      ...graphStateRef.current,
      positions: freshPositions,
    };
    void persistGraph(next);
    setTimeout(() => fitView(), 30);
  }, [fitView, persistGraph, rawEntities, role]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (e.key === 'Escape') {
        if (pendingConnect) {
          setPendingConnect(null);
        } else if (connectSourceId) {
          setConnectSourceId(null);
        } else if (selection) {
          setSelection(null);
        } else {
          onClose();
        }
        return;
      }
      if (inInput) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setSpaceHeld(true);
        return;
      }
      const k = e.key.toLowerCase();
      if (k === 'v') setTool('select');
      else if (k === 'h') setTool('pan');
      else if (k === 'c' && role === 'dm') setTool((t) => (t === 'connect' ? 'select' : 'connect'));
      else if (k === 's' && role === 'dm') addStickyNote();
      else if (k === 'f' && role === 'dm') addGroupFrame();
      else if (k === '0') fitView();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceHeld(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [addGroupFrame, addStickyNote, connectSourceId, fitView, onClose, pendingConnect, role, selection]);

  // Prepopulate default relation pickers
  useEffect(() => {
    if (!newRelFrom && allNodes.length > 0) setNewRelFrom(allNodes[0].fullName);
    if (!newRelTo && allNodes.length > 1) setNewRelTo(allNodes[1].fullName);
  }, [allNodes, newRelFrom, newRelTo]);

  // Selected entity data for inspector
  const selectedNode =
    selection?.type === 'node' ? allNodes.find((n) => n.id === selection.id) ?? null : null;
  const selectedEdge =
    selection?.type === 'edge' ? allEdges.find((e) => e.id === selection.id) ?? null : null;
  const selectedNote =
    selection?.type === 'note' ? graphState.notes.find((n) => n.id === selection.id) ?? null : null;
  const selectedGroup =
    selection?.type === 'group' ? graphState.groups.find((g) => g.id === selection.id) ?? null : null;

  useEffect(() => {
    if (selectedEdge?.relation) {
      setEditRelType(selectedEdge.relation.relationType);
      setEditRelDesc(selectedEdge.relation.description);
      setEditRelSecret(Boolean(selectedEdge.relation.secretDm));
    }
  }, [selectedEdge?.id]);

  // Highlight active node relationships
  const focusNodeId = hoveredNodeId ?? (selection?.type === 'node' ? selection.id : null);
  const connectedNodeIds = useMemo(() => {
    if (!focusNodeId) return null;
    const set = new Set<string>([focusNodeId]);
    for (const e of allEdges) {
      if (e.fromId === focusNodeId) set.add(e.toId);
      if (e.toId === focusNodeId) set.add(e.fromId);
    }
    return set;
  }, [allEdges, focusNodeId]);

  const snapCoord = (v: number) => (snapToGrid ? Math.round(v / 20) * 20 : Math.round(v));

  const startConnectFromNode = (node: BoardNode) => {
    if (role !== 'dm') return;
    if (!connectSourceId) {
      setConnectSourceId(node.id);
      setCursorWorld({ x: node.x + node.width / 2, y: node.y + node.height / 2 });
    } else if (connectSourceId === node.id) {
      setConnectSourceId(null);
    } else {
      const fromNode = allNodes.find((n) => n.id === connectSourceId);
      if (fromNode) {
        setPendingConnect({ fromNode, toNode: node });
        setPendingRelType('alleato');
        setPendingRelDesc('');
        setPendingRelSecret(false);
      }
      setConnectSourceId(null);
      setTool('select');
    }
  };

  // Pointer handlers on viewport
  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (connectSourceId) {
      setCursorWorld(screenToWorld(e.clientX, e.clientY));
    }
    const d = dragRef.current;
    if (!d) return;

    const dxPx = e.clientX - d.startClientX;
    const dyPx = e.clientY - d.startClientY;

    if (d.mode === 'pan') {
      setPan({ x: Math.round(d.origPanX + dxPx), y: Math.round(d.origPanY + dyPx) });
      return;
    }

    const dxWorld = dxPx / zoom;
    const dyWorld = dyPx / zoom;
    if (Math.abs(dxPx) > 3 || Math.abs(dyPx) > 3) {
      d.moved = true;
    }

    if (d.mode === 'node') {
      const nx = snapCoord(d.origX + dxWorld);
      const ny = snapCoord(d.origY + dyWorld);
      setGraphState((prev) => ({
        ...prev,
        positions: { ...prev.positions, [d.id]: { x: nx, y: ny } },
      }));
    } else if (d.mode === 'note') {
      const nx = snapCoord(d.origX + dxWorld);
      const ny = snapCoord(d.origY + dyWorld);
      setGraphState((prev) => ({
        ...prev,
        notes: prev.notes.map((n) => (n.id === d.id ? { ...n, x: nx, y: ny } : n)),
      }));
    } else if (d.mode === 'group') {
      const nx = snapCoord(d.origX + dxWorld);
      const ny = snapCoord(d.origY + dyWorld);
      setGraphState((prev) => ({
        ...prev,
        groups: prev.groups.map((g) => (g.id === d.id ? { ...g, x: nx, y: ny } : g)),
      }));
    } else if (d.mode === 'resize_group') {
      const nw = Math.max(180, snapCoord(d.origW + dxWorld));
      const nh = Math.max(120, snapCoord(d.origH + dyWorld));
      setGraphState((prev) => ({
        ...prev,
        groups: prev.groups.map((g) => (g.id === d.id ? { ...g, width: nw, height: nh } : g)),
      }));
    }
  };

  const handleViewportPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    if (d.mode !== 'pan' && d.moved && role === 'dm') {
      void persistGraph(graphStateRef.current);
    }
  };

  const connectSourceNode = connectSourceId
    ? allNodes.find((n) => n.id === connectSourceId) ?? null
    : null;

  const searchLower = searchQuery.trim().toLowerCase();

  // Mini-map bounds
  const miniMapBounds = useMemo(() => {
    const boxes = [
      ...visibleNodes.map((n) => ({ x: n.x, y: n.y, w: n.width, h: n.height, c: n.kind })),
      ...visibleNotes.map((n) => ({ x: n.x, y: n.y, w: 196, h: 124, c: 'note' as const })),
      ...visibleGroups.map((g) => ({ x: g.x, y: g.y, w: g.width, h: g.height, c: 'group' as const })),
    ];
    if (boxes.length === 0) {
      return { minX: 0, minY: 0, width: 1600, height: 1000, boxes };
    }
    const minX = Math.min(...boxes.map((b) => b.x)) - 80;
    const minY = Math.min(...boxes.map((b) => b.y)) - 80;
    const maxX = Math.max(...boxes.map((b) => b.x + b.w)) + 80;
    const maxY = Math.max(...boxes.map((b) => b.y + b.h)) + 80;
    return {
      minX,
      minY,
      width: Math.max(800, maxX - minX),
      height: Math.max(500, maxY - minY),
      boxes,
    };
  }, [visibleGroups, visibleNodes, visibleNotes]);

  const counts = useMemo(
    () => ({
      pc: snapshot.characters.length,
      npc: snapshot.npcs.length,
      thread: snapshot.plotThreads.length,
      loc: snapshot.locations.length,
      item: snapshot.campaignItems.length,
      monster: snapshot.campaignMonsters.length,
      faction: unmatchedRelationEntities.length,
      notes: graphState.notes.length,
    }),
    [snapshot, graphState.notes.length, unmatchedRelationEntities.length]
  );

  return (
    <div className="sheet-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-2 sm:p-4">
      <div className="sheet-panel sheet-fixed-h w-[96vw] max-w-[1600px] h-[90dvh] flex flex-col rounded-2xl border border-slate-700/90 bg-[#080c15] shadow-2xl overflow-hidden animate-fade-slide">
        {/* Top Miro/FigJam Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/95 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="h-7 w-7 rounded-lg bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-300 shrink-0">
              <GitBranch className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-sm font-bold text-slate-100 truncate">
                {t('worldGraph.title', { title: snapshot.campaign.title })}
              </h2>
            </div>
          </div>

          {/* Search & Layer Filters */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchLower) {
                    const hit = allNodes.find((n) => n.fullName.toLowerCase().includes(searchLower));
                    if (hit && viewportRef.current) {
                      const rect = viewportRef.current.getBoundingClientRect();
                      setSelection({ type: 'node', id: hit.id });
                      setPan({
                        x: Math.round(rect.width / 2 - (hit.x + hit.width / 2) * zoom),
                        y: Math.round(rect.height / 2 - (hit.y + hit.height / 2) * zoom),
                      });
                    }
                  }
                }}
                placeholder={t('worldGraph.searchPlaceholder')}
                className="w-36 sm:w-44 rounded-lg border border-slate-800 bg-slate-900 pl-8 pr-2 py-1 text-[11px] text-slate-100 focus:border-amber-500/50 focus:outline-none"
              />
            </div>

            {(
              [
                { key: 'pc', label: t('worldGraph.filterPc'), count: counts.pc, activeCls: 'border-sky-500/50 bg-sky-500/15 text-sky-200' },
                { key: 'npc', label: t('worldGraph.filterNpc'), count: counts.npc, activeCls: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200' },
                // Le trame sono solo del DM: giocatori e TV non hanno il filtro né il contatore.
                ...(role === 'dm'
                  ? [{ key: 'thread' as const, label: t('worldGraph.filterThreads'), count: counts.thread, activeCls: 'border-amber-500/50 bg-amber-500/15 text-amber-200' }]
                  : []),
                { key: 'loc', label: t('worldGraph.filterLocations'), count: counts.loc, activeCls: 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200' },
                { key: 'item', label: t('worldGraph.filterItems'), count: counts.item, activeCls: 'border-violet-500/50 bg-violet-500/15 text-violet-200' },
                ...(counts.monster > 0
                  ? [{ key: 'monster' as const, label: t('worldGraph.filterMonsters'), count: counts.monster, activeCls: 'border-rose-500/50 bg-rose-500/15 text-rose-200' }]
                  : []),
                ...(counts.faction > 0
                  ? [{ key: 'faction' as const, label: t('worldGraph.filterFactions'), count: counts.faction, activeCls: 'border-teal-500/50 bg-teal-500/15 text-teal-200' }]
                  : []),
                { key: 'notes', label: t('worldGraph.filterNotes'), count: counts.notes, activeCls: 'border-amber-400/50 bg-amber-400/15 text-amber-100' },
              ] as const
            ).map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilters((prev) => ({ ...prev, [f.key]: !prev[f.key] }))}
                className={`rounded-lg border px-2 py-1 text-[11px] font-semibold transition cursor-pointer ${
                  filters[f.key]
                    ? f.activeCls
                    : 'border-slate-800 bg-slate-900/60 text-slate-500 hover:text-slate-300'
                }`}
              >
                {f.label} <span className="opacity-70">{f.count}</span>
              </button>
            ))}

            <button
              type="button"
              onClick={() => setFilters((prev) => ({ ...prev, npcLocation: !prev.npcLocation }))}
              className={`rounded-lg border px-2 py-1 text-[11px] font-semibold transition cursor-pointer ${
                filters.npcLocation
                  ? 'border-indigo-500/45 bg-indigo-500/15 text-indigo-200'
                  : 'border-slate-800 bg-slate-900/60 text-slate-500'
              }`}
              title={t('worldGraph.npcLocationToggleTitle')}
            >
              {t('worldGraph.npcLocationToggle')}
            </button>

            {role === 'dm' && (
              <button
                type="button"
                onClick={() => setFilters((prev) => ({ ...prev, onlyDmSecrets: !prev.onlyDmSecrets }))}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition cursor-pointer ${
                  filters.onlyDmSecrets
                    ? 'border-fuchsia-400 bg-fuchsia-500/20 text-fuchsia-200'
                    : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                }`}
                title={t('worldGraph.onlyDmTitle')}
              >
                <Lock className="h-3 w-3" /> {t('worldGraph.onlyDm')}
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowInspector((v) => !v)}
              className={`rounded-lg border p-1.5 cursor-pointer ${
                showInspector
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                  : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
              }`}
              title={t('worldGraph.toggleInspectorTitle')}
            >
              <PanelRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:flex pointer-coarse:items-center pointer-coarse:justify-center max-sm:min-h-11 max-sm:min-w-11 max-sm:flex max-sm:items-center max-sm:justify-center"
              title={t('common.close')}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Main Workspace: Infinite Board + Right Inspector */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Infinite Canvas Viewport */}
          <div
            ref={viewportRef}
            onPointerDown={(e) => {
              if (e.button === 1 || spaceHeld || tool === 'pan' || e.button === 0) {
                if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.canvasBg === 'true') {
                  if (connectSourceId) {
                    setConnectSourceId(null);
                    return;
                  }
                  setSelection(null);
                  dragRef.current = {
                    mode: 'pan',
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    origPanX: pan.x,
                    origPanY: pan.y,
                  };
                }
              }
            }}
            onPointerMove={handleViewportPointerMove}
            onPointerUp={handleViewportPointerUp}
            onPointerLeave={handleViewportPointerUp}
            style={{
              backgroundColor: '#070a12',
              backgroundImage: 'radial-gradient(rgba(148,163,184,0.22) 1.1px, transparent 1.1px)',
              backgroundSize: `${24 * zoom}px ${24 * zoom}px`,
              backgroundPosition: `${pan.x}px ${pan.y}px`,
            }}
            className={`map-touch-surface relative flex-1 overflow-hidden select-none ${
              tool === 'pan' || spaceHeld
                ? 'cursor-grab active:cursor-grabbing'
                : tool === 'connect'
                  ? 'cursor-crosshair'
                  : 'cursor-default'
            }`}
          >
            {/* World Space Layer */}
            <div
              data-canvas-bg="true"
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: '0 0',
              }}
              className="absolute inset-0 w-0 h-0"
            >
              {/* 1. Section Frames (Background Layer) */}
              {visibleGroups.map((g) => {
                const theme = STICKY_THEMES[g.color] ?? STICKY_THEMES.sky;
                const isSel = selection?.type === 'group' && selection.id === g.id;
                return (
                  <div
                    key={g.id}
                    style={{
                      left: g.x,
                      top: g.y,
                      width: g.width,
                      height: g.height,
                      backgroundColor: theme.frameBg,
                      borderColor: isSel ? '#fbbf24' : theme.frameBorder,
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelection({ type: 'group', id: g.id });
                    }}
                    className={`absolute rounded-2xl border-2 transition-shadow ${
                      isSel ? 'shadow-[0_0_0_2px_rgba(251,191,36,0.35)]' : ''
                    }`}
                  >
                    <div
                      onPointerDown={(e) => {
                        if (role !== 'dm' || tool === 'pan' || spaceHeld) return;
                        e.stopPropagation();
                        setSelection({ type: 'group', id: g.id });
                        dragRef.current = {
                          mode: 'group',
                          id: g.id,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          origX: g.x,
                          origY: g.y,
                          moved: false,
                        };
                      }}
                      className={`flex items-center justify-between px-3 py-1.5 rounded-t-[14px] ${theme.header} ${
                        role === 'dm' ? 'cursor-grab active:cursor-grabbing' : ''
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Frame className="h-3.5 w-3.5 shrink-0 opacity-80" />
                        <span className="text-xs font-bold truncate">{g.title}</span>
                        {g.secretDm && <Lock className="h-3 w-3 shrink-0 opacity-80" />}
                      </div>
                      {role === 'dm' && isSel && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelection(null);
                            void persistGraph({
                              ...graphStateRef.current,
                              groups: graphStateRef.current.groups.filter((x) => x.id !== g.id),
                            });
                          }}
                          className="p-0.5 rounded hover:bg-black/30 cursor-pointer"
                          title={t('worldGraph.deleteSection')}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>

                    {role === 'dm' && (
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setSelection({ type: 'group', id: g.id });
                          dragRef.current = {
                            mode: 'resize_group',
                            id: g.id,
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            origW: g.width,
                            origH: g.height,
                            moved: false,
                          };
                        }}
                        className="absolute bottom-1 right-1 h-4 w-4 cursor-nwse-resize rounded-br-lg border-r-2 border-b-2 border-slate-400/60 hover:border-amber-300"
                        title={t('worldGraph.resizeSection')}
                      />
                    )}
                  </div>
                );
              })}

              {/* 2. Curved Bezier Edges SVG */}
              <svg
                style={{ overflow: 'visible', position: 'absolute', left: 0, top: 0, width: 1, height: 1 }}
                className="pointer-events-none"
              >
                <defs>
                  {['emerald', 'sky', 'amber', 'rose', 'orange', 'violet', 'indigo'].map((k) => {
                    const hexMap: Record<string, string> = {
                      emerald: '#34d399',
                      sky: '#38bdf8',
                      amber: '#f59e0b',
                      rose: '#fb7185',
                      orange: '#fb923c',
                      violet: '#a78bfa',
                      indigo: '#818cf8',
                    };
                    return (
                      <marker
                        key={k}
                        id={`wg-arrow-${k}`}
                        markerWidth="8"
                        markerHeight="8"
                        refX="7"
                        refY="4"
                        orient="auto"
                      >
                        <path d="M0,1 L7,4 L0,7 Z" fill={hexMap[k]} />
                      </marker>
                    );
                  })}
                </defs>

                {allEdges.map((edge) => {
                  const from = visibleNodeMap.get(edge.fromId);
                  const to = visibleNodeMap.get(edge.toId);
                  if (!from || !to) return null;
                  const { path, midX, midY } = computeBezierConnector(from, to);
                  const isEdgeSel = selection?.type === 'edge' && selection.id === edge.id;
                  const highlighted =
                    isEdgeSel ||
                    (focusNodeId ? edge.fromId === focusNodeId || edge.toId === focusNodeId : true);
                  const opacity = highlighted ? 0.95 : 0.14;

                  return (
                    <g key={edge.id} style={{ opacity, transition: 'opacity 160ms ease' }}>
                      <path
                        d={path}
                        fill="none"
                        stroke={isEdgeSel ? '#fef08a' : edge.color}
                        strokeWidth={isEdgeSel ? 3 : edge.dashed ? 1.8 : 2.3}
                        strokeDasharray={edge.dotted ? '3 5' : edge.dashed ? '6 5' : undefined}
                      />
                      {edge.kind === 'relation' && (
                        <path
                          d={path}
                          fill="none"
                          stroke="transparent"
                          strokeWidth={14}
                          className="pointer-events-auto cursor-pointer"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelection({ type: 'edge', id: edge.id });
                            setShowInspector(true);
                          }}
                        />
                      )}
                      {edge.label && (
                        <g
                          transform={`translate(${midX}, ${midY})`}
                          className={edge.kind === 'relation' ? 'pointer-events-auto cursor-pointer' : ''}
                          onClick={(e) => {
                            if (edge.kind !== 'relation') return;
                            e.stopPropagation();
                            setSelection({ type: 'edge', id: edge.id });
                            setShowInspector(true);
                          }}
                        >
                          <rect
                            x={-Math.max(24, edge.label.length * 3.8 + 10)}
                            y={-11}
                            width={Math.max(48, edge.label.length * 7.6 + 20)}
                            height={22}
                            rx={11}
                            fill="#090e1a"
                            stroke={isEdgeSel ? '#fef08a' : edge.color}
                            strokeWidth={isEdgeSel ? 2 : 1.2}
                          />
                          <text
                            x={0}
                            y={4}
                            textAnchor="middle"
                            fontSize="10"
                            fontWeight="bold"
                            fill={isEdgeSel ? '#fef08a' : edge.color}
                          >
                            {edge.secretDm ? `🔒 ${edge.label}` : edge.label}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Live preview Bezier during Connect tool */}
                {connectSourceNode && (
                  <path
                    d={
                      computeBezierConnector(connectSourceNode, {
                        x: cursorWorld.x - 4,
                        y: cursorWorld.y - 4,
                        width: 8,
                        height: 8,
                      }).path
                    }
                    fill="none"
                    stroke="#fbbf24"
                    strokeWidth={2.5}
                    strokeDasharray="6 4"
                  />
                )}
              </svg>

              {/* 3. Entity Cards */}
              {visibleNodes.map((node) => {
                const isSel = selection?.type === 'node' && selection.id === node.id;
                const isConnectOrigin = connectSourceId === node.id;
                const isMatch =
                  Boolean(searchLower) &&
                  (node.fullName.toLowerCase().includes(searchLower) ||
                    node.sublabel.toLowerCase().includes(searchLower));
                const dimmed =
                  (connectedNodeIds && !connectedNodeIds.has(node.id)) ||
                  (Boolean(searchLower) && !isMatch);

                const borderByKind: Record<NodeKind, string> = {
                  pc: 'border-sky-500/55',
                  npc: 'border-emerald-500/55',
                  thread: 'border-amber-500/55',
                  loc: 'border-indigo-500/55',
                  item: 'border-violet-500/55',
                  monster: 'border-rose-500/55',
                  faction: 'border-teal-500/55',
                };

                return (
                  <div
                    key={node.id}
                    style={{
                      left: node.x,
                      top: node.y,
                      width: node.width,
                      height: node.height,
                      opacity: dimmed ? 0.25 : 1,
                    }}
                    onPointerEnter={() => setHoveredNodeId(node.id)}
                    onPointerLeave={() => setHoveredNodeId((prev) => (prev === node.id ? null : prev))}
                    onPointerDown={(e) => {
                      if (tool === 'pan' || spaceHeld) return;
                      e.stopPropagation();
                      if (tool === 'connect' && role === 'dm') {
                        startConnectFromNode(node);
                        return;
                      }
                      setSelection({ type: 'node', id: node.id });
                      if (role === 'dm') {
                        dragRef.current = {
                          mode: 'node',
                          id: node.id,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          origX: node.x,
                          origY: node.y,
                          moved: false,
                        };
                      }
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (!onInspectEntity) return;
                      if (node.pc) onInspectEntity({ kind: 'pc', data: node.pc });
                      else if (node.npc) onInspectEntity({ kind: 'npc', data: node.npc });
                      else if (node.item) onInspectEntity({ kind: 'item', data: node.item });
                      else if (node.monster) onInspectEntity({ kind: 'monster', data: node.monster });
                    }}
                    className={`group absolute rounded-xl border bg-slate-950/92 backdrop-blur px-3 py-2.5 shadow-[0_10px_24px_rgba(0,0,0,0.55)] transition-[opacity,box-shadow] ${
                      isConnectOrigin
                        ? 'border-amber-300 ring-2 ring-amber-400/60'
                        : isSel || isMatch
                          ? 'border-amber-400 ring-2 ring-amber-400/45'
                          : borderByKind[node.kind]
                    } ${
                      tool === 'connect'
                        ? 'cursor-crosshair'
                        : role === 'dm'
                          ? 'cursor-grab active:cursor-grabbing'
                          : 'cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 h-full">
                      {node.imageUrl ? (
                        <img
                          src={node.imageUrl}
                          alt={node.label}
                          draggable={false}
                          className="h-12 w-12 rounded-lg object-cover border border-slate-700 shrink-0"
                        />
                      ) : (
                        <div className="h-12 w-12 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0 text-slate-300">
                          {node.kind === 'pc' && <User className="h-5 w-5 text-sky-400" />}
                          {node.kind === 'npc' && <Users className="h-5 w-5 text-emerald-400" />}
                          {node.kind === 'thread' && <Sparkles className="h-5 w-5 text-amber-400" />}
                          {node.kind === 'loc' && <MapPin className="h-5 w-5 text-indigo-400" />}
                          {node.kind === 'item' && <Package className="h-5 w-5 text-violet-400" />}
                          {node.kind === 'monster' && <Skull className="h-5 w-5 text-rose-400" />}
                          {node.kind === 'faction' && <Flag className="h-5 w-5 text-teal-400" />}
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1">
                          <span className="text-xs font-bold text-slate-100 truncate">
                            {node.label}
                          </span>
                          {node.hasSecret && (
                            <Lock className="h-3 w-3 text-amber-300 shrink-0" />
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 truncate">{node.sublabel}</div>
                        {node.badges.length > 0 && (
                          <div className="mt-1 flex items-center gap-1 overflow-hidden">
                            {node.badges.slice(0, 2).map((b, bi) => (
                              <span
                                key={bi}
                                className="rounded bg-slate-900 border border-slate-800 px-1.5 py-0.5 text-[9px] font-semibold text-slate-300 truncate"
                              >
                                {b.text}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Quick connect handle (+) for DM */}
                    {role === 'dm' && (
                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          setTool('connect');
                          startConnectFromNode(node);
                        }}
                        className={`absolute -right-2.5 top-1/2 -translate-y-1/2 h-5 w-5 rounded-full border border-amber-400 bg-slate-950 text-amber-300 flex items-center justify-center shadow transition cursor-pointer ${
                          isSel || isConnectOrigin
                            ? 'opacity-100 scale-100'
                            : 'opacity-0 group-hover:opacity-100 scale-90 group-hover:scale-100'
                        }`}
                        title={t('worldGraph.connectNodeTitle')}
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}

              {/* 4. Sticky Notes */}
              {visibleNotes.map((note) => {
                const theme = STICKY_THEMES[note.color] ?? STICKY_THEMES.amber;
                const isSel = selection?.type === 'note' && selection.id === note.id;
                return (
                  <div
                    key={note.id}
                    style={{ left: note.x, top: note.y, width: 196, minHeight: 124 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelection({ type: 'note', id: note.id });
                    }}
                    className={`absolute rounded-xl border shadow-xl flex flex-col overflow-hidden ${theme.bg} ${
                      isSel ? 'border-amber-300 ring-2 ring-amber-400/50' : theme.border
                    }`}
                  >
                    <div
                      onPointerDown={(e) => {
                        if (role !== 'dm' || tool === 'pan' || spaceHeld) return;
                        e.stopPropagation();
                        setSelection({ type: 'note', id: note.id });
                        dragRef.current = {
                          mode: 'note',
                          id: note.id,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          origX: note.x,
                          origY: note.y,
                          moved: false,
                        };
                      }}
                      className={`flex items-center justify-between px-2.5 py-1 text-[10px] font-bold ${theme.header} ${
                        role === 'dm' ? 'cursor-grab active:cursor-grabbing' : ''
                      }`}
                    >
                      <span className="flex items-center gap-1">
                        <StickyNote className="h-3 w-3" />
                        {t('worldGraph.noteHeader')} {note.secretDm ? t('worldGraph.noteOnlyDmSuffix') : ''}
                      </span>
                      {role === 'dm' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelection(null);
                            void persistGraph({
                              ...graphStateRef.current,
                              notes: graphStateRef.current.notes.filter((n) => n.id !== note.id),
                            });
                          }}
                          className="p-0.5 rounded hover:bg-black/30 cursor-pointer"
                          title={t('worldGraph.deleteNoteTitle')}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                    <textarea
                      readOnly={role !== 'dm'}
                      value={note.text}
                      onPointerDown={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        const val = e.target.value;
                        setGraphState((prev) => ({
                          ...prev,
                          notes: prev.notes.map((n) => (n.id === note.id ? { ...n, text: val } : n)),
                        }));
                      }}
                      onBlur={() => {
                        if (role === 'dm') void persistGraph(graphStateRef.current);
                      }}
                      rows={4}
                      className="w-full flex-1 resize-none bg-transparent p-2.5 text-[11px] text-slate-100 leading-relaxed focus:outline-none"
                    />
                  </div>
                );
              })}
            </div>

            {/* Connect confirmation popover */}
            {pendingConnect && role === 'dm' && (
              <div
                className="absolute top-4 left-1/2 -translate-x-1/2 z-30 w-80 rounded-2xl border border-amber-500/60 bg-slate-950/95 backdrop-blur-md p-4 shadow-2xl space-y-2.5 text-xs"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-amber-200 flex items-center gap-1.5">
                    <Link2 className="h-3.5 w-3.5" /> {t('worldGraph.newRelation')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPendingConnect(null)}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-[11px] text-slate-200">
                  <strong>{pendingConnect.fromNode.fullName}</strong> →{' '}
                  <strong>{pendingConnect.toNode.fullName}</strong>
                </div>
                <select
                  value={pendingRelType}
                  onChange={(e) => setPendingRelType(e.target.value as RelationType)}
                  className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                >
                  {(Object.keys(RELATION_META) as RelationType[]).map((rt) => (
                    <option key={rt} value={rt}>
                      {relationLabel(rt)}
                    </option>
                  ))}
                </select>
                <input
                  value={pendingRelDesc}
                  onChange={(e) => setPendingRelDesc(e.target.value)}
                  placeholder={t('worldGraph.relationDescPlaceholder')}
                  className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                />
                <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pendingRelSecret}
                    onChange={(e) => setPendingRelSecret(e.target.checked)}
                    className="accent-amber-500"
                  />
                  {t('worldGraph.secretOnlyDmHidden')}
                </label>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPendingConnect(null)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-slate-300 cursor-pointer"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (onCreateRelation) {
                        await onCreateRelation({
                          sourceName: pendingConnect.fromNode.fullName,
                          targetName: pendingConnect.toNode.fullName,
                          relationType: pendingRelType,
                          description: pendingRelDesc.trim(),
                          secretDm: pendingRelSecret,
                        });
                      }
                      setPendingConnect(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-1 font-bold text-slate-950 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" /> {t('worldGraph.connect')}
                  </button>
                </div>
              </div>
            )}

            {/* Connect Banner Hint */}
            {connectSourceNode && !pendingConnect && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 rounded-full border border-amber-400/60 bg-slate-950/92 px-4 py-1.5 text-xs text-amber-200 shadow-lg flex items-center gap-2">
                <Link2 className="h-3.5 w-3.5" />
                <span>
                  {t('worldGraph.connectBannerFrom')} <strong>{connectSourceNode.label}</strong>
                  {t('worldGraph.connectBannerHint')}
                </span>
              </div>
            )}

            {/* Bottom-Left Mini-Map */}
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                const vp = viewportRef.current;
                if (!vp) return;
                const mmRect = e.currentTarget.getBoundingClientRect();
                const vpRect = vp.getBoundingClientRect();
                const normX = (e.clientX - mmRect.left) / mmRect.width;
                const normY = (e.clientY - mmRect.top) / mmRect.height;
                const targetWorldX = miniMapBounds.minX + normX * miniMapBounds.width;
                const targetWorldY = miniMapBounds.minY + normY * miniMapBounds.height;
                setPan({
                  x: Math.round(vpRect.width / 2 - targetWorldX * zoom),
                  y: Math.round(vpRect.height / 2 - targetWorldY * zoom),
                });
              }}
              className={`hidden sm:block absolute left-3 z-20 w-44 h-28 rounded-xl border border-slate-700/80 bg-slate-950/90 backdrop-blur overflow-hidden cursor-pointer shadow-lg ${
                role === 'dm' ? 'bottom-16 xl:bottom-3' : 'bottom-3'
              }`}
              title={t('worldGraph.miniMapTitle')}
            >
              <svg
                viewBox={`${miniMapBounds.minX} ${miniMapBounds.minY} ${miniMapBounds.width} ${miniMapBounds.height}`}
                className="w-full h-full"
              >
                {miniMapBounds.boxes.map((b, idx) => {
                  const fill =
                    b.c === 'pc'
                      ? '#38bdf8'
                      : b.c === 'npc'
                        ? '#34d399'
                        : b.c === 'thread'
                          ? '#f59e0b'
                          : b.c === 'loc'
                            ? '#818cf8'
                            : b.c === 'item'
                              ? '#a78bfa'
                              : b.c === 'monster'
                                ? '#fb7185'
                                : b.c === 'faction'
                                  ? '#2dd4bf'
                                  : b.c === 'note'
                                    ? '#fbbf24'
                                    : 'rgba(148,163,184,0.22)';
                  return (
                    <rect
                      key={idx}
                      x={b.x}
                      y={b.y}
                      width={b.w}
                      height={b.h}
                      rx={14}
                      fill={fill}
                      fillOpacity={b.c === 'group' ? 0.25 : 0.8}
                    />
                  );
                })}
                {viewportRef.current && (
                  <rect
                    x={-pan.x / zoom}
                    y={-pan.y / zoom}
                    width={viewportRef.current.clientWidth / zoom}
                    height={viewportRef.current.clientHeight / zoom}
                    fill="none"
                    stroke="#f8fafc"
                    strokeWidth={Math.max(10, miniMapBounds.width * 0.01)}
                    strokeOpacity={0.75}
                  />
                )}
              </svg>
            </div>

            {/* Bottom-Center FigJam Tool Dock (DM) */}
            {role === 'dm' && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 rounded-2xl border border-slate-700/90 bg-slate-950/95 backdrop-blur-md px-2 py-1.5 shadow-2xl text-xs"
              >
                <button
                  type="button"
                  onClick={() => {
                    setTool('select');
                    setConnectSourceId(null);
                  }}
                  className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 font-semibold cursor-pointer ${
                    tool === 'select' ? 'bg-amber-500/20 text-amber-200' : 'text-slate-300 hover:bg-slate-800'
                  }`}
                  title={t('worldGraph.toolSelectTitle')}
                >
                  <MousePointer2 className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">{t('worldGraph.toolSelect')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTool('pan');
                    setConnectSourceId(null);
                  }}
                  className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 font-semibold cursor-pointer ${
                    tool === 'pan' ? 'bg-sky-500/20 text-sky-200' : 'text-slate-300 hover:bg-slate-800'
                  }`}
                  title={t('worldGraph.toolPanTitle')}
                >
                  <Hand className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">{t('worldGraph.toolPan')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTool((prev) => (prev === 'connect' ? 'select' : 'connect'));
                    setConnectSourceId(null);
                  }}
                  className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 font-semibold cursor-pointer ${
                    tool === 'connect' ? 'bg-emerald-500/20 text-emerald-200' : 'text-slate-300 hover:bg-slate-800'
                  }`}
                  title={t('worldGraph.toolConnectTitle')}
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">{t('worldGraph.connect')}</span>
                </button>
                <div className="h-5 w-px bg-slate-800 mx-0.5" />
                <button
                  type="button"
                  onClick={addStickyNote}
                  className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 font-semibold text-amber-200 hover:bg-amber-500/15 cursor-pointer"
                  title={t('worldGraph.toolNoteTitle')}
                >
                  <StickyNote className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">{t('worldGraph.noteHeader')}</span>
                </button>
                <button
                  type="button"
                  onClick={addGroupFrame}
                  className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 font-semibold text-sky-200 hover:bg-sky-500/15 cursor-pointer"
                  title={t('worldGraph.toolSectionTitle')}
                >
                  <Frame className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">{t('worldGraph.toolSection')}</span>
                </button>
                <div className="h-5 w-px bg-slate-800 mx-0.5" />
                <button
                  type="button"
                  onClick={() => setSnapToGrid((v) => !v)}
                  className={`rounded-xl p-1.5 cursor-pointer ${
                    snapToGrid ? 'bg-slate-800 text-amber-300' : 'text-slate-400 hover:bg-slate-800'
                  }`}
                  title={t('worldGraph.snapTitle')}
                >
                  <Magnet className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleAutoArrange}
                  className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer"
                  title={t('worldGraph.autoArrangeTitle')}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">{t('worldGraph.autoArrange')}</span>
                </button>
              </div>
            )}

            {/* Top-Right Zoom Bar (non sovrapposta al dock inferiore) */}
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="absolute top-3 right-3 z-20 flex items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-950/92 backdrop-blur px-2 py-1 text-xs shadow-lg"
            >
              <button
                type="button"
                onClick={() => zoomAtPoint(zoom - 0.12)}
                className="p-1 text-slate-300 hover:text-white cursor-pointer"
                title={t('worldGraph.zoomOut')}
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => zoomAtPoint(1)}
                className="font-mono-num text-[11px] font-semibold text-slate-200 px-1.5 cursor-pointer"
                title={t('worldGraph.zoomReset')}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => zoomAtPoint(zoom + 0.12)}
                className="p-1 text-slate-300 hover:text-white cursor-pointer"
                title={t('worldGraph.zoomIn')}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={fitView}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-200 hover:border-amber-400 cursor-pointer ml-1"
                title={t('worldGraph.fitTitle')}
              >
                <Maximize2 className="h-3 w-3 inline mr-1" />
                {t('worldGraph.fit')}
              </button>
            </div>
          </div>

          {/* Right Collapsible Inspector Drawer */}
          {showInspector && (
            <aside className="w-80 shrink-0 border-l border-slate-800 bg-slate-950/95 p-4 overflow-y-auto space-y-4 text-xs">
              {selectedNode && (
                <div className="space-y-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    {t('worldGraph.nodeDetails')}
                  </div>
                  <div className="flex items-center gap-3">
                    {selectedNode.imageUrl && (
                      <img
                        src={selectedNode.imageUrl}
                        alt={selectedNode.fullName}
                        className="h-12 w-12 rounded-xl object-cover border border-amber-500/40 shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="font-display text-base font-bold text-amber-300 truncate">
                        {selectedNode.fullName}
                      </div>
                      <div className="text-[11px] text-slate-400">{selectedNode.sublabel}</div>
                    </div>
                  </div>
                  <div className="space-y-2 pt-2 border-t border-slate-800">
                    {selectedNode.details.map((d, i) => (
                      <p key={i} className="text-slate-200 leading-relaxed grimoire-card rounded-lg p-2.5">
                        {d}
                      </p>
                    ))}
                  </div>
                  {onInspectEntity &&
                    (selectedNode.pc || selectedNode.npc || selectedNode.item || selectedNode.monster) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedNode.pc) onInspectEntity({ kind: 'pc', data: selectedNode.pc });
                          else if (selectedNode.npc) onInspectEntity({ kind: 'npc', data: selectedNode.npc });
                          else if (selectedNode.item) onInspectEntity({ kind: 'item', data: selectedNode.item });
                          else if (selectedNode.monster) onInspectEntity({ kind: 'monster', data: selectedNode.monster });
                        }}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 py-2 font-semibold text-amber-200 cursor-pointer"
                      >
                        <Eye className="h-3.5 w-3.5" /> {t('worldGraph.openSheet')}
                      </button>
                    )}
                </div>
              )}

              {selectedEdge?.relation && (
                <div className="space-y-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    {t('worldGraph.selectedRelation')}
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3 space-y-2">
                    <div className="font-bold text-slate-100">
                      {selectedEdge.relation.sourceName} → {selectedEdge.relation.targetName}
                    </div>
                    {role === 'dm' ? (
                      <>
                        <select
                          value={editRelType}
                          onChange={(e) => setEditRelType(e.target.value as RelationType)}
                          className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-100"
                        >
                          {(Object.keys(RELATION_META) as RelationType[]).map((rt) => (
                            <option key={rt} value={rt}>
                              {relationLabel(rt)}
                            </option>
                          ))}
                        </select>
                        <textarea
                          value={editRelDesc}
                          onChange={(e) => setEditRelDesc(e.target.value)}
                          rows={3}
                          placeholder={t('worldGraph.relationDescPlaceholder')}
                          className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2 text-slate-100"
                        />
                        <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editRelSecret}
                            onChange={(e) => setEditRelSecret(e.target.checked)}
                            className="accent-amber-500"
                          />
                          {t('worldGraph.secretOnlyDm')}
                        </label>
                        <div className="flex items-center gap-2 pt-1">
                          {onUpdateRelation && (
                            <button
                              type="button"
                              onClick={() =>
                                void onUpdateRelation(selectedEdge.relation!.id, {
                                  relationType: editRelType,
                                  description: editRelDesc,
                                  secretDm: editRelSecret,
                                })
                              }
                              className="flex-1 rounded-lg bg-amber-500 hover:bg-amber-400 py-1.5 font-bold text-slate-950 cursor-pointer"
                            >
                              {t('common.save')}
                            </button>
                          )}
                          {onDeleteRelation && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelection(null);
                                void onDeleteRelation(selectedEdge.relation!.id);
                              }}
                              className="rounded-lg border border-rose-500/40 bg-rose-950/35 px-2.5 py-1.5 text-rose-300 hover:bg-rose-900/50 cursor-pointer"
                              title={t('worldGraph.deleteRelation')}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="text-amber-300 font-semibold uppercase text-[10px]">
                          {relationLabel(selectedEdge.relation.relationType)}
                        </div>
                        <p className="text-slate-300">{selectedEdge.relation.description || '—'}</p>
                      </>
                    )}
                  </div>
                </div>
              )}

              {selectedNote && role === 'dm' && (
                <div className="space-y-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    {t('worldGraph.selectedNote')}
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3 space-y-3">
                    <div className="flex items-center gap-1.5">
                      {(Object.keys(STICKY_THEMES) as StickyNoteColor[]).map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() =>
                            void persistGraph({
                              ...graphStateRef.current,
                              notes: graphStateRef.current.notes.map((n) =>
                                n.id === selectedNote.id ? { ...n, color: c } : n
                              ),
                            })
                          }
                          className={`h-6 w-6 rounded-full ${STICKY_THEMES[c].swatch} cursor-pointer ${
                            selectedNote.color === c ? 'ring-2 ring-white' : 'opacity-70 hover:opacity-100'
                          }`}
                          title={t(`worldGraph.color.${c}`)}
                        />
                      ))}
                    </div>
                    <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedNote.secretDm}
                        onChange={(e) =>
                          void persistGraph({
                            ...graphStateRef.current,
                            notes: graphStateRef.current.notes.map((n) =>
                              n.id === selectedNote.id ? { ...n, secretDm: e.target.checked } : n
                            ),
                          })
                        }
                        className="accent-amber-500"
                      />
                      {selectedNote.secretDm ? (
                        <span className="flex items-center gap-1 text-amber-200">
                          <EyeOff className="h-3 w-3" /> {t('worldGraph.hiddenFromPlayers')}
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 text-emerald-200">
                          <Eye className="h-3 w-3" /> {t('worldGraph.visibleToPlayers')}
                        </span>
                      )}
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setSelection(null);
                        void persistGraph({
                          ...graphStateRef.current,
                          notes: graphStateRef.current.notes.filter((n) => n.id !== selectedNote.id),
                        });
                      }}
                      className="w-full rounded-lg border border-rose-500/40 bg-rose-950/35 py-1.5 text-rose-300 hover:bg-rose-900/50 cursor-pointer"
                    >
                      {t('worldGraph.deleteNote')}
                    </button>
                  </div>
                </div>
              )}

              {selectedGroup && role === 'dm' && (
                <div className="space-y-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    {t('worldGraph.selectedSection')}
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3 space-y-3">
                    <input
                      value={selectedGroup.title}
                      onChange={(e) => {
                        const val = e.target.value;
                        setGraphState((prev) => ({
                          ...prev,
                          groups: prev.groups.map((g) =>
                            g.id === selectedGroup.id ? { ...g, title: val } : g
                          ),
                        }));
                      }}
                      onBlur={() => void persistGraph(graphStateRef.current)}
                      className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                    />
                    <div className="flex items-center gap-1.5">
                      {(Object.keys(STICKY_THEMES) as StickyNoteColor[]).map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() =>
                            void persistGraph({
                              ...graphStateRef.current,
                              groups: graphStateRef.current.groups.map((g) =>
                                g.id === selectedGroup.id ? { ...g, color: c } : g
                              ),
                            })
                          }
                          className={`h-6 w-6 rounded-full ${STICKY_THEMES[c].swatch} cursor-pointer ${
                            selectedGroup.color === c ? 'ring-2 ring-white' : 'opacity-70 hover:opacity-100'
                          }`}
                          title={t(`worldGraph.color.${c}`)}
                        />
                      ))}
                    </div>
                    <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedGroup.secretDm}
                        onChange={(e) =>
                          void persistGraph({
                            ...graphStateRef.current,
                            groups: graphStateRef.current.groups.map((g) =>
                              g.id === selectedGroup.id ? { ...g, secretDm: e.target.checked } : g
                            ),
                          })
                        }
                        className="accent-amber-500"
                      />
                      {t('worldGraph.sectionOnlyDm')}
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setSelection(null);
                        void persistGraph({
                          ...graphStateRef.current,
                          groups: graphStateRef.current.groups.filter((g) => g.id !== selectedGroup.id),
                        });
                      }}
                      className="w-full rounded-lg border border-rose-500/40 bg-rose-950/35 py-1.5 text-rose-300 hover:bg-rose-900/50 cursor-pointer"
                    >
                      {t('worldGraph.deleteSectionButton')}
                    </button>
                  </div>
                </div>
              )}

              {!selectedNode && !selectedEdge?.relation && !selectedNote && !selectedGroup && (
                <p className="text-slate-400 leading-relaxed">
                  {role === 'dm' ? (
                    <>
                      {t('worldGraph.dmHintBefore')} <strong className="text-slate-200">C</strong>{' '}
                      {t('worldGraph.dmHintAfter')}
                    </>
                  ) : (
                    t('worldGraph.playerHint')
                  )}
                </p>
              )}

              {/* Quick Relation Creator (DM) */}
              {role === 'dm' && onCreateRelation && allNodes.length >= 2 && (
                <div className="space-y-2 pt-3 border-t border-slate-800">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    {t('worldGraph.quickRelation')}
                  </div>
                  <select
                    value={newRelFrom}
                    onChange={(e) => setNewRelFrom(e.target.value)}
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-slate-100"
                  >
                    {allNodes.map((n) => (
                      <option key={`from-${n.id}`} value={n.fullName}>
                        {n.fullName}
                      </option>
                    ))}
                  </select>
                  <select
                    value={newRelTo}
                    onChange={(e) => setNewRelTo(e.target.value)}
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-slate-100"
                  >
                    {allNodes.map((n) => (
                      <option key={`to-${n.id}`} value={n.fullName}>
                        {n.fullName}
                      </option>
                    ))}
                  </select>
                  <div className="flex gap-1.5">
                    <select
                      value={newRelType}
                      onChange={(e) => setNewRelType(e.target.value as RelationType)}
                      className="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-slate-100"
                    >
                      {(Object.keys(RELATION_META) as RelationType[]).map((rt) => (
                        <option key={rt} value={rt}>
                          {relationLabel(rt)}
                        </option>
                      ))}
                    </select>
                    <label className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 text-[10px] text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newRelSecret}
                        onChange={(e) => setNewRelSecret(e.target.checked)}
                        className="accent-amber-500"
                      />
                      {t('worldGraph.dmCheckbox')}
                    </label>
                  </div>
                  <input
                    value={newRelDesc}
                    onChange={(e) => setNewRelDesc(e.target.value)}
                    placeholder={t('worldGraph.relationDetailPlaceholder')}
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!newRelFrom || !newRelTo || newRelFrom === newRelTo) return;
                      await onCreateRelation({
                        sourceName: newRelFrom,
                        targetName: newRelTo,
                        relationType: newRelType,
                        description: newRelDesc.trim(),
                        secretDm: newRelSecret,
                      });
                      setNewRelDesc('');
                    }}
                    className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 py-1.5 font-semibold text-white cursor-pointer"
                  >
                    {t('worldGraph.addRelation')}
                  </button>
                </div>
              )}

              {/* Entity Relations List */}
              {snapshot.entityRelations.length > 0 && (
                <div className="space-y-2 pt-3 border-t border-slate-800">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    {t('worldGraph.relationsCount', { count: snapshot.entityRelations.length })}
                  </div>
                  <div className="space-y-1.5">
                    {snapshot.entityRelations.map((rel) => (
                      <div
                        key={rel.id}
                        onClick={() => setSelection({ type: 'edge', id: `rel-${rel.id}` })}
                        className={`rounded-lg border p-2 flex items-start justify-between gap-1.5 cursor-pointer transition ${
                          selection?.type === 'edge' && selection.id === `rel-${rel.id}`
                            ? 'border-amber-400 bg-amber-950/25'
                            : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-100 truncate">
                            {rel.sourceName} → {rel.targetName}
                          </div>
                          <div className="text-[10px] text-amber-300 uppercase">
                            {relationLabel(rel.relationType)} {rel.secretDm ? t('worldGraph.noteOnlyDmSuffix') : ''}
                          </div>
                          {rel.description && (
                            <div className="text-[11px] text-slate-400 mt-0.5 line-clamp-2">
                              {rel.description}
                            </div>
                          )}
                        </div>
                        {role === 'dm' && onDeleteRelation && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onDeleteRelation(rel.id);
                            }}
                            className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer shrink-0"
                            title={t('worldGraph.deleteRelation')}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </aside>
          )}
        </div>
      </div>
    </div>
  );
};

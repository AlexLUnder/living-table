import React, { useEffect, useRef, useState } from 'react';
import {
  CloudFog,
  Crosshair,
  Eye,
  EyeOff,
  ImagePlus,
  Loader2,
  LocateFixed,
  Minus,
  Plus,
  Ruler,
  Sparkles,
  Swords,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import type {
  CampaignMonster,
  Character,
  Location,
  MapAoeTemplate,
  MapToken,
  Npc,
  Role,
} from '../types';
import { translate, useI18n, type Lang, type TKey } from '../i18n';

// `name` is the stable option id; the display/prefill label comes from `labelKey`.
const BESTIARY_PRESETS: { name: string; labelKey: TKey; hp: number; ac: number; size: number; color: string }[] = [
  { name: 'Cultista', labelKey: 'map.presetCultist', hp: 14, ac: 12, size: 1, color: '#a855f7' },
  { name: 'Guardia', labelKey: 'map.presetGuard', hp: 18, ac: 16, size: 1, color: '#64748b' },
  { name: 'Scheletro', labelKey: 'map.presetSkeleton', hp: 16, ac: 13, size: 1, color: '#cbd5e1' },
  { name: 'Lupo', labelKey: 'map.presetWolf', hp: 15, ac: 13, size: 1, color: '#92400e' },
  { name: 'Assassino', labelKey: 'map.presetAssassin', hp: 42, ac: 15, size: 1, color: '#e11d48' },
  { name: 'Ogre', labelKey: 'map.presetOgre', hp: 59, ac: 11, size: 2, color: '#ea580c' },
  { name: 'Gargoyle', labelKey: 'map.presetGargoyle', hp: 52, ac: 15, size: 1, color: '#475569' },
  { name: 'Mago Oscuro', labelKey: 'map.presetDarkMage', hp: 40, ac: 14, size: 1, color: '#7c3aed' },
];

interface TacticalMapProps {
  role: Role;
  activeCharacterId: number | null;
  location: Location | null;
  tokens: MapToken[];
  characters?: Character[];
  npcs?: Npc[];
  campaignMonsters: CampaignMonster[];
  activeTurnTokenId: number | null;
  combatActive: boolean;
  aoeTemplate: MapAoeTemplate | null;
  ping: { locationId: number; x: number; y: number; color: string; senderName: string; ts: number } | null;
  generatingMap: boolean;
  onMoveToken: (tokenId: number, x: number, y: number) => void;
  onCreateToken: (data: {
    label: string;
    hp: number;
    ac: number;
    sizeCells: number;
    color: string;
    hiddenFromPlayers: boolean;
    addToCombat: boolean;
    entityType?: 'pc' | 'npc' | 'monster';
    entityId?: number | null;
    imageUrl?: string | null;
  }) => void;
  onUpdateToken: (tokenId: number, patch: { hp?: number; hiddenFromPlayers?: boolean }) => void;
  onDeleteToken: (tokenId: number) => void;
  onUpdateFog: (fogEnabled: boolean, fogRevealed: string[]) => void;
  onUpdateGrid: (gridCols: number, gridRows: number) => void;
  onGenerateMap: () => void;
  onUploadMap: (file: File) => void;
  onPing: (x: number, y: number) => void;
  onStartCombat: () => void;
  onBringParty: () => void;
  onUpdateAoe: (aoe: MapAoeTemplate | null) => void;
  /** Campaign language for labels written into game data (AoE template label). */
  campaignLang?: Lang;
}

const CELL = 48;
/** Zoom for the phone's "centered on me" view: one grid cell is about 50 px. */
const READABLE_ZOOM = 50 / CELL;

function isPhoneScreen(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return window.innerWidth < 640 || (coarse && window.innerWidth < 768);
}

export const TacticalMap: React.FC<TacticalMapProps> = ({
  role,
  activeCharacterId,
  location,
  tokens,
  characters = [],
  npcs = [],
  campaignMonsters,
  activeTurnTokenId,
  combatActive,
  aoeTemplate,
  ping,
  generatingMap,
  onMoveToken,
  onCreateToken,
  onUpdateToken,
  onDeleteToken,
  onUpdateFog,
  onUpdateGrid,
  onGenerateMap,
  onUploadMap,
  onPing,
  onStartCombat,
  onBringParty,
  onUpdateAoe,
  campaignLang = 'it',
}) => {
  const { t } = useI18n();
  const cols = location?.gridCols ?? 22;
  const rows = location?.gridRows ?? 14;
  const fogEnabled = location?.fogEnabled ?? false;
  const fogRevealed = location?.fogRevealed ?? [];

  const [tool, setTool] = useState<'move' | 'ruler' | 'ping' | 'aoe' | 'fog_reveal' | 'fog_hide'>('move');
  const [aoeShape, setAoeShape] = useState<'circle' | 'cone' | 'line'>('circle');
  const [aoeMeters, setAoeMeters] = useState<number>(6);
  const [aoeDraft, setAoeDraft] = useState<MapAoeTemplate | null>(null);
  const [brushSize, setBrushSize] = useState<1 | 3>(3);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 24, y: 20 });
  /** Lowest zoom allowed: the usual 45%, or less when needed to see the whole map. */
  const [minZoom, setMinZoom] = useState(0.45);
  /** The user panned or zoomed: stop re-fitting the view on resize until the map changes. */
  const userAdjustedRef = useRef(false);

  const [selectedTokenId, setSelectedTokenId] = useState<number | null>(null);
  const [draggingTokenId, setDraggingTokenId] = useState<number | null>(null);
  const [dragCell, setDragCell] = useState<{ x: number; y: number } | null>(null);
  const [rulerStart, setRulerStart] = useState<{ x: number; y: number } | null>(null);
  const [rulerEnd, setRulerEnd] = useState<{ x: number; y: number } | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [isPaintingFog, setIsPaintingFog] = useState(false);
  const panOrigin = useRef({ mx: 0, my: 0, px: 0, py: 0 });
  const viewportRef = useRef<HTMLDivElement>(null);
  // Touch: active fingers and the running two-finger pinch (zoom anchored on the midpoint).
  const touchPointers = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ dist: number; zoom: number; worldX: number; worldY: number } | null>(null);
  const [isCoarsePointer] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
  );
  // On touch screens the gesture hint covers part of the map: show it for a few seconds only.
  const [showHelpHint, setShowHelpHint] = useState(true);
  useEffect(() => {
    if (!isCoarsePointer) return;
    const timer = window.setTimeout(() => setShowHelpHint(false), 6000);
    return () => window.clearTimeout(timer);
  }, [isCoarsePointer]);

  const [showMonsterForm, setShowMonsterForm] = useState(false);
  const [monsterLabel, setMonsterLabel] = useState(() => t('map.presetCultist'));
  const [monsterHp, setMonsterHp] = useState(14);
  const [monsterAc, setMonsterAc] = useState(12);
  const [monsterSize, setMonsterSize] = useState(1);
  const [monsterColor, setMonsterColor] = useState('#a855f7');
  const [monsterHidden, setMonsterHidden] = useState(false);
  const [monsterAddCombat, setMonsterAddCombat] = useState(true);
  const [tokenEntityType, setTokenEntityType] = useState<'pc' | 'npc' | 'monster'>('monster');
  const [tokenEntityId, setTokenEntityId] = useState<number | null>(null);
  const [tokenImageUrl, setTokenImageUrl] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const [redrawTick, setRedrawTick] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const locationTokens = tokens.filter((t) => !location || t.locationId === location.id);
  const selectedToken = locationTokens.find((t) => t.id === selectedTokenId) ?? null;
  const ownToken =
    role === 'player' && activeCharacterId !== null
      ? (locationTokens.find((t) => t.entityType === 'pc' && t.entityId === activeCharacterId) ?? null)
      : null;
  const ownTokenId = ownToken?.id ?? null;

  /** Centers the view on a token at a zoom where a grid cell is comfortably readable. */
  const centerOnToken = (token: MapToken, atZoom: number) => {
    const vp = viewportRef.current;
    if (!vp || vp.clientWidth <= 0 || vp.clientHeight <= 0) return;
    const w = vp.clientWidth;
    const h = vp.clientHeight;
    const cx = (token.x + token.sizeCells / 2) * CELL;
    const cy = (token.y + token.sizeCells / 2) * CELL;
    // Keep the map filling the viewport: near an edge, the token sits off-center instead of empty space.
    const axis = (view: number, size: number, center: number) =>
      size <= view ? (view - size) / 2 : Math.min(0, Math.max(view - size, view / 2 - center));
    setZoom(atZoom);
    setPan({
      x: Math.round(axis(w, cols * CELL * atZoom, cx * atZoom)),
      y: Math.round(axis(h, rows * CELL * atZoom, cy * atZoom)),
    });
  };

  /**
   * Initial view: on a phone, the player's own token centered at a readable zoom;
   * otherwise (no token here, TV, DM, desktop) the whole map fitted to the viewport.
   */
  const applyInitialView = () => {
    const vp = viewportRef.current;
    if (!vp) return;
    const w = vp.clientWidth;
    const h = vp.clientHeight;
    if (w <= 0 || h <= 0) return;
    const mapW = cols * CELL;
    const mapH = rows * CELL;
    const pad = 12;
    const fit = Math.max(0.1, Math.min(2.2, Math.min((w - pad * 2) / mapW, (h - pad * 2) / mapH)));
    const fitZoom = Number(fit.toFixed(3));
    setMinZoom(Math.min(0.45, fitZoom));
    if (ownToken && isPhoneScreen()) {
      centerOnToken(ownToken, READABLE_ZOOM);
      return;
    }
    setZoom(fitZoom);
    setPan({ x: Math.round((w - mapW * fitZoom) / 2), y: Math.round((h - mapH * fitZoom) / 2) });
  };
  const applyInitialViewRef = useRef(applyInitialView);
  applyInitialViewRef.current = applyInitialView;

  // Recompute when the map (or the player's token on it) changes.
  useEffect(() => {
    userAdjustedRef.current = false;
    applyInitialViewRef.current();
  }, [location?.id, cols, rows, ownTokenId]);

  // Viewport resized (rotation, sidebars, TV window): re-fit until the user takes over.
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (!userAdjustedRef.current) applyInitialViewRef.current();
    });
    ro.observe(vp);
    return () => ro.disconnect();
  }, []);

  const getCachedImage = (url: string | null): HTMLImageElement | null => {
    if (!url) return null;
    const cached = imgCacheRef.current.get(url);
    if (cached) return cached.complete ? cached : null;
    const img = new Image();
    img.onload = () => setRedrawTick((n) => n + 1);
    img.src = url;
    imgCacheRef.current.set(url, img);
    return null;
  };

  const canDragToken = (t: MapToken) => {
    if (role === 'dm') return true;
    return t.entityType === 'pc' && activeCharacterId !== null && t.entityId === activeCharacterId;
  };

  const clientToCell = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const rx = (clientX - rect.left) / rect.width;
    const ry = (clientY - rect.top) / rect.height;
    return {
      x: Math.max(0, Math.min(cols - 1, Math.floor(rx * cols))),
      y: Math.max(0, Math.min(rows - 1, Math.floor(ry * rows))),
    };
  };

  const paintFogAt = (cx: number, cy: number, reveal: boolean) => {
    if (role !== 'dm' || !location) return;
    const next = new Set(fogRevealed);
    const radius = brushSize === 3 ? 1 : 0;
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dy = -radius; dy <= radius; dy++) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx >= 0 && nx < cols && ny >= 0 && ny < rows) {
          const key = `${nx},${ny}`;
          if (reveal) next.add(key);
          else next.delete(key);
        }
      }
    }
    onUpdateFog(true, Array.from(next));
  };

  // Draw loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = cols * CELL;
    const h = rows * CELL;
    ctx.clearRect(0, 0, w, h);

    // 1. Background / Map Image
    ctx.fillStyle = '#141821';
    ctx.fillRect(0, 0, w, h);

    const bgImg = getCachedImage(location?.mapImageUrl ?? null);
    if (bgImg) {
      ctx.drawImage(bgImg, 0, 0, w, h);
    } else {
      // Sottile pattern pietra da tavolo
      ctx.fillStyle = '#171c26';
      ctx.fillRect(16, 16, w - 32, h - 32);
    }

    // 2. Grid lines
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 1;
    for (let c = 0; c <= cols; c++) {
      ctx.beginPath();
      ctx.moveTo(c * CELL + 0.5, 0);
      ctx.lineTo(c * CELL + 0.5, h);
      ctx.stroke();
    }
    for (let r = 0; r <= rows; r++) {
      ctx.beginPath();
      ctx.moveTo(0, r * CELL + 0.5);
      ctx.lineTo(w, r * CELL + 0.5);
      ctx.stroke();
    }

    // 3. Tokens
    for (const tok of locationTokens) {
      const posX = draggingTokenId === tok.id && dragCell ? dragCell.x : tok.x;
      const posY = draggingTokenId === tok.id && dragCell ? dragCell.y : tok.y;
      const size = tok.sizeCells * CELL;
      const px = posX * CELL;
      const py = posY * CELL;
      const cx = px + size / 2;
      const cy = py + size / 2;
      const radius = size * 0.4;

      ctx.save();
      if (tok.hiddenFromPlayers) {
        ctx.globalAlpha = 0.58;
      }

      // Cerchio base o ritratto
      const pImg = getCachedImage(tok.imageUrl);
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.closePath();
      if (pImg) {
        ctx.save();
        ctx.clip();
        ctx.drawImage(pImg, cx - radius, cy - radius, radius * 2, radius * 2);
        ctx.restore();
      } else {
        ctx.fillStyle = tok.color;
        ctx.fill();
      }

      // Alone turno attivo
      const isTurn = activeTurnTokenId !== null && tok.id === activeTurnTokenId;
      if (isTurn) {
        ctx.save();
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(cx, cy, radius + 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Bordo selezione / tipo
      ctx.lineWidth = selectedTokenId === tok.id || isTurn ? 3.5 : 2.5;
      ctx.strokeStyle =
        selectedTokenId === tok.id || isTurn
          ? '#fbbf24'
          : tok.hiddenFromPlayers
            ? '#f43f5e'
            : '#f8fafc';
      if (tok.hiddenFromPlayers) ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      if (!pImg) {
        ctx.fillStyle = '#090d16';
        ctx.font = `bold ${Math.max(12, Math.round(radius * 0.72))}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tok.label.slice(0, 2).toUpperCase(), cx, cy + 1);
      }

      // Barra HP
      const hpPct = Math.max(0, Math.min(1, tok.hp / Math.max(1, tok.maxHp)));
      const barW = size - 10;
      ctx.fillStyle = 'rgba(2, 6, 23, 0.85)';
      ctx.fillRect(px + 5, py + size - 8, barW, 5);
      ctx.fillStyle = hpPct > 0.5 ? '#10b981' : hpPct > 0.25 ? '#f59e0b' : '#ef4444';
      ctx.fillRect(px + 5, py + size - 8, barW * hpPct, 5);

      // Etichetta nome
      ctx.font = '600 10px system-ui, sans-serif';
      const labelW = ctx.measureText(tok.label).width + 8;
      ctx.fillStyle = 'rgba(2, 6, 23, 0.85)';
      ctx.fillRect(cx - labelW / 2, py - 2, labelW, 13);
      ctx.fillStyle = '#f1f5f9';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(tok.label, cx, py - 1);

      ctx.restore();
    }

    // 4. Fog of War
    if (fogEnabled) {
      const revealed = new Set(fogRevealed);
      ctx.fillStyle = role === 'dm' ? 'rgba(2, 6, 23, 0.52)' : 'rgba(2, 6, 23, 0.98)';
      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < rows; r++) {
          if (!revealed.has(`${c},${r}`)) {
            ctx.fillRect(c * CELL, r * CELL, CELL, CELL);
          }
        }
      }
    }

    // 5. Ruler overlay
    if (rulerStart && rulerEnd) {
      const sx = rulerStart.x * CELL + CELL / 2;
      const sy = rulerStart.y * CELL + CELL / 2;
      const ex = rulerEnd.x * CELL + CELL / 2;
      const ey = rulerEnd.y * CELL + CELL / 2;
      const cellsDist = Math.max(Math.abs(rulerEnd.x - rulerStart.x), Math.abs(rulerEnd.y - rulerStart.y));
      const meters = (cellsDist * 1.5).toFixed(1);
      const feet = cellsDist * 5;

      ctx.save();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      const text = t('map.rulerLabel', { cells: cellsDist, meters, feet });
      ctx.font = 'bold 12px system-ui, sans-serif';
      const tw = ctx.measureText(text).width + 14;
      const mx = (sx + ex) / 2;
      const my = (sy + ey) / 2;
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(mx - tw / 2, my - 12, tw, 22);
      ctx.strokeStyle = '#38bdf8';
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      ctx.strokeRect(mx - tw / 2, my - 12, tw, 22);
      ctx.fillStyle = '#bae6fd';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, mx, my - 1);
      ctx.restore();
    }

    // 5.5 AoE Overlay
    const activeAoe = aoeDraft ?? (aoeTemplate && (!location || aoeTemplate.locationId === location.id) ? aoeTemplate : null);
    if (activeAoe) {
      const ox = activeAoe.x * CELL + CELL / 2;
      const oy = activeAoe.y * CELL + CELL / 2;
      const tx = activeAoe.targetX * CELL + CELL / 2;
      const ty = activeAoe.targetY * CELL + CELL / 2;
      const radPx = activeAoe.radiusCells * CELL;

      ctx.save();
      ctx.fillStyle = 'rgba(249, 115, 22, 0.24)';
      ctx.strokeStyle = '#fb923c';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);

      if (activeAoe.shape === 'circle') {
        ctx.beginPath();
        ctx.arc(ox, oy, radPx, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (activeAoe.shape === 'cone') {
        const angle = Math.atan2(ty - oy, tx - ox);
        const halfSpread = 0.46; // ~53 gradi cono D&D 5e
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.arc(ox, oy, radPx, angle - halfSpread, angle + halfSpread);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        const angle = Math.atan2(ty - oy, tx - ox);
        const perpX = Math.cos(angle + Math.PI / 2) * (CELL * 0.5);
        const perpY = Math.sin(angle + Math.PI / 2) * (CELL * 0.5);
        const ex = ox + Math.cos(angle) * radPx;
        const ey = oy + Math.sin(angle) * radPx;
        ctx.beginPath();
        ctx.moveTo(ox + perpX, oy + perpY);
        ctx.lineTo(ex + perpX, ey + perpY);
        ctx.lineTo(ex - perpX, ey - perpY);
        ctx.lineTo(ox - perpX, oy - perpY);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      ctx.setLineDash([]);
      ctx.font = 'bold 11px system-ui, sans-serif';
      ctx.fillStyle = '#fed7aa';
      ctx.textAlign = 'center';
      ctx.fillText(activeAoe.label, ox, oy - 8);
      ctx.restore();
    }

    // 6. Ping pulse
    if (ping && (!location || ping.locationId === location.id) && Date.now() - ping.ts < 3500) {
      const px = ping.x * CELL + CELL / 2;
      const py = ping.y * CELL + CELL / 2;
      ctx.save();
      ctx.strokeStyle = ping.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(px, py, CELL * 0.65, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px, py, CELL * 0.3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }, [
    cols,
    rows,
    fogEnabled,
    fogRevealed,
    location,
    locationTokens,
    role,
    selectedTokenId,
    activeTurnTokenId,
    draggingTokenId,
    dragCell,
    rulerStart,
    rulerEnd,
    aoeTemplate,
    aoeDraft,
    ping,
    redrawTick,
    t,
  ]);

  const clampZoom = (z: number) => Math.max(minZoom, Math.min(2.2, Number(z.toFixed(2))));

  /** Midpoint (relative to the map viewport) and distance of the first two fingers. */
  const pinchGeometry = () => {
    const pts = [...touchPointers.current.values()];
    const rect = viewportRef.current?.getBoundingClientRect();
    if (pts.length < 2 || !rect) return null;
    const [a, b] = pts;
    return {
      midX: (a.x + b.x) / 2 - rect.left,
      midY: (a.y + b.y) / 2 - rect.top,
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    };
  };

  const startPinch = () => {
    const g = pinchGeometry();
    if (!g) return;
    pinchRef.current = { dist: g.dist, zoom, worldX: (g.midX - pan.x) / zoom, worldY: (g.midY - pan.y) / zoom };
    userAdjustedRef.current = true;
    // A second finger cancels whatever the first one started (token drag, ruler, AoE, fog, pan).
    setDraggingTokenId(null);
    setDragCell(null);
    setIsPanning(false);
    setIsPaintingFog(false);
    setRulerStart(null);
    setRulerEnd(null);
    setAoeDraft(null);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Buttons floating over the map (token inspector) keep their normal click.
    if ((e.target as HTMLElement).closest('button, input, select, a')) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (e.pointerType === 'touch') {
      touchPointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPointers.current.size >= 2) {
        startPinch();
        return;
      }
      if (pinchRef.current) return;
    }
    if (e.button === 2 || e.button === 1 || e.target !== canvasRef.current) {
      setIsPanning(true);
      panOrigin.current = { mx: e.clientX, my: e.clientY, px: pan.x, py: pan.y };
      return;
    }

    const cell = clientToCell(e.clientX, e.clientY);

    if (tool === 'ping') {
      onPing(cell.x, cell.y);
      return;
    }

    if (tool === 'ruler') {
      setRulerStart(cell);
      setRulerEnd(cell);
      return;
    }

    if (tool === 'aoe' && location) {
      const draft: MapAoeTemplate = {
        id: String(Date.now()),
        locationId: location.id,
        shape: aoeShape,
        x: cell.x,
        y: cell.y,
        targetX: cell.x + 2,
        targetY: cell.y,
        radiusCells: Math.max(1, aoeMeters / 1.5),
        color: '#f97316',
        label: translate(campaignLang, 'map.aoeLabel', {
          shape: translate(
            campaignLang,
            aoeShape === 'circle' ? 'map.aoeSphere' : aoeShape === 'cone' ? 'map.aoeCone' : 'map.aoeLine'
          ),
          meters: aoeMeters,
        }),
      };
      setAoeDraft(draft);
      return;
    }

    if (role === 'dm' && (tool === 'fog_reveal' || tool === 'fog_hide')) {
      setIsPaintingFog(true);
      paintFogAt(cell.x, cell.y, tool === 'fog_reveal');
      return;
    }

    // Trova token cliccato (dal più alto in z-order)
    const hit = [...locationTokens]
      .reverse()
      .find((t) => cell.x >= t.x && cell.x < t.x + t.sizeCells && cell.y >= t.y && cell.y < t.y + t.sizeCells);

    if (hit) {
      setSelectedTokenId(hit.id);
      if (canDragToken(hit)) {
        setDraggingTokenId(hit.id);
        setDragCell({ x: hit.x, y: hit.y });
      }
    } else {
      setSelectedTokenId(null);
      setIsPanning(true);
      panOrigin.current = { mx: e.clientX, my: e.clientY, px: pan.x, py: pan.y };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' && touchPointers.current.has(e.pointerId)) {
      touchPointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const p = pinchRef.current;
      if (p) {
        const g = pinchGeometry();
        if (g) {
          const nextZoom = clampZoom(p.zoom * (g.dist / p.dist));
          setZoom(nextZoom);
          setPan({ x: g.midX - p.worldX * nextZoom, y: g.midY - p.worldY * nextZoom });
        }
        return;
      }
    }
    if (isPanning) {
      userAdjustedRef.current = true;
      setPan({
        x: panOrigin.current.px + (e.clientX - panOrigin.current.mx),
        y: panOrigin.current.py + (e.clientY - panOrigin.current.my),
      });
      return;
    }
    const cell = clientToCell(e.clientX, e.clientY);
    if (draggingTokenId !== null) {
      setDragCell(cell);
    } else if (rulerStart) {
      setRulerEnd(cell);
    } else if (aoeDraft) {
      setAoeDraft({ ...aoeDraft, targetX: cell.x, targetY: cell.y });
    } else if (isPaintingFog && role === 'dm') {
      paintFogAt(cell.x, cell.y, tool === 'fog_reveal');
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') {
      touchPointers.current.delete(e.pointerId);
      if (pinchRef.current) {
        if (touchPointers.current.size === 0) pinchRef.current = null;
        return;
      }
    }
    if (draggingTokenId !== null && dragCell) {
      onMoveToken(draggingTokenId, dragCell.x, dragCell.y);
    }
    if (aoeDraft) {
      onUpdateAoe(aoeDraft);
      setAoeDraft(null);
    }
    setDraggingTokenId(null);
    setDragCell(null);
    setIsPanning(false);
    setIsPaintingFog(false);
    if (tool === 'ruler') {
      setTimeout(() => {
        setRulerStart(null);
        setRulerEnd(null);
      }, 1800);
    }
  };

  return (
    <div className="relative flex-1 flex flex-col overflow-hidden bg-slate-950">
      {/* Toolbar Mappa */}
      <div className="z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => setTool('move')}
            className={`rounded-lg px-2.5 py-1 font-semibold cursor-pointer pointer-coarse:min-h-11 pointer-coarse:px-3.5 ${
              tool === 'move' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' : 'bg-slate-950 text-slate-300 border border-slate-800'
            }`}
          >
            {t('map.toolMove')}
          </button>
          <button
            onClick={() => setTool('ruler')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold cursor-pointer pointer-coarse:min-h-11 pointer-coarse:px-3.5 ${
              tool === 'ruler' ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40' : 'bg-slate-950 text-slate-300 border border-slate-800'
            }`}
          >
            <Ruler className="h-3.5 w-3.5" /> {t('map.toolRuler')}
          </button>
          <button
            onClick={() => setTool('ping')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold cursor-pointer pointer-coarse:min-h-11 pointer-coarse:px-3.5 ${
              tool === 'ping' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' : 'bg-slate-950 text-slate-300 border border-slate-800'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" /> {t('map.toolPing')}
          </button>

          <button
            onClick={() => setTool('aoe')}
            className={`rounded-lg px-2.5 py-1 font-semibold cursor-pointer border pointer-coarse:min-h-11 pointer-coarse:px-3.5 ${
              tool === 'aoe'
                ? 'bg-orange-500/20 text-orange-300 border-orange-500/40'
                : 'bg-slate-950 text-slate-300 border-slate-800'
            }`}
          >
            {t('map.toolAoe')}
          </button>
          {tool === 'aoe' && (
            <>
              <select
                value={aoeShape}
                onChange={(e) => setAoeShape(e.target.value as 'circle' | 'cone' | 'line')}
                className="rounded-lg border border-slate-800 bg-slate-950 px-1.5 py-1 text-slate-200"
              >
                <option value="circle">{t('map.aoeSphere')}</option>
                <option value="cone">{t('map.aoeCone')}</option>
                <option value="line">{t('map.aoeLine')}</option>
              </select>
              <select
                value={aoeMeters}
                onChange={(e) => setAoeMeters(Number(e.target.value))}
                className="rounded-lg border border-slate-800 bg-slate-950 px-1.5 py-1 text-slate-200"
              >
                <option value={3}>3m</option>
                <option value={4.5}>{t('map.aoeMeters45')}</option>
                <option value={6}>6m</option>
                <option value={9}>9m</option>
              </select>
            </>
          )}
          {aoeTemplate && (
            <button
              onClick={() => onUpdateAoe(null)}
              className="rounded-lg border border-orange-500/40 bg-orange-950/30 px-2 py-1 text-orange-200 hover:bg-orange-900/40 cursor-pointer"
            >
              {t('map.clearAoe')}
            </button>
          )}

          {role === 'dm' && (
            <>
              <span className="mx-1 text-slate-700">|</span>
              <button
                onClick={() => onUpdateFog(!fogEnabled, fogRevealed)}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold cursor-pointer border ${
                  fogEnabled
                    ? 'bg-purple-500/20 text-purple-300 border-purple-500/50'
                    : 'bg-slate-950 text-slate-400 border-slate-800'
                }`}
                title={t('map.fogToggleTitle')}
              >
                <CloudFog className="h-3.5 w-3.5" /> {fogEnabled ? t('map.fogOn') : t('map.fogOff')}
              </button>
              <button
                onClick={() => setTool('fog_reveal')}
                className={`rounded-lg px-2 py-1 cursor-pointer border ${
                  tool === 'fog_reveal' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-slate-950 text-slate-300 border-slate-800'
                }`}
              >
                {t('map.fogReveal', { size: brushSize })}
              </button>
              <button
                onClick={() => setTool('fog_hide')}
                className={`rounded-lg px-2 py-1 cursor-pointer border ${
                  tool === 'fog_hide' ? 'bg-rose-500/20 text-rose-300 border-rose-500/40' : 'bg-slate-950 text-slate-300 border-slate-800'
                }`}
              >
                {t('map.fogHide')}
              </button>
              <button
                onClick={() => setBrushSize(brushSize === 3 ? 1 : 3)}
                className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                title={t('map.brushTitle')}
              >
                {t('map.brush', { size: brushSize })}
              </button>
              <button
                onClick={() => onUpdateFog(false, [])}
                className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-slate-400 hover:text-emerald-300 cursor-pointer"
                title={t('map.revealAllTitle')}
              >
                {t('map.revealAll')}
              </button>
              <button
                onClick={() => onUpdateFog(true, [])}
                className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-slate-400 hover:text-rose-300 cursor-pointer"
                title={t('map.coverAllTitle')}
              >
                {t('map.coverAll')}
              </button>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {role === 'dm' && (
            <>
              {!combatActive && (
                <button
                  onClick={onStartCombat}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 border border-amber-500/40 px-2.5 py-1 font-semibold text-amber-200 hover:bg-amber-500/30 cursor-pointer"
                  title={t('map.initiativeTitle')}
                >
                  <Swords className="h-3.5 w-3.5" /> {t('map.initiative')}
                </button>
              )}
              <button
                onClick={onBringParty}
                className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 font-semibold text-sky-200 hover:bg-sky-500/25 cursor-pointer"
                title={t('map.bringPartyTitle')}
              >
                <Users className="h-3.5 w-3.5" /> {t('map.bringParty')}
              </button>
              <button
                onClick={() => setShowMonsterForm((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg bg-rose-500/20 border border-rose-500/40 px-2.5 py-1 font-semibold text-rose-200 hover:bg-rose-500/30 cursor-pointer"
                title={t('map.addTokenTitle')}
              >
                <Plus className="h-3.5 w-3.5" /> {t('map.addTokenButton')}
              </button>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200 hover:border-slate-500 cursor-pointer"
                title={t('map.uploadTitle')}
              >
                <Upload className="h-3.5 w-3.5" /> {t('map.upload')}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onUploadMap(file);
                  e.target.value = '';
                }}
              />
              <button
                onClick={onGenerateMap}
                disabled={generatingMap}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 border border-amber-500/40 px-2.5 py-1 font-semibold text-amber-200 hover:bg-amber-500/30 cursor-pointer disabled:opacity-50"
              >
                {generatingMap ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}
                {t('map.fluxMap')}
              </button>
            </>
          )}

          {ownToken && (
            <button
              type="button"
              onClick={() => {
                userAdjustedRef.current = true;
                centerOnToken(ownToken, Math.max(zoom, READABLE_ZOOM));
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 font-semibold text-sky-200 hover:bg-sky-500/25 cursor-pointer pointer-coarse:min-h-11 pointer-coarse:px-3"
              title={t('map.centerOnMe')}
              aria-label={t('map.centerOnMe')}
            >
              <LocateFixed className="h-3.5 w-3.5 pointer-coarse:h-4 pointer-coarse:w-4" />
              <span className="max-sm:hidden">{t('map.centerOnMe')}</span>
            </button>
          )}
          <div className="flex items-center rounded-lg border border-slate-800 bg-slate-950">
            <button type="button" aria-label={t('map.zoomOut')} title={t('map.zoomOut')} onClick={() => { userAdjustedRef.current = true; setZoom((z) => Math.max(Math.min(0.5, minZoom), Number((z - 0.15).toFixed(2)))); }} className="px-2 py-1 text-slate-300 hover:text-white cursor-pointer pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:flex pointer-coarse:items-center pointer-coarse:justify-center">
              <Minus className="h-3 w-3 pointer-coarse:h-4 pointer-coarse:w-4" />
            </button>
            <span className="px-1.5 text-[11px] text-slate-400 pointer-coarse:text-xs">{Math.round(zoom * 100)}%</span>
            <button type="button" aria-label={t('map.zoomIn')} title={t('map.zoomIn')} onClick={() => { userAdjustedRef.current = true; setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2)))); }} className="px-2 py-1 text-slate-300 hover:text-white cursor-pointer pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:flex pointer-coarse:items-center pointer-coarse:justify-center">
              <Plus className="h-3 w-3 pointer-coarse:h-4 pointer-coarse:w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Form aggiunta Mostro / Token DM + Mini-Bestiario */}
      {role === 'dm' && showMonsterForm && (
        <div className="z-20 border-b border-slate-800 bg-slate-900 px-4 py-2.5 flex flex-wrap items-center gap-2 text-xs">
          <select
            defaultValue=""
            onChange={(e) => {
              const val = e.target.value;
              if (val.startsWith('pc:')) {
                const id = Number(val.slice('pc:'.length));
                const pc = characters.find((c) => c.id === id);
                if (pc) {
                  setMonsterLabel(pc.name);
                  setMonsterHp(pc.hp);
                  setMonsterAc(pc.ac);
                  setMonsterSize(1);
                  setMonsterColor('#38bdf8');
                  setMonsterHidden(false);
                  setTokenEntityType('pc');
                  setTokenEntityId(pc.id);
                  setTokenImageUrl(pc.referenceImagePath ?? null);
                }
                return;
              }
              if (val.startsWith('npc:')) {
                const id = Number(val.slice('npc:'.length));
                const npc = npcs.find((n) => n.id === id);
                if (npc) {
                  setMonsterLabel(npc.name);
                  setMonsterHp(18);
                  setMonsterAc(12);
                  setMonsterSize(1);
                  setMonsterColor('#10b981');
                  setMonsterHidden(false);
                  setTokenEntityType('npc');
                  setTokenEntityId(npc.id);
                  setTokenImageUrl(npc.referenceImagePath ?? null);
                }
                return;
              }
              if (val.startsWith('campaign:')) {
                const id = Number(val.slice('campaign:'.length));
                const cm = campaignMonsters.find((m) => m.id === id);
                if (cm) {
                  setMonsterLabel(cm.name);
                  setMonsterHp(cm.hp);
                  setMonsterAc(cm.ac);
                  setMonsterSize(cm.sizeCells);
                  setMonsterColor(cm.color || '#dc2626');
                  setTokenEntityType('monster');
                  setTokenEntityId(cm.id);
                  setTokenImageUrl(cm.imageUrl ?? null);
                }
                return;
              }
              const p = BESTIARY_PRESETS.find((b) => `preset:${b.name}` === val);
              if (p) {
                setMonsterLabel(t(p.labelKey));
                setMonsterHp(p.hp);
                setMonsterAc(p.ac);
                setMonsterSize(p.size);
                setMonsterColor(p.color);
                setTokenEntityType('monster');
                setTokenEntityId(null);
                setTokenImageUrl(null);
              }
            }}
            className="rounded-lg border border-amber-500/40 bg-slate-950 px-2 py-1 text-amber-200 max-w-[230px]"
          >
            <option value="">{t('map.choosePlaceholder')}</option>
            {characters.length > 0 && (
              <optgroup label={t('map.groupPlayers')}>
                {characters.map((pc) => (
                  <option key={`pc-${pc.id}`} value={`pc:${pc.id}`}>
                    {t('map.pcOption', { name: pc.name, hp: pc.hp, ac: pc.ac })}
                  </option>
                ))}
              </optgroup>
            )}
            {npcs.length > 0 && (
              <optgroup label={t('map.groupNpcs')}>
                {npcs.map((npc) => (
                  <option key={`npc-${npc.id}`} value={`npc:${npc.id}`}>
                    {t('map.npcOption', { name: npc.name })}
                    {npc.role ? ` (${npc.role})` : ''}
                  </option>
                ))}
              </optgroup>
            )}
            {campaignMonsters.length > 0 && (
              <optgroup label={t('map.groupCampaignBestiary')}>
                {campaignMonsters.map((m) => (
                  <option key={`cm-${m.id}`} value={`campaign:${m.id}`}>
                    ★ {t('map.statsOption', { name: m.name, hp: m.hp, ac: m.ac })}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label={t('map.groupPresets')}>
              {BESTIARY_PRESETS.map((b) => (
                <option key={b.name} value={`preset:${b.name}`}>
                  {t('map.statsOption', { name: t(b.labelKey), hp: b.hp, ac: b.ac })}
                </option>
              ))}
            </optgroup>
          </select>
          <input
            value={monsterLabel}
            onChange={(e) => setMonsterLabel(e.target.value)}
            placeholder={t('map.tokenNamePlaceholder')}
            className="w-28 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-100"
          />
          <label className="flex items-center gap-1 text-slate-400">
            HP
            <input
              type="number"
              value={monsterHp}
              onChange={(e) => setMonsterHp(Number(e.target.value))}
              className="w-14 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
            />
          </label>
          <label className="flex items-center gap-1 text-slate-400">
            {t('map.ac')}
            <input
              type="number"
              value={monsterAc}
              onChange={(e) => setMonsterAc(Number(e.target.value))}
              className="w-14 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
            />
          </label>
          <select
            value={monsterSize}
            onChange={(e) => setMonsterSize(Number(e.target.value))}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
          >
            <option value={1}>{t('map.sizeMedium')}</option>
            <option value={2}>{t('map.sizeLarge')}</option>
            <option value={3}>{t('map.sizeHuge')}</option>
          </select>
          <input
            type="color"
            value={monsterColor}
            onChange={(e) => setMonsterColor(e.target.value)}
            className="h-7 w-9 rounded border border-slate-700 bg-slate-950 cursor-pointer"
          />
          <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={monsterHidden}
              onChange={(e) => setMonsterHidden(e.target.checked)}
              className="accent-rose-500"
            />
            {t('map.hidden')}
          </label>
          {combatActive && (
            <label className="flex items-center gap-1.5 text-amber-200 cursor-pointer">
              <input
                type="checkbox"
                checked={monsterAddCombat}
                onChange={(e) => setMonsterAddCombat(e.target.checked)}
                className="accent-amber-500"
              />
              {t('map.inInitiative')}
            </label>
          )}
          <button
            onClick={() => {
              if (!monsterLabel.trim()) return;
              onCreateToken({
                label: monsterLabel.trim(),
                hp: monsterHp,
                ac: monsterAc,
                sizeCells: monsterSize,
                color: monsterColor,
                hiddenFromPlayers: monsterHidden,
                addToCombat: monsterAddCombat,
                entityType: tokenEntityType,
                entityId: tokenEntityId,
                imageUrl: tokenImageUrl,
              });
              setTokenEntityType('monster');
              setTokenEntityId(null);
              setTokenImageUrl(null);
              setShowMonsterForm(false);
            }}
            className="rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-1 font-semibold text-white cursor-pointer"
          >
            {t('map.add')}
          </button>
          <span className="ml-auto flex items-center gap-1.5 text-[11px] text-slate-400">
            {t('map.grid')}
            <button onClick={() => onUpdateGrid(cols + 2, rows + 1)} className="rounded bg-slate-800 px-1.5 py-0.5 hover:bg-slate-700 cursor-pointer">+2</button>
            <span>{cols}x{rows}</span>
            <button onClick={() => onUpdateGrid(Math.max(10, cols - 2), Math.max(8, rows - 1))} className="rounded bg-slate-800 px-1.5 py-0.5 hover:bg-slate-700 cursor-pointer">-2</button>
          </span>
        </div>
      )}

      {/* Viewport Canvas */}
      <div
        ref={viewportRef}
        className="map-touch-surface relative flex-1 overflow-hidden bg-slate-950 select-none"
        onWheel={(e) => {
          const delta = e.deltaY < 0 ? 0.08 : -0.08;
          userAdjustedRef.current = true;
          setZoom((z) => Math.max(minZoom, Math.min(2.2, Number((z + delta).toFixed(2)))));
        }}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
          }}
          className="inline-block"
        >
          <canvas
            ref={canvasRef}
            width={cols * CELL}
            height={rows * CELL}
            className="rounded-lg shadow-2xl border border-slate-800 cursor-crosshair"
          />
        </div>

        {/* Inspector Token Selezionato (DM) */}
        {role === 'dm' && selectedToken && (
          <div className="absolute bottom-3 left-3 z-20 flex items-center gap-2.5 rounded-xl border border-slate-700 bg-slate-900/95 backdrop-blur px-3.5 py-2 text-xs shadow-xl">
            <span className="font-bold text-slate-100">{selectedToken.label}</span>
            <span className="text-emerald-400 font-mono">
              {selectedToken.hp}/{selectedToken.maxHp} HP
            </span>
            <div className="flex items-center gap-1">
              {[-5, -1, 1, 5].map((d) => (
                <button
                  key={d}
                  onClick={() => onUpdateToken(selectedToken.id, { hp: selectedToken.hp + d })}
                  className={`rounded px-1.5 py-0.5 font-semibold cursor-pointer ${
                    d < 0 ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30' : 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                  }`}
                >
                  {d > 0 ? `+${d}` : d}
                </button>
              ))}
            </div>
            <button
              onClick={() =>
                onUpdateToken(selectedToken.id, { hiddenFromPlayers: !selectedToken.hiddenFromPlayers })
              }
              className="rounded bg-slate-800 p-1 text-slate-300 hover:text-amber-300 cursor-pointer"
              title={selectedToken.hiddenFromPlayers ? t('map.showToPlayers') : t('map.hideFromPlayers')}
            >
              {selectedToken.hiddenFromPlayers ? <EyeOff className="h-3.5 w-3.5 text-rose-400" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
            <button
              onClick={() => {
                onDeleteToken(selectedToken.id);
                setSelectedTokenId(null);
              }}
              className="rounded bg-slate-800 p-1 text-rose-400 hover:bg-rose-950 cursor-pointer"
              title={t('map.removeTokenTitle')}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Nota aiuto rapida */}
        {showHelpHint && <div className="pointer-events-none absolute bottom-3 right-3 max-w-[calc(100%-1.5rem)] rounded-lg bg-slate-950/75 border border-slate-800 px-2.5 py-1 text-[10px] text-slate-400 flex items-center gap-1.5">
          <Sparkles className="h-3 w-3 text-amber-400 shrink-0" /> {isCoarsePointer ? t('map.helpHintTouch') : t('map.helpHint')}
        </div>}
      </div>
    </div>
  );
};

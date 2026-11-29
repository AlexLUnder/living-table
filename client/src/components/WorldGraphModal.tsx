import React, { useMemo, useState } from 'react';
import { GitBranch, Trash2, X } from 'lucide-react';
import type { CampaignSnapshot, Role } from '../types';

interface WorldGraphModalProps {
  snapshot: CampaignSnapshot;
  role: Role;
  onDeleteRelation?: (relationId: number) => void;
  onClose: () => void;
}

interface GraphNode {
  id: string;
  kind: 'pc' | 'npc' | 'thread';
  label: string;
  sublabel: string;
  x: number;
  y: number;
  color: string;
  details: string[];
}

export const WorldGraphModal: React.FC<WorldGraphModalProps> = ({
  snapshot,
  role,
  onDeleteRelation,
  onClose,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { nodes, edges } = useMemo(() => {
    const outNodes: GraphNode[] = [];
    const outEdges: Array<{ from: GraphNode; to: GraphNode; label: string; color: string; dashed?: boolean }> = [];

    const pcs = snapshot.characters;
    const npcs = snapshot.npcs;
    const threads = snapshot.plotThreads.filter((t) => t.status === 'active');

    pcs.forEach((pc, i) => {
      const y = 130 + (i + 0.5) * (340 / Math.max(1, pcs.length));
      outNodes.push({
        id: `pc-${pc.id}`,
        kind: 'pc',
        label: pc.name.split(' ')[0],
        sublabel: `${pc.charClass}`,
        x: 190,
        y,
        color: '#38bdf8',
        details: [
          `${pc.race} • ${pc.charClass} Lv.${pc.level}`,
          `Legame: ${pc.bonds}`,
          `Difetto: ${pc.flaws}`,
          ...(pc.oaths ? [`Giuramento: ${pc.oaths}`] : []),
        ],
      });
    });

    npcs.forEach((npc, i) => {
      const y = 120 + (i + 0.5) * (360 / Math.max(1, npcs.length));
      outNodes.push({
        id: `npc-${npc.id}`,
        kind: 'npc',
        label: npc.name.split(' ')[0],
        sublabel: npc.role,
        x: 690,
        y,
        color: '#10b981',
        details: [
          `Ruolo: ${npc.role} (${npc.status})`,
          `Personalità: ${npc.personality}`,
          `Obiettivi: ${npc.goals}`,
          ...(role === 'dm' && npc.secrets ? [`Segreto DM: ${npc.secrets}`] : []),
        ],
      });
    });

    threads.forEach((th, i) => {
      const x = 160 + (i + 0.5) * (560 / Math.max(1, threads.length));
      const y = i % 2 === 0 ? 70 : 520;
      outNodes.push({
        id: `thread-${th.id}`,
        kind: 'thread',
        label: th.title.slice(0, 26) + (th.title.length > 26 ? '…' : ''),
        sublabel: `Urgenza ${th.urgency}/5`,
        x,
        y,
        color: '#f59e0b',
        details: [th.title, th.description, `Entità: ${th.linkedEntities.join(', ')}`],
      });
    });

    // Archi attitudine PG <-> NPC
    for (const npc of npcs) {
      const npcNode = outNodes.find((n) => n.id === `npc-${npc.id}`);
      if (!npcNode) continue;
      for (const pc of pcs) {
        const pcNode = outNodes.find((n) => n.id === `pc-${pc.id}`);
        if (!pcNode) continue;
        const score = npc.attitudeByPc[String(pc.id)] ?? 0;
        if (score !== 0) {
          outEdges.push({
            from: pcNode,
            to: npcNode,
            label: score > 0 ? `+${score}` : String(score),
            color: score > 0 ? '#34d399' : '#f43f5e',
          });
        }
      }
    }

    // Archi PlotThread <-> entità nominate
    for (const th of threads) {
      const thNode = outNodes.find((n) => n.id === `thread-${th.id}`);
      if (!thNode) continue;
      for (const ent of th.linkedEntities) {
        const target = outNodes.find(
          (n) => n.kind !== 'thread' && ent.toLowerCase().includes(n.label.toLowerCase())
        );
        if (target) {
          outEdges.push({
            from: thNode,
            to: target,
            label: '',
            color: 'rgba(245, 158, 11, 0.55)',
            dashed: true,
          });
        }
      }
    }

    // Archi EntityRelation (DM o relazioni pubbliche)
    for (const rel of snapshot.entityRelations ?? []) {
      const fromNode = outNodes.find(
        (n) => n.kind !== 'thread' && n.label.toLowerCase().includes(rel.sourceName.toLowerCase())
      ) ?? outNodes.find(
        (n) => n.kind !== 'thread' && rel.sourceName.toLowerCase().includes(n.label.toLowerCase())
      );
      const toNode = outNodes.find(
        (n) => n.kind !== 'thread' && n.label.toLowerCase().includes(rel.targetName.toLowerCase())
      ) ?? outNodes.find(
        (n) => n.kind !== 'thread' && rel.targetName.toLowerCase().includes(n.label.toLowerCase())
      );
      if (!fromNode || !toNode || fromNode.id === toNode.id) continue;
      const color =
        rel.relationType === 'nemico' || rel.relationType === 'rivale'
          ? 'rgba(244, 63, 94, 0.78)'
          : rel.relationType === 'segreto' || rel.relationType === 'debito'
            ? 'rgba(168, 85, 247, 0.78)'
            : 'rgba(52, 211, 153, 0.72)';
      outEdges.push({
        from: fromNode,
        to: toNode,
        label: rel.relationType,
        color,
        dashed: Boolean(rel.secretDm),
      });
    }

    return { nodes: outNodes, edges: outEdges };
  }, [snapshot, role]);

  const selected = nodes.find((n) => n.id === selectedId) ?? nodes[0] ?? null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="grimoire-panel w-full max-w-5xl h-[82vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden animate-fade-slide">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-amber-400" />
            <h2 className="font-display text-base font-bold text-slate-100">
              World Graph &amp; Relazioni — {snapshot.campaign.title}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Graph SVG */}
          <div className="flex-1 bg-[#070a12] relative overflow-hidden">
            <svg viewBox="0 0 880 590" className="w-full h-full">
              {edges.map((e, i) => {
                const dim = selected && e.from.id !== selected.id && e.to.id !== selected.id;
                const mx = (e.from.x + e.to.x) / 2;
                const my = (e.from.y + e.to.y) / 2;
                return (
                  <g key={i} opacity={dim ? 0.2 : 0.9}>
                    <line
                      x1={e.from.x}
                      y1={e.from.y}
                      x2={e.to.x}
                      y2={e.to.y}
                      stroke={e.color}
                      strokeWidth={e.dashed ? 1.5 : 2}
                      strokeDasharray={e.dashed ? '5 5' : undefined}
                    />
                    {e.label && (
                      <g>
                        <rect x={mx - 15} y={my - 9} width={30} height={18} rx={5} fill="#090d16" stroke={e.color} strokeWidth={1} />
                        <text x={mx} y={my + 4} textAnchor="middle" fontSize="10" fill={e.color} fontWeight="bold">
                          {e.label}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {nodes.map((n) => {
                const isSel = selected?.id === n.id;
                return (
                  <g
                    key={n.id}
                    onClick={() => setSelectedId(n.id)}
                    className="cursor-pointer"
                  >
                    {n.kind === 'thread' ? (
                      <rect
                        x={n.x - 95}
                        y={n.y - 22}
                        width={190}
                        height={44}
                        rx={10}
                        fill="#111623"
                        stroke={isSel ? '#fef08a' : n.color}
                        strokeWidth={isSel ? 2.5 : 1.5}
                      />
                    ) : (
                      <circle
                        cx={n.x}
                        cy={n.y}
                        r={32}
                        fill="#111623"
                        stroke={isSel ? '#fef08a' : n.color}
                        strokeWidth={isSel ? 3 : 2}
                      />
                    )}
                    <text
                      x={n.x}
                      y={n.kind === 'thread' ? n.y - 2 : n.y + 3}
                      textAnchor="middle"
                      fontSize="12"
                      fontWeight="bold"
                      fill="#f8fafc"
                    >
                      {n.label}
                    </text>
                    <text
                      x={n.x}
                      y={n.kind === 'thread' ? n.y + 13 : n.y + 46}
                      textAnchor="middle"
                      fontSize="10"
                      fill="#94a3b8"
                    >
                      {n.sublabel.slice(0, 24)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Detail Inspector */}
          <div className="w-72 border-l border-slate-800 bg-slate-950/85 p-4 overflow-y-auto space-y-3 text-xs">
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              Dettagli Nodo
            </div>
            {selected ? (
              <>
                <div className="font-display text-base font-bold text-amber-300">{selected.label}</div>
                <div className="text-slate-400">{selected.sublabel}</div>
                <div className="space-y-2 pt-2 border-t border-slate-800">
                  {selected.details.map((d, i) => (
                    <p key={i} className="text-slate-200 leading-relaxed grimoire-card rounded-lg p-2.5">
                      {d}
                    </p>
                  ))}
                </div>
              </>
            ) : (
              <p className="text-slate-500">Clicca un nodo sul grafo per ispezionarne i dettagli.</p>
            )}

            {role === 'dm' && snapshot.entityRelations.length > 0 && (
              <div className="space-y-2 pt-3 border-t border-slate-800">
                <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                  Correlazioni ({snapshot.entityRelations.length})
                </div>
                <div className="space-y-1.5">
                  {snapshot.entityRelations.map((rel) => (
                    <div
                      key={rel.id}
                      className="rounded-lg border border-slate-800 bg-slate-900/70 p-2 flex items-start justify-between gap-1.5"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-100 truncate">
                          {rel.sourceName} ↔ {rel.targetName}
                        </div>
                        <div className="flex items-center gap-1 mt-0.5 text-[10px] text-slate-400">
                          <span>{rel.relationType}</span>
                          {rel.secretDm && (
                            <span className="rounded bg-purple-500/20 px-1 text-purple-300 font-semibold">
                              DM
                            </span>
                          )}
                        </div>
                      </div>
                      {onDeleteRelation && (
                        <button
                          type="button"
                          onClick={() => onDeleteRelation(rel.id)}
                          className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400 cursor-pointer shrink-0"
                          title="Elimina correlazione"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

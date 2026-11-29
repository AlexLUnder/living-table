import type { Socket } from 'socket.io';
import { z } from 'zod';

// Schemi dei payload Socket.IO: ricavati dai punti di emit in client/src.
// Un payload non valido viene ignorato (con una riga di log), mai lanciato.

const id = z.number().int().positive();
const num = z.number();
const roleEnum = z.enum(['dm', 'player', 'tv']);

export const roomJoinSchema = z.object({
  campaignId: id,
  role: z.string().optional(),
  characterId: id.nullish(),
  displayName: z.string().optional(),
});

export const chatSendSchema = z.object({
  campaignId: id,
  // Mittente: deciso dal server in base alla sessione (senderName usato solo dal DM).
  senderName: z.string().optional(),
  senderRole: roleEnum.optional(),
  characterId: id.nullish(),
  content: z.string(),
  source: z.enum(['chat', 'voice']).optional(),
});

export const voiceSpeakingSchema = z.object({
  campaignId: id,
  characterId: id.nullable().optional(),
  speaking: z.boolean(),
  displayName: z.string().optional(),
});

export const audioDmOverrideSchema = z.object({
  campaignId: id,
  mode: z.enum(['auto', 'suggest', 'manual']).optional(),
  music: z.string().optional(),
  ambience: z.string().optional(),
  secondaryAmbience: z.string().optional(),
  sfx: z.string().optional(),
});

export const audioSpatialSendSchema = z.object({
  id: z.string().optional(),
  campaignId: id,
  kind: z.enum(['sfx', 'ambience_burst', 'tts']).default('sfx'),
  sfx: z.string().optional(),
  ambience: z.string().optional(),
  durationMs: num.optional(),
  ttsText: z.string().optional(),
  speakerName: z.string().optional(),
  voiceId: z.string().optional(),
  targetCharacterIds: z.array(id).default([]),
  playOnTv: z.boolean().default(false),
  tvVolume: num.min(0).max(1).default(0.25),
  targetVolume: num.min(0).max(1).default(1),
  pan: num.min(-1).max(1).optional(),
  label: z.string().optional(),
});

const tvOverlaySchema = z.object({
  kind: z.enum(['image', 'entity', 'handout']).catch('image'),
  title: z.string().default('Proiezione'),
  subtitle: z.string().optional(),
  description: z.string().optional(),
  imageUrl: z.string().optional(),
  ts: num.optional(),
});

export const tvOverlaySetSchema = z.object({
  campaignId: id,
  overlay: tvOverlaySchema.nullable(),
});

export const campaignOnlySchema = z.object({ campaignId: id });

export const tensionSetSchema = z.object({ campaignId: id, tension: num });

export const stageModeSchema = z.object({ campaignId: id, stageMode: z.enum(['scene', 'map']) });

export const tokenMoveSchema = z.object({ campaignId: id, tokenId: id, x: num, y: num });

export const fogUpdateSchema = z.object({
  campaignId: id,
  locationId: id,
  fogEnabled: z.boolean(),
  fogRevealed: z.array(z.string()),
});

export const mapPingSchema = z.object({
  campaignId: id,
  locationId: id,
  x: num,
  y: num,
  color: z.string().optional(),
  senderName: z.string().optional(),
});

const aoeSchema = z.object({
  id: z.string(),
  locationId: id,
  shape: z.enum(['circle', 'cone', 'line']),
  x: num,
  y: num,
  targetX: num,
  targetY: num,
  radiusCells: num,
  color: z.string(),
  label: z.string(),
});

export const aoeUpdateSchema = z.object({ campaignId: id, aoe: aoeSchema.nullable() });

export const playWhisperSchema = z.object({
  campaignId: id,
  title: z.string(),
  description: z.string(),
  sfx: z.string().nullish(),
});

export const recapPresentSchema = z.object({ campaignId: id, recap: z.unknown() });

function reportSocketError(socket: Socket, event: string, err: unknown): void {
  console.error(`[Socket] Errore nel gestore '${event}':`, err);
  socket.emit('server:error', { event, error: 'Internal server error' });
}

/** Esegue un gestore (sync o async) catturando eccezioni e promise rifiutate. */
export function runSocketHandler(socket: Socket, event: string, fn: () => unknown): void {
  try {
    const out = fn();
    if (out instanceof Promise) {
      out.catch((err: unknown) => reportSocketError(socket, event, err));
    }
  } catch (err) {
    reportSocketError(socket, event, err);
  }
}

/** Registra un gestore Socket.IO con validazione zod del payload e cattura degli errori. */
export function onSocket<S extends z.ZodType>(
  socket: Socket,
  event: string,
  schema: S,
  handler: (payload: z.output<S>) => unknown
): void {
  socket.on(event, (raw: unknown) => {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      console.warn(`[Socket] Payload non valido per '${event}' da ${socket.id}: ignorato`);
      return;
    }
    runSocketHandler(socket, event, () => handler(parsed.data));
  });
}

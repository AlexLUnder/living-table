export interface MicCandidate {
  campaignId: number;
  deviceId: string;
  speakerName: string;
  characterId: number | null;
  startedAt: number;
  endedAt: number;
  rmsDb: number;
  peakDb: number;
}

export interface MicArbitrationResult {
  accepted: boolean;
  winnerDeviceId: string;
  winnerSpeaker: string;
  candidateCount: number;
}

interface PendingGroupEntry {
  candidate: MicCandidate;
  score: number;
  arrivalIndex: number;
  resolve: (result: MicArbitrationResult) => void;
}

interface ArbitrationGroup {
  id: number;
  campaignId: number;
  minStart: number;
  maxEnd: number;
  entries: PendingGroupEntry[];
  timer: ReturnType<typeof setTimeout>;
}

interface RecentTranscriptEntry {
  deviceId: string;
  speakerName: string;
  normalized: string;
  tokens: Set<string>;
  rmsDb: number;
  ts: number;
}

function normalizeTranscript(text: string): { normalized: string; tokens: Set<string> } {
  const normalized = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = new Set(normalized.split(' ').filter((w) => w.length >= 2));
  return { normalized, tokens };
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const t of a) {
    if (b.has(t)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union > 0 ? intersection / union : 0;
}

/**
 * Arbitro multi-microfono per la modalità "In Presenza".
 * Evita trascrizioni duplicate quando più smartphone/laptop sullo stesso tavolo
 * raccolgono simultaneamente la voce dello stesso giocatore, eleggendo il device
 * con livello dB più alto (Google Meet-style active speaker election).
 */
export class InPersonMicArbiter {
  private nextGroupId = 1;
  private arrivalSeq = 0;
  private activeGroups = new Map<number, ArbitrationGroup[]>();
  private recentTranscripts = new Map<number, RecentTranscriptEntry[]>();

  arbitrate(candidate: MicCandidate, windowMs = 550): Promise<MicArbitrationResult> {
    const now = Date.now();
    const safeStart = Number.isFinite(candidate.startedAt) && candidate.startedAt > 0 ? candidate.startedAt : now - 500;
    const safeEnd =
      Number.isFinite(candidate.endedAt) && candidate.endedAt >= safeStart ? candidate.endedAt : now;
    const safeRms = Number.isFinite(candidate.rmsDb) ? candidate.rmsDb : -60;
    const safePeak = Number.isFinite(candidate.peakDb) ? candidate.peakDb : safeRms;

    const cleanCandidate: MicCandidate = {
      ...candidate,
      startedAt: safeStart,
      endedAt: safeEnd,
      rmsDb: safeRms,
      peakDb: safePeak,
    };

    const score = safeRms * 0.7 + safePeak * 0.3;
    const arrivalIndex = ++this.arrivalSeq;

    return new Promise<MicArbitrationResult>((resolve) => {
      const groups = this.activeGroups.get(cleanCandidate.campaignId) ?? [];
      let matched = groups.find(
        (g) => safeStart <= g.maxEnd + 650 && safeEnd >= g.minStart - 650
      );

      if (matched) {
        matched.minStart = Math.min(matched.minStart, safeStart);
        matched.maxEnd = Math.max(matched.maxEnd, safeEnd);
        matched.entries.push({ candidate: cleanCandidate, score, arrivalIndex, resolve });
        return;
      }

      const groupId = this.nextGroupId++;
      const newGroup: ArbitrationGroup = {
        id: groupId,
        campaignId: cleanCandidate.campaignId,
        minStart: safeStart,
        maxEnd: safeEnd,
        entries: [{ candidate: cleanCandidate, score, arrivalIndex, resolve }],
        timer: setTimeout(() => {
          this.flushGroup(cleanCandidate.campaignId, groupId);
        }, Math.max(10, windowMs)),
      };

      groups.push(newGroup);
      this.activeGroups.set(cleanCandidate.campaignId, groups);
    });
  }

  private flushGroup(campaignId: number, groupId: number): void {
    const groups = this.activeGroups.get(campaignId) ?? [];
    const idx = groups.findIndex((g) => g.id === groupId);
    if (idx < 0) return;

    const [group] = groups.splice(idx, 1);
    if (groups.length === 0) {
      this.activeGroups.delete(campaignId);
    } else {
      this.activeGroups.set(campaignId, groups);
    }

    if (group.entries.length === 0) return;

    let winner = group.entries[0];
    for (let i = 1; i < group.entries.length; i++) {
      const cur = group.entries[i];
      if (
        cur.score > winner.score ||
        (cur.score === winner.score && cur.arrivalIndex < winner.arrivalIndex)
      ) {
        winner = cur;
      }
    }

    const candidateCount = group.entries.length;
    for (const entry of group.entries) {
      entry.resolve({
        accepted: entry === winner,
        winnerDeviceId: winner.candidate.deviceId,
        winnerSpeaker: winner.candidate.speakerName,
        candidateCount,
      });
    }
  }

  shouldSuppressDuplicateTranscript(
    campaignId: number,
    text: string,
    deviceId: string,
    rmsDb: number,
    now = Date.now(),
    speakerName = ''
  ): boolean {
    const { normalized, tokens } = normalizeTranscript(text);
    if (!normalized) return false;

    const list = (this.recentTranscripts.get(campaignId) ?? []).filter(
      (item) => now - item.ts <= 3500
    );

    const isDup = list.some((prev) => {
      if (prev.deviceId === deviceId) return false;
      if (prev.normalized === normalized) return true;
      if (
        normalized.length >= 12 &&
        prev.normalized.length >= 12 &&
        (prev.normalized.includes(normalized) || normalized.includes(prev.normalized))
      ) {
        return true;
      }
      return jaccardSimilarity(prev.tokens, tokens) >= 0.7;
    });

    if (isDup) {
      this.recentTranscripts.set(campaignId, list);
      return true;
    }

    list.push({ deviceId, speakerName, normalized, tokens, rmsDb, ts: now });
    this.recentTranscripts.set(campaignId, list.slice(-10));
    return false;
  }

  /** Dimentica le trascrizioni recenti della campagna (cancellazione della cronologia). */
  clearCampaign(campaignId: number): void {
    this.recentTranscripts.delete(campaignId);
  }
}

export const inPersonMicArbiter = new InPersonMicArbiter();

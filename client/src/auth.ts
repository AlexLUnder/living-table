// Client side of the table sessions. The session itself lives in an HttpOnly cookie set by the
// server: nothing is stored in localStorage and every call stays same-origin.

export type SessionRole = 'dm' | 'player' | 'tv';

export interface AuthSession {
  role: SessionRole;
  campaignId: number | null;
  characterId: number | null;
  dmUnlocked: number[];
  expiresAt: number;
}

export interface AuthState {
  session: AuthSession | null;
  /** How a DM session can be opened from this browser. */
  dmLogin: 'pin' | 'loopback' | 'disabled';
}

export type AuthResult =
  | { ok: true; session: AuthSession | null }
  | { ok: false; status: number; code?: string; error: string; retryAfter?: number };

async function postJson(url: string, body: unknown): Promise<AuthResult> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      session?: AuthSession;
      error?: string;
      code?: string;
      retryAfter?: number;
    };
    if (res.ok && data.ok !== false) return { ok: true, session: data.session ?? null };
    const retryAfter = Number(data.retryAfter ?? res.headers.get('retry-after') ?? 0) || undefined;
    return { ok: false, status: res.status, code: data.code, error: data.error ?? '', retryAfter };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function fetchAuthState(): Promise<AuthState> {
  try {
    const res = await fetch('/api/auth/me');
    if (res.ok) return (await res.json()) as AuthState;
  } catch {
    // Server unreachable: treated as "no session".
  }
  return { session: null, dmLogin: 'disabled' };
}

export function loginDm(pin: string): Promise<AuthResult> {
  return postJson('/api/auth/dm', { pin });
}

export function joinTable(
  campaignId: number,
  role: 'player' | 'tv',
  characterId: number | null,
  joinCode: string
): Promise<AuthResult> {
  return postJson('/api/auth/join', {
    campaignId,
    role,
    joinCode,
    ...(characterId !== null ? { characterId } : {}),
  });
}

/** Unlocks a campaign that has its own DM PIN (DM session required). */
export function verifyCampaignPin(campaignId: number, pin: string): Promise<AuthResult> {
  return postJson(`/api/campaigns/${campaignId}/verify-dm`, { pin });
}

export async function logout(): Promise<void> {
  await postJson('/api/auth/logout', {});
}

/** True if this session can enter the campaign without a join code. */
export function hasTableAccess(session: AuthSession | null | undefined, campaignId: number): boolean {
  if (!session) return false;
  return session.role === 'dm' || session.campaignId === campaignId;
}

/**
 * Calls `onUnauthorized` whenever an API call (other than the auth endpoints) answers 401.
 * Returns a function that removes the hook.
 */
export function installUnauthorizedHandler(onUnauthorized: () => void): () => void {
  const original = window.fetch.bind(window);
  const wrapped: typeof window.fetch = async (input, init) => {
    const res = await original(input, init);
    if (res.status === 401) {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const path = new URL(raw, window.location.href).pathname;
      if (path.startsWith('/api/') && !path.startsWith('/api/auth/')) onUnauthorized();
    }
    return res;
  };
  window.fetch = wrapped;
  return () => {
    if (window.fetch === wrapped) window.fetch = original;
  };
}

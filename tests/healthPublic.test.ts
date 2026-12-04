import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { getFirstCampaignId, getJoinCode, joinTable, loginDmLoopback, requestFrom, startServer, type TestServer } from './helpers.ts';

// GET /api/health is public (Lobby): model names, models of other programs and the SSH host only for the DM.
const CLOSED = 'http://127.0.0.1:9';
const FAST = 'secret-fast-model:4b';
const HEAVY_SERVER = 'secret-heavy-server-model';
const HEAVY_OLLAMA = 'secret-heavy-ollama:27b';
const SSH_HOST = 'gpu-ssh-host.invalid';
const SECRETS = [FAST, HEAVY_SERVER, HEAVY_OLLAMA, SSH_HOST];

interface Health {
  localOllama: { label: string; detail: string };
  gpuNodeOllama: { label: string; detail: string };
  gpuNodeFlux: { label: string; detail: string };
  queue: { gpuNodeExternalModels: string[]; localExternalModels: string[] };
}

const BASE_ENV = {
  AI_MODE: 'local',
  OLLAMA_FAST_MODEL: FAST,
  OLLAMA_HEAVY_MODEL: HEAVY_OLLAMA,
  VISUAL_ADAPTER: 'ssh',
  FLUX_SSH_HOST: SSH_HOST,
};

for (const provider of ['openai', 'ollama'] as const) {
  describe(`GET /api/health without the DM session (HEAVY_LLM_PROVIDER=${provider})`, () => {
    let srv: TestServer;
    let dm: string;
    let player: string;
    const heavyModel = provider === 'openai' ? HEAVY_SERVER : HEAVY_OLLAMA;

    before(async () => {
      srv = await startServer(
        provider === 'openai'
          ? { ...BASE_ENV, HEAVY_LLM_PROVIDER: 'openai', HEAVY_LLM_BASE_URL: `${CLOSED}/v1`, HEAVY_LLM_MODEL: HEAVY_SERVER }
          : BASE_ENV
      );
      dm = await loginDmLoopback(srv.baseUrl);
      const campaignId = await getFirstCampaignId(srv.baseUrl);
      const joinCode = await getJoinCode(srv.baseUrl, dm, campaignId);
      const pcs = (await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm })).body as {
        characters: Array<{ id: number }>;
      };
      player = await joinTable(srv.baseUrl, { campaignId, joinCode, role: 'player', characterId: pcs.characters[0].id });
    });
    after(async () => {
      await srv?.stop();
    });

    test('anonymous and players: generic labels, no model names or SSH host', async () => {
      for (const cookie of [undefined, player]) {
        for (const lang of ['en', 'it']) {
          const res = await requestFrom(srv.baseUrl, '/api/health', { cookie, headers: { 'Accept-Language': lang } });
          assert.equal(res.status, 200);
          const text = JSON.stringify(res.body);
          for (const secret of SECRETS) assert.ok(!text.includes(secret), `${secret} in ${text}`);
          const health = res.body as unknown as Health;
          assert.equal(health.gpuNodeOllama.label, lang === 'it' ? 'LLM nodo GPU' : 'GPU node LLM');
          assert.equal(health.localOllama.label, lang === 'it' ? 'LLM locale' : 'Local LLM');
          assert.deepEqual(health.queue.gpuNodeExternalModels, []);
          assert.deepEqual(health.queue.localExternalModels, []);
        }
      }
    });

    test('the DM still sees the model names', async () => {
      const res = await requestFrom(srv.baseUrl, '/api/health', { cookie: dm });
      assert.equal(res.status, 200);
      const health = res.body as unknown as Health;
      assert.ok(health.gpuNodeOllama.label.includes(heavyModel), health.gpuNodeOllama.label);
      assert.ok(health.localOllama.label.includes(FAST), health.localOllama.label);
      assert.ok(health.gpuNodeFlux.detail.includes(SSH_HOST), health.gpuNodeFlux.detail);
    });
  });
}

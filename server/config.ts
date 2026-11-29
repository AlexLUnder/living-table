import 'dotenv/config';
import path from 'node:path';

export const config = {
  port: Number(process.env.PORT ?? 3001),
  dmPin: (process.env.DM_PIN ?? '').trim(),
  dbPath: path.resolve(process.cwd(), process.env.DB_PATH ?? './data/living-table.db'),
  generatedDir: path.resolve(process.cwd(), process.env.GENERATED_DIR ?? './data/generated'),
  audioDir: path.resolve(process.cwd(), process.env.AUDIO_DIR ?? './public/audio'),
  clientDistDir: path.resolve(process.cwd(), './dist-client'),

  ollamaFastUrl: (process.env.OLLAMA_FAST_URL ?? 'http://127.0.0.1:11434').replace(/\/$/, ''),
  ollamaFastModel: process.env.OLLAMA_FAST_MODEL ?? 'gemma4:e4b',
  ollamaEmbedModel: process.env.OLLAMA_EMBED_MODEL ?? 'nomic-embed-text',

  ollamaHeavyUrl: (process.env.OLLAMA_HEAVY_URL ?? 'http://gpu-node.local:11435').replace(/\/$/, ''),
  ollamaHeavyModel: process.env.OLLAMA_HEAVY_MODEL ?? 'qwen3.8:27b',

  whisperUrl: (process.env.WHISPER_URL ?? 'http://127.0.0.1:8000').replace(/\/$/, ''),
  whisperModel: process.env.WHISPER_MODEL ?? 'Systran/faster-whisper-small',

  ttsUrl: (process.env.TTS_URL ?? 'http://127.0.0.1:8000').replace(/\/$/, ''),
  ttsVoiceDefault: process.env.TTS_VOICE_DEFAULT ?? 'it_IT-paola-medium',

  visualAdapter: (process.env.VISUAL_ADAPTER ?? 'mock') as 'mock' | 'http' | 'ssh',
  gpuNodeFluxHttpUrl: (process.env.FLUX_HTTP_URL ?? 'http://gpu-node.local:11436').replace(/\/$/, ''),
  gpuNodeUnloadOllamaForFlux: (process.env.FLUX_UNLOAD_OLLAMA ?? 'true') === 'true',

  gpuNodeSshHost: process.env.FLUX_SSH_HOST ?? 'gpu-node.local',
  gpuNodeSshUser: process.env.FLUX_SSH_USER ?? '',
  gpuNodeJobWorkdir: process.env.FLUX_JOB_WORKDIR ?? 'C:/Users/your-user/flux-jobs',
  gpuNodeJobScript: process.env.FLUX_JOB_SCRIPT ?? 'C:/Users/your-user/flux-jobs/run_job.py',
};

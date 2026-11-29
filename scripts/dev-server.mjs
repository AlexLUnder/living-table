// Dev server launcher that works on every OS (no POSIX `VAR=value cmd` syntax): sets
// TRUST_PROXY=loopback unless already set, so browsers behind the Vite proxy keep their real address,
// then runs `tsx watch server/index.ts`.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const env = { ...process.env, TRUST_PROXY: process.env.TRUST_PROXY ?? 'loopback' };
const tsxCli = fileURLToPath(import.meta.resolve('tsx/cli'));
const child = spawn(process.execPath, [tsxCli, 'watch', 'server/index.ts'], { stdio: 'inherit', env });

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
child.on('exit', (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0));
});

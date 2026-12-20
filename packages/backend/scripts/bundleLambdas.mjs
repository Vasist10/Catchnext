import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const rootDir = resolve(import.meta.dirname, '../../..');
const backendDir = resolve(rootDir, 'packages/backend');
const bundleDir = resolve(backendDir, 'bundle');
const outHandlersDir = resolve(bundleDir, 'handlers');

const handlers = [
  'api',
  'monitor',
  'replayRunner',
  'notificationDispatcher',
  'telegramForwarder',
];

async function main() {
  rmSync(bundleDir, { recursive: true, force: true });
  mkdirSync(outHandlersDir, { recursive: true });

  await build({
    entryPoints: handlers.map((name) => resolve(backendDir, `src/handlers/${name}.ts`)),
    outdir: outHandlersDir,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    sourcemap: true,
    external: ['@aws-sdk/*'],
    banner: {
      js: `import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);`,
    },
    logLevel: 'info',
  });

  // Mark bundle directory as ESM so Lambda loads handlers/*.js as ES modules
  writeFileSync(
    resolve(bundleDir, 'package.json'),
    JSON.stringify(
      {
        name: 'fog-mode-lambda-bundle',
        version: '0.1.0',
        type: 'module',
        private: true,
        files: ['handlers', 'data'],
      },
      null,
      2
    ) + '\n'
  );

  // Copy synthetic corridor, timetable, and scenarios into /var/task/data
  cpSync(resolve(rootDir, 'data'), resolve(bundleDir, 'data'), { recursive: true });

  console.log(`Bundled ${handlers.length} Lambda handlers + data/ into ${bundleDir}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServerApp } from './app.ts';
import { FirestoreStore } from './firestoreStore.ts';
import { MemoryStore } from './memoryStore.ts';
import type { Store } from './store.ts';

function main(): void {
  const isProd = process.env.NODE_ENV === 'production';
  let genSecret = process.env.GEN_SECRET;

  if (!genSecret) {
    if (isProd) {
      process.stderr.write('FATAL: GEN_SECRET environment variable must be set in production.\n');
      process.exit(1);
    }
    genSecret = 'dev-only-secret';
    process.stderr.write('Warning: GEN_SECRET is not set; using dev-only-secret (development only).\n');
  }

  const useFirestore =
    process.env.STORE_BACKEND === 'firestore' ||
    Boolean(process.env.FIRESTORE_EMULATOR_HOST) ||
    (isProd && process.env.STORE_BACKEND !== 'memory');

  const firestoreDatabase = process.env.FIRESTORE_DATABASE;
  if (isProd && useFirestore && !firestoreDatabase) {
    process.stderr.write(
      'FATAL: FIRESTORE_DATABASE environment variable must be set in production.\n',
    );
    process.exit(1);
  }

  const store: Store = useFirestore
    ? new FirestoreStore(undefined, firestoreDatabase)
    : new MemoryStore();
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const staticDir = resolve(rootDir, 'dist');
  const port = Number(process.env.PORT ?? 8080);

  const server = createServerApp({
    store,
    genSecret,
    ipSalt: process.env.IP_SALT,
    staticDir,
  });

  server.listen(port, '0.0.0.0', () => {
    process.stdout.write(
      `QRCode Fighter server listening on http://localhost:${port} (store=${useFirestore ? 'firestore' : 'memory'})\n`,
    );
  });
}

main();

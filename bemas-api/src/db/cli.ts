import 'dotenv/config';
import { config } from '../config/env';
import { closeDbPool, createDbPool } from './pool';
import { runMigrations, seedInitialData } from './migrate';

async function main() {
  const command = process.argv[2] || 'migrate';
  const pool = createDbPool();
  try {
    if (command === 'migrate') {
      await runMigrations(pool);
      console.log('[bemas-api] Migrasi tabel MySQL selesai.');
    } else if (command === 'seed') {
      await runMigrations(pool);
      await seedInitialData(pool, config.defaultDemoPassword);
      console.log('[bemas-api] Seeding data awal MySQL selesai.');
    } else {
      console.error(`Perintah tidak dikenal: ${command}`);
      process.exitCode = 1;
    }
  } finally {
    await closeDbPool();
  }
}

main().catch(err => {
  console.error('[bemas-api] CLI database gagal:', err);
  process.exit(1);
});

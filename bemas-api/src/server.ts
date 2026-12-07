import 'dotenv/config';
import { config } from './config/env';
import { createApp } from './app';
import { closeDbPool, createDbPool } from './db/pool';
import { runMigrations, seedInitialData } from './db/migrate';
import { MySqlDataStore } from './db/store';

async function bootstrap() {
  const pool = createDbPool();

  if (config.autoMigrate) {
    await runMigrations(pool);
  }
  if (config.seedDemoData) {
    await seedInitialData(pool, config.defaultDemoPassword);
  }

  const store = new MySqlDataStore(pool);
  const app = createApp(store);

  const server = app.listen(config.port, () => {
    console.log(`[bemas-api] Server berjalan di http://0.0.0.0:${config.port} (NODE_ENV=${config.nodeEnv})`);
  });

  let isShuttingDown = false;
  const shutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`[bemas-api] Menerima sinyal ${signal}, menutup server dengan aman...`);
    const forceTimer = setTimeout(() => {
      server.closeAllConnections?.();
      void closeDbPool().finally(() => process.exit(1));
    }, 5000);
    forceTimer.unref();
    server.close(async () => {
      clearTimeout(forceTimer);
      await closeDbPool();
      process.exit(0);
    });
    server.closeIdleConnections?.();
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch(err => {
  console.error('[bemas-api] Gagal memulai server:', err);
  process.exit(1);
});

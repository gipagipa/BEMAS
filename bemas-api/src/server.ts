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

  const shutdown = async (signal: string) => {
    console.log(`[bemas-api] Menerima sinyal ${signal}, menutup server dengan aman...`);
    server.close(async () => {
      await closeDbPool();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch(err => {
  console.error('[bemas-api] Gagal memulai server:', err);
  process.exit(1);
});

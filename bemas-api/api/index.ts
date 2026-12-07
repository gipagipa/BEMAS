import 'dotenv/config';
import type { Request, Response } from 'express';
import { config } from '../src/config/env';
import { createApp } from '../src/app';
import { createDbPool } from '../src/db/pool';
import { runMigrations, seedInitialData } from '../src/db/migrate';
import { MySqlDataStore } from '../src/db/store';

let appPromise: Promise<ReturnType<typeof createApp>> | null = null;

async function getApp() {
  if (!appPromise) {
    appPromise = (async () => {
      const pool = createDbPool();
      if (config.autoMigrate) {
        await runMigrations(pool);
      }
      if (config.seedDemoData) {
        await seedInitialData(pool, config.defaultDemoPassword);
      }
      const store = new MySqlDataStore(pool);
      return createApp(store);
    })().catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

export default async function handler(req: Request, res: Response) {
  const app = await getApp();
  return app(req, res);
}

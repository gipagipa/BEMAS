import mysql, { Pool, PoolOptions } from 'mysql2/promise';
import { config } from '../config/env';

let sharedPool: Pool | null = null;

export function createDbPool(): Pool {
  if (sharedPool) return sharedPool;

  const sslConfig = config.dbSsl
    ? {
        ssl: {
          minVersion: 'TLSv1.2' as const,
          rejectUnauthorized: config.dbSslRejectUnauthorized
        }
      }
    : {};

  if (config.databaseUrl) {
    sharedPool = mysql.createPool({
      uri: config.databaseUrl,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10000,
      timezone: 'Z',
      ...sslConfig
    });
    return sharedPool;
  }

  const options: PoolOptions = {
    host: config.dbHost,
    port: config.dbPort,
    user: config.dbUser,
    password: config.dbPassword,
    database: config.dbName,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
    timezone: 'Z',
    ...sslConfig
  };

  sharedPool = mysql.createPool(options);
  return sharedPool;
}

export async function closeDbPool(): Promise<void> {
  if (sharedPool) {
    await sharedPool.end();
    sharedPool = null;
  }
}

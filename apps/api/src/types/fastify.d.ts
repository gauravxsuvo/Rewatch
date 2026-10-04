import type pg from 'pg';
import type { AppConfig } from '../config/env';
import type { Database } from '../db/client';
import type { Services } from '../services';

declare module 'fastify' {
  interface FastifyInstance {
    config: AppConfig;
    db: Database;
    dbPool: pg.Pool;
    services: Services;
  }
}

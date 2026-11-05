import {serverEnvironment} from '../../../../../shared/server-environment';
import { Pool, type PoolClient } from "pg";
import {postgresRequestContext} from './request-context';

let pool: Pool | undefined;
export function database() {
  const scoped=postgresRequestContext();if(scoped)return scoped.pool;
  const connectionString = serverEnvironment().NEON_DATABASE_URL;
  if (!connectionString) throw new Error("NEON_DATABASE_URL is not configured");
  return pool ??= createDatabasePool(connectionString);
}

export function createDatabasePool(connectionString: string) {
  const result = new Pool({ connectionString, max: 5, connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000, statement_timeout: 15000 });
  // pg removes the failed idle client itself. Handle its notification so an
  // idle disconnect cannot become an uncaught exception; subsequent queries
  // can acquire a replacement connection. Do not log connection credentials.
  result.on("error", () => {
    // Workers may report a closed socket while pool.end() is tearing it down.
    if(!result.ending)console.error("PostgreSQL idle connection failed; the pool will reconnect.");
  });
  return result;
}

export async function transaction<T>(db: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

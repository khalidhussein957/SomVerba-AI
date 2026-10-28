import {drizzle} from 'drizzle-orm/node-postgres';
import type {Pool,PoolClient} from 'pg';
import * as schema from './schema';

/** Bind to the existing pool or transaction client; never open a second transaction. */
export function createDrizzleDatabase(client:Pool|PoolClient){
  return drizzle({client,schema});
}
export {schema};
export type Database=ReturnType<typeof createDrizzleDatabase>;

import pg from "pg";
import { trimmedEnv } from "./values.mts";

/**
 * Postgres access for the booking app. Functions import this file directly.
 * The SQL in this codebase is sent to Postgres as parameterised queries.
 *
 *   db().sql`SELECT ...`          -> array of rows
 *   db().pool.connect()           -> client with .query() and .release()
 */

const { Pool, types } = pg;

types.setTypeParser(20, (value: string) => (value === null ? null : Number(value)));

function connectionString(): string {
  const url = trimmedEnv("DATABASE_URL") || trimmedEnv("SUPABASE_DB_URL");
  if (!url) {
    throw new Error(
      "Postgres is not configured. Set DATABASE_URL in Netlify to the Supabase " +
        "transaction pooler connection string (port 6543).",
    );
  }
  return url;
}

let cachedPool: pg.Pool | null = null;

function getPool(): pg.Pool {
  if (cachedPool) return cachedPool;

  const url = connectionString();
  const isLocal = url.includes("host=/") || url.includes("sslmode=disable");

  cachedPool = new Pool({
    connectionString: url,
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: 3,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 20_000,
  });

  cachedPool.on("error", (error) => {
    console.error("database:idle_client_error", error);
  });

  return cachedPool;
}

function buildSql(strings: TemplateStringsArray, values: unknown[]) {
  let text = "";
  strings.forEach((part, index) => {
    text += part;
    if (index < values.length) text += `$${index + 1}`;
  });
  return { text, values };
}

let cachedDatabase: { sql: Function; pool: pg.Pool } | null = null;

export function getDatabase() {
  if (!cachedDatabase) {
    cachedDatabase = {
      async sql(strings: TemplateStringsArray, ...values: unknown[]) {
        const { text, values: params } = buildSql(strings, values);
        const result = await getPool().query(text, params);
        return result.rows;
      },
      get pool() {
        return getPool();
      },
    } as any;
  }
  return cachedDatabase!;
}

/**
 * Run `work` while holding a named lock, so two requests cannot both do it at
 * once. The second waits for the first to finish.
 *
 * This is what makes "is the time free? then book it" safe: without it, two
 * bookings for the same slot arriving together both see it free and both save.
 *
 * The lock is a Postgres advisory lock tied to a transaction held open on one
 * connection for as long as `work` runs. That form, rather than a session
 * lock, is the one that survives the transaction pooler (which hands a new
 * backend to every statement outside a transaction), and it lets go by itself
 * if this instance dies mid-way. `work` uses the pool as usual; nothing it
 * does is inside that transaction.
 */
export async function withLock<T>(name: string, work: () => Promise<T>): Promise<T> {
  const pool = getDatabase().pool as pg.Pool | null;
  // A test's stand-in database has no connections to hold a lock on.
  if (!pool || typeof pool.connect !== "function") return work();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [name]);
    return await work();
  } finally {
    await client.query("COMMIT").catch((error) => console.error("database:lock_release_failed", name, error));
    client.release();
  }
}

/**
 * Collect idempotent DDL statements and run them as one round trip.
 *
 * Bringing the schema up to date is the first thing an instance does, and it
 * used to be twenty-odd `CREATE TABLE IF NOT EXISTS` / `ALTER TABLE ... ADD
 * COLUMN IF NOT EXISTS` statements sent one at a time. None of them normally do
 * anything — the tables already exist — so that was pure latency on the first
 * request every new instance served.
 *
 * They go out as a single multi-statement simple query. Parameters would force
 * the extended protocol, which carries one statement per message; DDL takes
 * none, so the tag below refuses interpolation rather than quietly falling back.
 *
 * If the batch is refused, the statements are re-run one at a time. This is the
 * boot path: a connection pooler that will not accept a multi-statement query
 * should make startup slow, not impossible. Re-running is safe because every
 * statement is idempotent, and a batch that fails rolls back as a unit.
 */
export function ddlBatch() {
  const statements: string[] = [];
  return {
    sql(strings: TemplateStringsArray, ...values: unknown[]) {
      if (values.length) {
        throw new Error("DDL statements are batched as text and cannot take parameters.");
      }
      const statement = strings.raw.join("").trim().replace(/;+$/, "");
      if (statement) statements.push(statement);
    },
    /** `pool` is injectable so the batching can be checked without a database. */
    async run(pool: { query: (text: string) => Promise<unknown> } | null = null) {
      if (!statements.length) return;
      const target = pool || getPool();
      try {
        await target.query(statements.join(";\n"));
        return;
      } catch (error) {
        // Not fatal on its own: fall through and find out which statement it was.
        console.warn(
          "database:ddl_batch_fell_back",
          error instanceof Error ? error.message : String(error),
        );
      }
      for (const statement of statements) {
        await target.query(statement);
      }
    },
  };
}

/**
 * Swap the database for a stand-in.
 *
 * The tenant-boundary tests need to see the SQL a read or write actually
 * issues -- whether the account filter is in the statement or only in a
 * JavaScript filter afterwards -- and to answer it with fixture rows. Passing
 * `null` restores the real pool.
 *
 * Test-only: nothing in the request path calls this, and the real getDatabase()
 * is unchanged when it has not been called.
 */
export function setDatabaseForTests(fake: { sql: Function; pool: unknown } | null) {
  cachedDatabase = fake as typeof cachedDatabase;
}

export async function closeDatabase() {
  if (cachedPool) {
    await cachedPool.end();
    cachedPool = null;
    cachedDatabase = null;
  }
}

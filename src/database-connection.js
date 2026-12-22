import { mkdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export const dataDirectory = new URL('../data/', import.meta.url);

function openSQLite() {
  mkdirSync(dataDirectory, { recursive: true });
  const path = fileURLToPath(new URL('gocreate-agent.sqlite', dataDirectory));
  const database = new DatabaseSync(path, { enableForeignKeyConstraints: true });
  try {
    database.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;');
    const existing = database.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'chats'").get();
    if (existing && !/\bAUTOINCREMENT\b/i.test(existing.sql)) {
      database.exec(readFileSync(new URL('migrations/001-keep-chat-ids-unique.sql', import.meta.url), 'utf8'));
      if (database.prepare('PRAGMA foreign_key_check').get()) throw new Error('Chat migration failed the foreign key check.');
    }
    database.exec(readFileSync(new URL('schema.sql', import.meta.url), 'utf8'));
    database.exec('COMMIT; PRAGMA foreign_keys = ON;');
  } catch (error) {
    database.close();
    throw error;
  }

  const connection = {
    get: (sql, ...values) => database.prepare(sql).get(...values),
    all: (sql, ...values) => database.prepare(sql).all(...values),
    run: (sql, ...values) => database.prepare(sql).run(...values).changes,
    lock: '',
  };
  // Keep other requests out of the single SQLite connection during a transaction.
  let queue = Promise.resolve();
  function enqueue(work) {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  }
  return {
    get: (...args) => enqueue(() => connection.get(...args)),
    all: (...args) => enqueue(() => connection.all(...args)),
    run: (...args) => enqueue(() => connection.run(...args)),
    transaction: work => enqueue(async () => {
      database.exec('BEGIN IMMEDIATE;');
      try {
        const result = await work(connection);
        database.exec('COMMIT;');
        return result;
      } catch (error) {
        database.exec('ROLLBACK;');
        throw error;
      }
    }),
    close: () => enqueue(() => database.close()),
  };
}

function postgresConnection(client) {
  function query(sql, values) {
    let index = 0;
    return client.query(sql.replace(/\?/g, () => '$' + ++index), values);
  }
  return {
    get: async (sql, ...values) => (await query(sql, values)).rows[0],
    all: async (sql, ...values) => (await query(sql, values)).rows,
    run: async (sql, ...values) => (await query(sql, values)).rowCount,
    lock: ' FOR UPDATE',
  };
}

async function openPostgres(connectionString) {
  const pool = new pg.Pool({
    connectionString,
    ssl: { rejectUnauthorized: true },
    max: 4,
    connectionTimeoutMillis: 15000,
  });
  pool.on('error', error => console.error('PostgreSQL connection error.', error.code ?? 'UNKNOWN'));
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(609612150)');
      await client.query(readFileSync(new URL('schema.postgres.sql', import.meta.url), 'utf8'));
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    await pool.end();
    throw new Error('Supabase database initialization failed (' + (error.code ?? 'connection error') + '). Check DATABASE_URL and use the Session pooler connection string.');
  }
  console.log('Supabase PostgreSQL tables are ready.');
  return {
    ...postgresConnection(pool),
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await work(postgresConnection(client));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

export async function openDatabase() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (connectionString) return openPostgres(connectionString);
  if (process.env.RENDER === 'true') throw new Error('Set DATABASE_URL on Render for persistent chat history.');
  return openSQLite();
}

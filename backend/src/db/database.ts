import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const SCHEMA_PATH = join(dirname(fileURLToPath(import.meta.url)), 'schema.sql');

export type AppDatabase = Database.Database;

/**
 * Opens the SQLite database at `dbPath`, enables foreign keys and WAL mode,
 * and applies the idempotent schema. Creates the parent directory if needed.
 */
export function initDatabase(dbPath: string): AppDatabase {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');

  const schemaSql = readFileSync(SCHEMA_PATH, 'utf8');
  db.exec(schemaSql);

  const columns = db.pragma('table_info(incidents)') as Array<{ name: string }>;
  if (!columns.some((c) => c.name === 'creator_token_hash')) {
    db.exec('ALTER TABLE incidents ADD COLUMN creator_token_hash TEXT');
  }

  return db;
}

/**
 * Cleanly closes an open SQLite database connection (no-op if already closed).
 */
export function closeDatabase(db: AppDatabase | undefined): void {
  if (db && db.open) {
    db.close();
  }
}

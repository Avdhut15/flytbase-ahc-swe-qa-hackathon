import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase, type AppDatabase } from '../src/db/database.js';

describe('database', () => {
  const tempDirs: string[] = [];
  const dbs: AppDatabase[] = [];

  afterEach(() => {
    for (const db of dbs.splice(0)) closeDatabase(db);
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('creates missing parent directories, enables WAL and foreign keys, and creates all tables', () => {
    const root = mkdtempSync(join(tmpdir(), 'flytbase-db-'));
    tempDirs.push(root);
    const dbPath = join(root, 'nested', 'dir', 'incidents.db');

    const db = initDatabase(dbPath);
    dbs.push(db);

    expect(existsSync(dbPath)).toBe(true);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((r) => (r as { name: string }).name);

    expect(tables).toEqual([
      'annotations',
      'incident_events',
      'incidents',
      'messages',
      'participants',
    ]);
  });

  it('enforces foreign keys and cascades deletes, and closes cleanly', () => {
    const db = initDatabase(':memory:');
    dbs.push(db);

    expect(() =>
      db
        .prepare(
          "INSERT INTO participants (id, incident_id, display_name, joined_at) VALUES ('p1', 'missing', 'Alice', 1000)",
        )
        .run(),
    ).toThrow();

    db.prepare(
      "INSERT INTO incidents (id, title, created_by, created_at) VALUES ('inc-1', 'Test', 'Alice', 1000)",
    ).run();
    db.prepare(
      "INSERT INTO participants (id, incident_id, display_name, joined_at) VALUES ('p1', 'inc-1', 'Alice', 1000)",
    ).run();

    db.prepare("DELETE FROM incidents WHERE id = 'inc-1'").run();
    const count = db.prepare('SELECT COUNT(*) AS c FROM participants').get() as { c: number };
    expect(count.c).toBe(0);

    closeDatabase(db);
    expect(db.open).toBe(false);
    closeDatabase(db);
  });
});

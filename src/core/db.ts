import { DatabaseSync } from 'node:sqlite'

// ใช้ node:sqlite (built-in) เพื่อไม่ต้อง rebuild native module ระหว่าง Electron กับ Node (Fastify)
export type Db = DatabaseSync

export function openDb(file: string): Db {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
  migrate(db)
  return db
}

function migrate(db: Db) {
  const v = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
  if (v < 1) {
    db.exec(`
      CREATE TABLE teams (name TEXT PRIMARY KEY);
      CREATE TABLE resources (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL,
        position TEXT NOT NULL DEFAULT '', level TEXT NOT NULL DEFAULT '', skill TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'Active', start_date TEXT, note TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE allocations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        resource_id TEXT NOT NULL REFERENCES resources(id) ON UPDATE CASCADE ON DELETE RESTRICT,
        project TEXT NOT NULL, team TEXT NOT NULL DEFAULT '', task TEXT NOT NULL DEFAULT '',
        pct REAL NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Active', note TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX idx_alloc_res_dates ON allocations(resource_id, start_date, end_date);
      CREATE INDEX idx_alloc_status ON allocations(status);
      CREATE TABLE demands (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        requested_on TEXT, team TEXT NOT NULL DEFAULT '', project TEXT NOT NULL, role TEXT NOT NULL,
        headcount INTEGER NOT NULL DEFAULT 1, level_skill TEXT NOT NULL DEFAULT '',
        start_date TEXT, end_date TEXT, priority TEXT NOT NULL DEFAULT 'Medium', status TEXT NOT NULL DEFAULT 'New'
      );
      PRAGMA user_version = 1;
    `)
  }
  if (v < 2) db.exec("ALTER TABLE teams ADD COLUMN note TEXT NOT NULL DEFAULT ''; PRAGMA user_version = 2;")
  if (v < 3) {
    // Demand 1 ใบ = หลาย Role: ย้าย role/headcount/level_skill ไปตาราง demand_lines (ข้อมูลเดิม 1 แถว → 1 Role)
    // และให้ allocation ผูกกับ Role ที่ assign มา (demand_line_id)
    db.exec(`
      BEGIN;
      CREATE TABLE demand_lines (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        demand_id INTEGER NOT NULL REFERENCES demands(id) ON DELETE CASCADE,
        role TEXT NOT NULL, headcount INTEGER NOT NULL DEFAULT 1, level_skill TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX idx_lines_demand ON demand_lines(demand_id);
      INSERT INTO demand_lines(demand_id, role, headcount, level_skill) SELECT id, role, headcount, level_skill FROM demands ORDER BY id;
      ALTER TABLE demands DROP COLUMN role;
      ALTER TABLE demands DROP COLUMN headcount;
      ALTER TABLE demands DROP COLUMN level_skill;
      ALTER TABLE allocations ADD COLUMN demand_line_id INTEGER REFERENCES demand_lines(id) ON DELETE SET NULL;
      CREATE INDEX idx_alloc_line ON allocations(demand_line_id);
      PRAGMA user_version = 3;
      COMMIT;
    `)
  }
}

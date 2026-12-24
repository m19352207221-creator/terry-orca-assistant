import type { SqliteMigration } from '../sqlite/sqlite-schema-write-floor'

export const PUBLIC_COMPARISON_MIGRATION: SqliteMigration = {
  raisesWriteFloor: false,
  sql: `
    CREATE TABLE assistant_public_comparison (
      slot INTEGER PRIMARY KEY CHECK(slot = 1),
      request_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('running', 'failed', 'paused', 'canceled', 'answered')),
      result TEXT,
      CHECK((state = 'answered') = (result IS NOT NULL))
    ) STRICT;
  `
}

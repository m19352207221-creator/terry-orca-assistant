import type SyncDatabase from '../sqlite/sync-database'
import type { SqliteMigration } from '../sqlite/sqlite-schema-write-floor'
import type { BotItemRecord } from './bot-items-schema'
import { BotItemError } from './bot-item-error'

export type AssistantDispatchReservation = {
  projectId: string
  budget: number
  remaining: number
  expiresAt: number
}

const receiptJoin = `
  FROM assistant_dispatch_receipts AS receipt
  LEFT JOIN item_events AS event ON event.id = receipt.event_id
    AND event.item_uid = receipt.item_uid AND event.kind = 'commented'
    AND json_extract(event.actor, '$.kind') = 'owner'
    AND json_extract(event.data, '$.requestId') = receipt.request_id`

export function assistantDispatchSpent(db: SyncDatabase, botId: string): number {
  const result = db
    .prepare(`
    SELECT COALESCE(SUM(receipt.budget), 0) AS amount, COUNT(*) - COUNT(event.id) AS invalid
    ${receiptJoin} WHERE receipt.bot_id = ?
  `)
    .get(botId)
  if (
    result?.invalid !== 0 ||
    typeof result.amount !== 'number' ||
    !Number.isSafeInteger(result.amount) ||
    result.amount < 0
  ) {
    throw new BotItemError('item_changed', 'Assistant dispatch receipt ledger is inconsistent.')
  }
  return result.amount
}

function replayAssistantDispatch(
  db: SyncDatabase,
  requestId: string,
  itemUid: string,
  botId: string,
  text: string,
  reservation: AssistantDispatchReservation
): number | null {
  const row = db
    .prepare(`
    SELECT receipt.item_uid AS uid, receipt.bot_id AS bot, receipt.project_id AS project,
           receipt.budget, event.id AS event, json_extract(event.data, '$.text') AS text
    ${receiptJoin} WHERE receipt.request_id = ?
  `)
    .get(requestId)
  if (!row) {
    return null
  }
  if (
    row.uid !== itemUid ||
    row.bot !== botId ||
    row.project !== reservation.projectId ||
    row.budget !== reservation.budget ||
    row.text !== text ||
    typeof row.event !== 'number' ||
    !Number.isSafeInteger(row.event) ||
    row.event <= 0
  ) {
    throw new BotItemError(
      'item_changed',
      'Assistant dispatch request conflicts with its saved receipt.'
    )
  }
  return row.event
}

export function recordAssistantDispatchReceipt(
  db: SyncDatabase,
  requestId: string,
  item: BotItemRecord,
  reservation: AssistantDispatchReservation,
  eventId: number
): void {
  db.prepare(`
    INSERT INTO assistant_dispatch_receipts (request_id, item_uid, bot_id, project_id, budget, event_id)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(requestId, item.uid, item.ownerBotId, reservation.projectId, reservation.budget, eventId)
}

export const ASSISTANT_DISPATCH_RECEIPTS_MIGRATION: SqliteMigration = {
  raisesWriteFloor: false,
  sql: `
      CREATE TABLE assistant_dispatch_receipts (
        request_id TEXT NOT NULL PRIMARY KEY,
        item_uid TEXT NOT NULL,
        bot_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        budget INTEGER NOT NULL CHECK(budget >= 0),
        event_id INTEGER NOT NULL UNIQUE
      ) STRICT;
      CREATE INDEX idx_assistant_dispatch_bot ON assistant_dispatch_receipts(bot_id);
    `
}

export function checkAssistantDispatchReservation(
  db: SyncDatabase,
  item: BotItemRecord,
  botId: string,
  requestId: string | undefined,
  text: string,
  reservation: AssistantDispatchReservation
): number | null {
  if (!requestId || item.ownerBotId !== botId || Date.now() >= reservation.expiresAt) {
    throw new BotItemError('item_changed', 'Assistant dispatch admission expired or changed.')
  }
  const replay = replayAssistantDispatch(db, requestId, item.uid, botId, text, reservation)
  if (
    replay === null &&
    assistantDispatchSpent(db, botId) > reservation.remaining - reservation.budget
  ) {
    throw new BotItemError('invalid_argument', 'Assistant dispatch budget exceeded.')
  }
  return replay
}

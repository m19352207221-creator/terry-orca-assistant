import type SyncDatabase from '../sqlite/sync-database'
import { eventRecordOf } from './bot-items-rows'
import type { BotItemEventRecord, BotItemRecord } from './bot-items-schema'

/** One write's owed changes in a chat, keyed by its first event. */
export type BotItemMail = {
  id: number
  ownerBotId: string
  chatId: string
  changes: { event: BotItemEventRecord; item: BotItemRecord }[]
}

const OWED_MAIL_PAGE = 50

export function readOwedItemMail(
  db: SyncDatabase,
  afterAction: number,
  eventColumns: string | null,
  get: (uid: string) => BotItemRecord | null
): { mails: BotItemMail[]; through: number | null } {
  const columns = eventColumns !== null ? `${eventColumns}, action` : '*'
  const rows = db
    .prepare(
      `SELECT ${columns} FROM item_events WHERE mail = 'owed' AND action IN (
           SELECT DISTINCT action FROM item_events WHERE mail = 'owed' AND action > ?
            ORDER BY action LIMIT ?)
          ORDER BY id`
    )
    .all(afterAction, OWED_MAIL_PAGE)
  const mails = new Map<string, BotItemMail>()
  const items = new Map<string, BotItemRecord | null>()
  let through: number | null = null
  for (const row of rows) {
    const event = eventRecordOf(row)
    let item = items.get(event.itemUid)
    if (item === undefined) {
      item = get(event.itemUid)
      items.set(event.itemUid, item)
    }
    through = Math.max(through ?? 0, Number(row.action))
    if (item) {
      const { ownerBotId, chatId } = item
      const key = `${String(row.action)} ${ownerBotId} ${chatId}`
      const mail = mails.get(key)
      if (mail) {
        mail.changes.push({ event, item })
      } else {
        mails.set(key, { id: event.id, ownerBotId, chatId, changes: [{ event, item }] })
      }
    }
  }
  return { mails: [...mails.values()], through }
}

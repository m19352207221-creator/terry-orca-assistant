import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import SyncDatabase from '../sqlite/sync-database'
import { BotItemsStore } from './bot-items-store'
import { migrateBotItems } from './bot-items-schema'
import type { AssistantGuard } from './bot-item-assistant-guard'

const now = 1735000000000

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(now)
})
afterEach(() => vi.restoreAllMocks())

const owner = { kind: 'owner' } as const
const bot = { kind: 'bot', botId: 'acceptance', chatId: 'home' } as const

function fixture(store: BotItemsStore) {
  const { uid } = store.add(
    {
      ownerBotId: bot.botId,
      chatId: bot.chatId,
      source: { kind: 'home', title: null },
      title: 'Review public commit descriptions',
      status: 'planned',
      links: []
    },
    bot
  )
  return { uid, version: store.get(uid)!.version }
}

function post(
  store: BotItemsStore,
  item: ReturnType<typeof fixture>,
  requestId: string,
  budget: number
) {
  const guard: AssistantGuard = {
    version: item.version,
    botId: bot.botId,
    reservation: { projectId: 'project-id', remaining: 1, budget, expiresAt: now + 60_000 }
  }
  return store.ownerComment(
    item.uid,
    'Compare the two public descriptions.',
    owner,
    [],
    undefined,
    requestId,
    undefined,
    true,
    [],
    [],
    undefined,
    guard
  )
}

it('serializes budget admission across connections and records zero-budget IDs exactly once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orca-assistant-receipts-'))
  const path = join(dir, 'items.sqlite')
  const left = BotItemsStore.open(path)
  const right = BotItemsStore.open(path)
  const writer = new SyncDatabase(path)
  try {
    const first = fixture(left)
    const second = fixture(right)
    const zero = fixture(left)
    writer.exec('BEGIN IMMEDIATE')
    const impatient = new BotItemsStore(new SyncDatabase(path, { timeout: 0 }), false)
    try {
      expect(() => post(impatient, first, 'paid-first', 1)).toThrow(/locked|busy/i)
    } finally {
      impatient.dispose()
      writer.exec('ROLLBACK')
    }
    const accepted = post(left, first, 'paid-first', 1)
    expect(post(right, first, 'paid-first', 1)).toEqual(accepted)
    expect(() => post(right, second, 'paid-second', 1)).toThrow('budget exceeded')
    expect(right.ownerCommentByRequest(second.uid, 'paid-second')).toBeNull()
    const acceptedZero = post(right, zero, 'zero-request', 0)
    expect(post(left, zero, 'zero-request', 0)).toEqual(acceptedZero)
    expect(() => post(left, second, 'zero-request', 0)).toThrow('conflicts with its saved receipt')
    expect(right.assistantDispatchSpent(bot.botId)).toBe(1)
  } finally {
    writer.close()
    right.dispose()
    left.dispose()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('rolls the comment and its mail back when receipt persistence fails', () => {
  const db = new SyncDatabase(':memory:')
  const store = new BotItemsStore(db, false)
  try {
    // Open-time schema plus the real owner-comment transaction.
    migrateBotItems(db)
    const item = fixture(store)
    db.exec(`CREATE TRIGGER refuse_receipt BEFORE INSERT ON assistant_dispatch_receipts
      BEGIN SELECT RAISE(ABORT, 'receipt write failed'); END`)
    expect(() => post(store, item, 'retry-after-failure', 1)).toThrow('receipt write failed')
    expect(store.ownerCommentByRequest(item.uid, 'retry-after-failure')).toBeNull()
    expect(store.get(item.uid)?.version).toBe(item.version)
    expect(store.assistantDispatchSpent(bot.botId)).toBe(0)
    db.exec('DROP TRIGGER refuse_receipt')
    expect(post(store, item, 'retry-after-failure', 1).eventId).toBeGreaterThan(0)
    expect(store.assistantDispatchSpent(bot.botId)).toBe(1)
    db.exec(
      'DELETE FROM item_events WHERE id IN (SELECT event_id FROM assistant_dispatch_receipts)'
    )
    expect(() => store.assistantDispatchSpent(bot.botId)).toThrow('ledger is inconsistent')
    expect(() => post(store, fixture(store), 'after-corruption', 0)).toThrow(
      'ledger is inconsistent'
    )
  } finally {
    store.dispose()
  }
})

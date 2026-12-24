import { DatabaseSync } from 'node:sqlite'
import {
  HOME_COMPARISON_REQUEST_ID,
  HomeComparisonResult,
  type HomeComparisonReply
} from '../shared/rpc-contract/speech/public-comparison'

export type HomeComparisonResultBody = Extract<HomeComparisonReply, { messageId: string }>

export type HomeComparisonCarrier = {
  prepare: () => Promise<(() => Promise<HomeComparisonResultBody | undefined>) | undefined>
  recover: (prior: HomeComparisonReply) => Promise<HomeComparisonResultBody | undefined>
}

export function openHomeComparisonLedger(path: string) {
  const db = new DatabaseSync(path)
  try {
    db.exec(
      'PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL; CREATE TABLE IF NOT EXISTS home_comparison (request_id TEXT PRIMARY KEY, target TEXT NOT NULL, receipt TEXT NOT NULL) STRICT'
    )
    return {
      read(target: string): HomeComparisonReply {
        const row = db
          .prepare('SELECT target, receipt FROM home_comparison WHERE request_id = ?')
          .get(HOME_COMPARISON_REQUEST_ID)
        if (!row) {
          return { requestId: HOME_COMPARISON_REQUEST_ID, state: 'unsubmitted' }
        }
        if (row.target !== target || typeof row.receipt !== 'string') {
          throw new Error('public_comparison_home_ledger_mismatch')
        }
        const result = HomeComparisonResult.parse(JSON.parse(row.receipt))
        if (result.state === 'unsubmitted') {
          throw new Error('public_comparison_home_ledger_invalid')
        }
        return result
      },
      claim(target: string): boolean {
        const receipt = JSON.stringify({
          requestId: HOME_COMPARISON_REQUEST_ID,
          state: 'uncertain'
        })
        return (
          db
            .prepare('INSERT OR IGNORE INTO home_comparison VALUES (?, ?, ?)')
            .run(HOME_COMPARISON_REQUEST_ID, target, receipt).changes === 1
        )
      },
      record(target: string, prior: HomeComparisonReply, next: HomeComparisonResultBody) {
        HomeComparisonResult.parse(next)
        db.prepare(
          'UPDATE home_comparison SET receipt = ? WHERE request_id = ? AND target = ? AND receipt = ?'
        ).run(JSON.stringify(next), HOME_COMPARISON_REQUEST_ID, target, JSON.stringify(prior))
      },
      close: () => db.close()
    }
  } catch (error) {
    db.close()
    throw error
  }
}

export async function runHomeComparison(
  ledger: ReturnType<typeof openHomeComparisonLedger>,
  target: string,
  carrier: HomeComparisonCarrier,
  action: 'submit' | 'receipt'
): Promise<HomeComparisonReply> {
  const prior = ledger.read(target)
  if (prior.state === 'answered' || (prior.state === 'unsubmitted' && action === 'receipt')) {
    return prior
  }
  if (prior.state === 'unsubmitted') {
    const send = await carrier.prepare()
    // Consume the authorization durably before the only call allowed to send.
    if (!ledger.claim(target)) {
      return ledger.read(target)
    }
    const next = send ? await send().catch(() => undefined) : undefined
    if (next) {
      ledger.record(target, { ...prior, state: 'uncertain' }, next)
    }
  } else {
    const next = await carrier.recover(prior)
    if (next) {
      ledger.record(target, prior, next)
    }
  }
  return ledger.read(target)
}

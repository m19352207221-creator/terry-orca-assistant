import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import {
  PLAIN_TEXT_QA_MAX_BOTS,
  PlainTextQaReceipt,
  type PlainTextQaReply,
  type PlainTextQaSubmitInput
} from '../shared/rpc-contract/speech/plain-text-qa'

export type PlainTextQaSettledBody = Extract<PlainTextQaReply, { messageId: string }>

export type PlainTextLedgerRecord = {
  requestId: string
  graphId: string
  subtaskId: string
  botId: string
  botName: string
  homeId: string
  orchestrationRequestId: string
  questionSha256: string
  receipt: PlainTextQaReply
}

export type PlainTextHomeCarrier = {
  prepare: (input: PlainTextQaSubmitInput) => Promise<{
    homeId: string
    orchestrationRequestId: string
    send: () => Promise<PlainTextQaSettledBody | undefined>
  }>
  recover: (record: PlainTextLedgerRecord) => Promise<PlainTextQaSettledBody | undefined>
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function parseRow(raw: unknown): PlainTextLedgerRecord {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('plain_text_qa_ledger_invalid')
  }
  const row: Record<string, unknown> = { ...raw }
  if (
    typeof row.request_id !== 'string' ||
    typeof row.graph_id !== 'string' ||
    typeof row.subtask_id !== 'string' ||
    typeof row.bot_id !== 'string' ||
    typeof row.bot_name !== 'string' ||
    typeof row.home_id !== 'string' ||
    typeof row.orchestration_request_id !== 'string' ||
    typeof row.question_sha256 !== 'string' ||
    typeof row.receipt !== 'string'
  ) {
    throw new Error('plain_text_qa_ledger_invalid')
  }
  const receipt = PlainTextQaReceipt.parse(JSON.parse(row.receipt))
  if (receipt.requestId !== row.request_id || receipt.state === 'unsubmitted') {
    throw new Error('plain_text_qa_ledger_invalid')
  }
  return {
    requestId: row.request_id,
    graphId: row.graph_id,
    subtaskId: row.subtask_id,
    botId: row.bot_id,
    botName: row.bot_name,
    homeId: row.home_id,
    orchestrationRequestId: row.orchestration_request_id,
    questionSha256: row.question_sha256,
    receipt
  }
}

export function openPlainTextHomeLedger(path: string) {
  const db = new DatabaseSync(path)
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS plain_text_home_qa (
        request_id TEXT PRIMARY KEY,
        graph_id TEXT NOT NULL,
        subtask_id TEXT NOT NULL,
        bot_id TEXT NOT NULL,
        bot_name TEXT NOT NULL,
        home_id TEXT NOT NULL,
        orchestration_request_id TEXT NOT NULL,
        question_sha256 TEXT NOT NULL,
        receipt TEXT NOT NULL,
        UNIQUE (graph_id, bot_id)
      ) STRICT
    `)
    const readStmt = db.prepare('SELECT * FROM plain_text_home_qa WHERE request_id = ?')
    const byBotStmt = db.prepare(
      'SELECT request_id FROM plain_text_home_qa WHERE graph_id = ? AND bot_id = ?'
    )
    const countGraphStmt = db.prepare(
      'SELECT COUNT(*) AS count FROM plain_text_home_qa WHERE graph_id = ?'
    )
    const insertStmt = db.prepare(
      'INSERT INTO plain_text_home_qa VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    const updateStmt = db.prepare(
      'UPDATE plain_text_home_qa SET receipt = ? WHERE request_id = ? AND receipt = ?'
    )
    const listGraphStmt = db.prepare(
      'SELECT * FROM plain_text_home_qa WHERE graph_id = ? ORDER BY subtask_id ASC'
    )

    function read(requestId: string): PlainTextLedgerRecord | null {
      const row = readStmt.get(requestId)
      return row ? parseRow(row) : null
    }

    return {
      read,
      listByGraph(graphId: string): PlainTextLedgerRecord[] {
        return listGraphStmt.all(graphId).map(parseRow)
      },
      claim(entry: {
        requestId: string
        graphId: string
        subtaskId: string
        botId: string
        botName: string
        homeId: string
        orchestrationRequestId: string
        questionSha256: string
        maxBots?: number
      }): { claimed: boolean; record: PlainTextLedgerRecord } {
        const maxBots = entry.maxBots ?? PLAIN_TEXT_QA_MAX_BOTS
        db.exec('BEGIN IMMEDIATE')
        try {
          const existing = read(entry.requestId)
          if (existing) {
            if (
              existing.graphId !== entry.graphId ||
              existing.subtaskId !== entry.subtaskId ||
              existing.botId !== entry.botId ||
              existing.homeId !== entry.homeId ||
              existing.questionSha256 !== entry.questionSha256
            ) {
              throw new Error('plain_text_qa_ledger_mismatch')
            }
            db.exec('COMMIT')
            return { claimed: false, record: existing }
          }
          const sameBot = byBotStmt.get(entry.graphId, entry.botId)
          if (sameBot) {
            throw new Error('plain_text_qa_cap_one_per_bot')
          }
          const countRow = countGraphStmt.get(entry.graphId)
          const count =
            countRow &&
            typeof countRow === 'object' &&
            'count' in countRow &&
            typeof countRow.count === 'number'
              ? countRow.count
              : 0
          if (count >= maxBots) {
            throw new Error('plain_text_qa_cap_exceeded')
          }
          const receipt: PlainTextQaReply = {
            requestId: entry.requestId,
            state: 'uncertain'
          }
          insertStmt.run(
            entry.requestId,
            entry.graphId,
            entry.subtaskId,
            entry.botId,
            entry.botName,
            entry.homeId,
            entry.orchestrationRequestId,
            entry.questionSha256,
            JSON.stringify(receipt)
          )
          db.exec('COMMIT')
          return {
            claimed: true,
            record: {
              requestId: entry.requestId,
              graphId: entry.graphId,
              subtaskId: entry.subtaskId,
              botId: entry.botId,
              botName: entry.botName,
              homeId: entry.homeId,
              orchestrationRequestId: entry.orchestrationRequestId,
              questionSha256: entry.questionSha256,
              receipt
            }
          }
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      },
      record(requestId: string, prior: PlainTextQaReply, next: PlainTextQaSettledBody) {
        PlainTextQaReceipt.parse(next)
        updateStmt.run(JSON.stringify(next), requestId, JSON.stringify(prior))
      },
      close: () => db.close()
    }
  } catch (error) {
    db.close()
    throw error
  }
}

export type PlainTextHomeLedger = ReturnType<typeof openPlainTextHomeLedger>

export async function runPlainTextSubmit(
  ledger: PlainTextHomeLedger,
  input: PlainTextQaSubmitInput,
  carrier: PlainTextHomeCarrier,
  maxBots = PLAIN_TEXT_QA_MAX_BOTS
): Promise<PlainTextQaReply> {
  const questionSha256 = sha256Hex(input.question)
  const existing = ledger.read(input.requestId)
  if (existing) {
    if (
      existing.graphId !== input.graphId ||
      existing.subtaskId !== input.subtaskId ||
      existing.botId !== input.botId ||
      existing.questionSha256 !== questionSha256
    ) {
      throw new Error('plain_text_qa_ledger_mismatch')
    }
    if (existing.receipt.state === 'answered') {
      return existing.receipt
    }
    const recovered = await carrier.recover(existing)
    if (recovered) {
      ledger.record(input.requestId, existing.receipt, recovered)
    }
    return ledger.read(input.requestId)!.receipt
  }
  const prepared = await carrier.prepare(input)
  // Consume the at-most-once slot durably before invoking the only send call.
  const claim = ledger.claim({
    requestId: input.requestId,
    graphId: input.graphId,
    subtaskId: input.subtaskId,
    botId: input.botId,
    botName: input.botName,
    homeId: prepared.homeId,
    orchestrationRequestId: prepared.orchestrationRequestId,
    questionSha256,
    maxBots
  })
  if (!claim.claimed) {
    if (claim.record.receipt.state === 'answered') {
      return claim.record.receipt
    }
    const recovered = await carrier.recover(claim.record)
    if (recovered) {
      ledger.record(input.requestId, claim.record.receipt, recovered)
    }
    return ledger.read(input.requestId)!.receipt
  }
  const next = await prepared.send().catch(() => undefined)
  if (next) {
    ledger.record(input.requestId, claim.record.receipt, next)
  }
  return ledger.read(input.requestId)!.receipt
}

export async function runPlainTextReceipt(
  ledger: PlainTextHomeLedger,
  input: { graphId: string; subtaskId: string; requestId: string },
  carrier: Pick<PlainTextHomeCarrier, 'recover'>
): Promise<PlainTextQaReply> {
  const existing = ledger.read(input.requestId)
  if (!existing) {
    return { requestId: input.requestId, state: 'unsubmitted' }
  }
  if (existing.graphId !== input.graphId || existing.subtaskId !== input.subtaskId) {
    throw new Error('plain_text_qa_ledger_mismatch')
  }
  if (existing.receipt.state === 'answered') {
    return existing.receipt
  }
  const recovered = await carrier.recover(existing)
  if (recovered) {
    ledger.record(input.requestId, existing.receipt, recovered)
  }
  return ledger.read(input.requestId)!.receipt
}

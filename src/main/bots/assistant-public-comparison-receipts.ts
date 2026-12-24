import {
  PUBLIC_COMPARISON_SCOPE,
  PublicComparisonResult,
  type PublicComparisonResponse
} from '../../shared/rpc-contract/speech/public-comparison'
import { BotItemsOwner } from './bot-items-owner'

type Key = { requestId: string; deviceId: string; botId: string }
type Final = Pick<PublicComparisonResponse, 'eventId' | 'answer'>
type Transition = 'claim' | 'read' | 'pause' | 'cancel' | 'fail' | Final

export class BotItemsPublicComparison extends BotItemsOwner {
  publicComparisonReceipt(key: Key, transition: Transition) {
    const read = () => {
      const row = this.db
        .prepare(`
        SELECT request_id, device_id, bot_id, state, result FROM assistant_public_comparison WHERE slot = 1
      `)
        .get()
      if (!row) {
        return null
      }
      if (
        row.request_id !== key.requestId ||
        row.device_id !== key.deviceId ||
        row.bot_id !== key.botId
      ) {
        throw new Error('public_comparison_slot_consumed')
      }
      const base = { requestId: key.requestId, scope: PUBLIC_COMPARISON_SCOPE, budget: 0 }
      return PublicComparisonResult.parse({
        ...(typeof row.result === 'string' ? JSON.parse(row.result) : {}),
        ...base,
        state: row.state
      })
    }
    if (transition === 'read') {
      return { receipt: read(), changed: false }
    }
    return this.transaction(() => {
      const prior = read()
      if (transition === 'claim') {
        if (prior) {
          return { receipt: prior, changed: false }
        }
        this.db
          .prepare(`
          INSERT INTO assistant_public_comparison (slot, request_id, device_id, bot_id, state)
          VALUES (1, ?, ?, ?, 'running')
        `)
          .run(key.requestId, key.deviceId, key.botId)
      } else {
        if (!prior && (transition === 'pause' || transition === 'cancel')) {
          this.db
            .prepare(`
            INSERT INTO assistant_public_comparison (slot, request_id, device_id, bot_id, state)
            VALUES (1, ?, ?, ?, ?)
          `)
            .run(
              key.requestId,
              key.deviceId,
              key.botId,
              transition === 'pause' ? 'paused' : 'canceled'
            )
          return { receipt: read(), changed: true }
        }
        if (!prior || prior.state !== 'running') {
          return { receipt: prior, changed: false }
        }
        const state =
          typeof transition === 'object'
            ? 'answered'
            : { pause: 'paused', cancel: 'canceled', fail: 'failed' }[transition]
        this.db
          .prepare('UPDATE assistant_public_comparison SET state = ?, result = ? WHERE slot = 1')
          .run(state, typeof transition === 'object' ? JSON.stringify(transition) : null)
      }
      return { receipt: read(), changed: true }
    })
  }
}

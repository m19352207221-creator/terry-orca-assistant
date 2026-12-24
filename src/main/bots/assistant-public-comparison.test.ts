import { describe, expect, it } from 'vitest'
import { BotItemsStore } from './bot-items-store'
import { readPublicComparisonEvidence } from './assistant-public-comparison-source'
import { PublicComparisonRequest } from '../../shared/rpc-contract/speech/public-comparison'
import { routeAppServerSessionFrame } from '../codex/app-server/codex-app-server-session-frames'

const first = '55567597886957791ddf020642053fc1e440a682'
const second = 'b255920ce05aa7bb4bcdd3632899ca459d47ae86'
const repo = {
  id: 1508867964,
  full_name: 'm19352207221-creator/terry-orca-assistant',
  visibility: 'public',
  private: false
}
const request = {
  deviceId: 'device-1',
  botId: 'acceptance-id',
  requestId: '51acf0fe-7229-4816-a6cf-2d08d43e0e1f'
}

describe('public comparison scope', () => {
  it('rejects tool or authentication requests before they can satisfy a pending RPC response', () => {
    let denied = false
    let routed = false
    routeAppServerSessionFrame(
      { id: 1, method: 'account/chatgptAuthTokens/refresh', params: {} },
      () => {
        routed = true
      },
      () => {
        routed = true
      },
      () => {
        denied = true
      }
    )
    expect({ denied, routed }).toEqual({ denied: true, routed: false })
  })
  it('only accepts fixed repository identity and full matching commit SHAs', async () => {
    const read = async (path: string) =>
      path.endsWith(first)
        ? { sha: first, title: 'Add dispatch contracts', body: 'ignored' }
        : path.endsWith(second)
          ? { sha: second, title: 'Make receipts atomic', body: 'ignored' }
          : repo
    await expect(readPublicComparisonEvidence(read)).resolves.toEqual([
      { sha: first, title: 'Add dispatch contracts' },
      { sha: second, title: 'Make receipts atomic' }
    ])
    await expect(
      readPublicComparisonEvidence(async () => ({ ...repo, private: true }))
    ).rejects.toThrow()
    await expect(readPublicComparisonEvidence(async () => ({ ...repo, id: 42 }))).rejects.toThrow()
    await expect(
      readPublicComparisonEvidence(async (path) =>
        path.endsWith(first) ? { sha: second, title: 'Wrong commit' } : read(path)
      )
    ).rejects.toThrow('public_comparison_unverified_commit')
    expect(
      PublicComparisonRequest.safeParse({
        action: 'preview',
        requestId: request.requestId,
        prompt: 'Unauthorized text'
      }).success
    ).toBe(false)
  })

  it('persists one durable zero-budget submission and rejects replies after cancellation', () => {
    const store = BotItemsStore.open(':memory:')
    try {
      expect(store.publicComparisonReceipt(request, 'claim')).toMatchObject({
        changed: true,
        receipt: { budget: 0, state: 'running' }
      })
      expect(store.publicComparisonReceipt(request, 'claim').changed).toBe(false)
      expect(() =>
        store.publicComparisonReceipt({ ...request, deviceId: 'other' }, 'read')
      ).toThrow('public_comparison_slot_consumed')
      expect(store.publicComparisonReceipt(request, 'cancel').receipt?.state).toBe('canceled')
      expect(
        store.publicComparisonReceipt(request, {
          eventId: 'late-event',
          answer: { findings: ['One', 'Two', 'Three'] }
        })
      ).toMatchObject({ changed: false, receipt: { state: 'canceled' } })
    } finally {
      store.dispose()
    }
  })

  it('keeps a confirmed pre-claim stop ahead of a racing confirmation', () => {
    const store = BotItemsStore.open(':memory:')
    try {
      expect(store.publicComparisonReceipt(request, 'pause').changed).toBe(true)
      expect(store.publicComparisonReceipt(request, 'claim')).toMatchObject({
        changed: false,
        receipt: { state: 'paused' }
      })
    } finally {
      store.dispose()
    }
  })

  it('replays the exact provider event and answer without claiming a second turn', () => {
    const store = BotItemsStore.open(':memory:')
    try {
      store.publicComparisonReceipt(request, 'claim')
      const answer = { findings: ['One', 'Two', 'Three'] } satisfies {
        findings: [string, string, string]
      }
      const result = store.publicComparisonReceipt(request, { eventId: 'provider-event', answer })
      expect(result.receipt).toMatchObject({
        state: 'answered',
        requestId: request.requestId,
        eventId: 'provider-event',
        answer
      })
      expect(store.publicComparisonReceipt(request, 'claim')).toEqual({
        changed: false,
        receipt: result.receipt
      })
    } finally {
      store.dispose()
    }
  })
})

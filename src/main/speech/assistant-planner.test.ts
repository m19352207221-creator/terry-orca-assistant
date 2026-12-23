import { describe, it, expect, vi } from 'vitest'
import {
  PLANNER,
  AssistantRequest,
  type AssistantReplyData
} from '../../shared/rpc-contract/speech/assistant-call'
import { withinSubscription, createPlanner } from './assistant-planner'
import { BotItemsStore } from '../bots/bot-items-store'
import { BOT_ITEM_OWNER_COMMENT_METHOD as owner } from '../runtime/rpc/methods/bots-items-owner-comment'
import type { RpcContext } from '../runtime/rpc/core'

describe('assistant desktop limits', () => {
  it('fails closed for missing, consumption-based and exhausted subscriptions', () => {
    const rateLimits = {
      primary: { usedPercent: 20 },
      secondary: { usedPercent: 70 },
      planType: 'plus'
    }
    expect(withinSubscription({ ordinaryUsageAllowed: true, rateLimits })).toBe(true)
    for (const delta of [
      { planType: 'hc_consumption' },
      { planType: 'new_unknown' },
      { primary: undefined },
      { secondary: { usedPercent: 99 } },
      { spendControlReached: true }
    ]) {
      expect(
        withinSubscription({ ordinaryUsageAllowed: true, rateLimits: { ...rateLimits, ...delta } })
      ).toBe(false)
    }
    expect(withinSubscription({ rateLimits })).toBe(false)
  })
  it('enforces explicit consent, serial processing, replay and four-turn caps', async () => {
    const input = AssistantRequest.parse({
      requestId: 'request-1',
      sessionId: 'session-1',
      utterance: '只提一条建议',
      consent: 'subscription-only',
      previous: null,
      style: null,
      evidence: [{ ref: 'r1', updated: 1_700_000_000_000, title: '演示' }]
    })
    const run = vi.fn(async (): Promise<AssistantReplyData> => ({
      requestId: input.requestId,
      model: PLANNER,
      hostEventId: 'message',
      cost: 'unknown',
      calls: 1,
      decision: { ref: 'r1', action: 'summary', goal: '核对摘要', rationale: '演示' }
    }))
    const plan = createPlanner(run)
    expect(AssistantRequest.safeParse({ ...input, consent: undefined }).success).toBe(false)
    const first = plan('phone', input)
    await expect(plan('phone', input)).rejects.toThrow('busy')
    await first
    await expect(plan('phone', input)).rejects.toThrow('budget')
    for (let i = 2; i <= 4; i++) {
      await plan('phone', { ...input, requestId: `request-${i}` })
    }
    await expect(plan('phone', { ...input, requestId: 'request-5' })).rejects.toThrow('budget')
    expect(run).toHaveBeenCalledTimes(4)
  })
})

it('commits through the actual owner RPC and SQLite transaction once, refusing a pause race', async () => {
  const store = BotItemsStore.open(':memory:')
  try {
    const { uid } = store.add(
      {
        ownerBotId: 'bot-a',
        chatId: 'home-a',
        source: { kind: 'home', title: null },
        title: '样品检查',
        status: 'planned',
        links: []
      },
      { kind: 'bot', botId: 'bot-a', chatId: 'home-a' }
    )
    const bots = [
      {
        id: 'bot-a',
        agent: 'codex',
        chatSessionId: 'home-a',
        paused: false,
        launch: { model: PLANNER }
      }
    ]
    const sendOwedMail = vi.fn(async () => {})
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Only the owner handler runs. The fixture exposes just its in-memory dependencies.
    const context = {
      caller: { kind: 'desktop' },
      runtime: {
        bots: { assertEnabled() {}, list: () => bots },
        botItems: { store: () => store, changed() {}, sendOwedMail }
      }
    } as unknown as RpcContext
    const params = owner.params.parse({
      item: uid,
      requestId: 'request-example',
      text: '仅给工作摘要',
      plain: true,
      assistantGuard: { version: store.get(uid)!.version, botId: 'bot-a', model: PLANNER }
    })
    const receipt = await owner.handler(params, context)
    expect(receipt.eventId).toMatch(/^e\d+$/)
    expect(await owner.handler(params, context)).toEqual(receipt)
    expect(store.ownerCommentByRequest(uid, 'request-example')).toBe(
      Number(receipt.eventId!.slice(1))
    )
    const correction = {
      ...params,
      requestId: 'request-revised',
      assistantGuard: {
        ...params.assistantGuard!,
        version: store.get(uid)!.version,
        replaces: 'request-example'
      }
    }
    expect((await owner.handler(correction, context)).eventId).not.toBe(receipt.eventId)
    await expect(
      owner.handler(
        {
          ...correction,
          requestId: 'retry-missing',
          assistantGuard: { ...correction.assistantGuard, replaces: 'unknown-request' }
        },
        context
      )
    ).rejects.toThrow('Missing original')
    bots[0]!.paused = true
    await expect(owner.handler({ ...params, requestId: 'paused' }, context)).rejects.toThrow(
      'target_changed'
    )
    bots[0]!.paused = false
    store.ownerStatus({ uids: [uid], to: 'waiting', note: '暂停复查' }, { kind: 'owner' })
    await expect(owner.handler({ ...params, requestId: 'stale' }, context)).rejects.toThrow(
      'scope changed'
    )
    expect(store.ownerCommentByRequest(uid, 'stale')).toBeNull()
    expect(store.get(uid)?.status).toBe('waiting')
  } finally {
    store.dispose()
  }
})

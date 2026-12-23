import { describe, expect, it } from 'vitest'
import {
  createAssistantService,
  type AssistantPlan,
  type AssistantTransport,
  validateAssistantPlan
} from './assistant-service'

const context = {
  evidence: [
    {
      uid: 'u1',
      number: 11,
      title: '整理资料',
      status: 'planned' as const,
      snoozedUntil: null,
      updatedAt: 1_700_000_000_000
    },
    {
      uid: 'paused',
      number: 12,
      title: '暂停项目',
      status: 'waiting' as const,
      snoozedUntil: null,
      updatedAt: 1_700_000_000_100
    }
  ],
  candidateBot: { id: 'bot-1', name: '已连接助理' },
  model: { name: '当前 Orca 模型', calls: 'unknown' as const, cost: 'unknown' as const },
  now: 1_700_000_001_000
}

const rawPlan = {
  goal: '整理资料并给出下一步',
  rationale: '近期开放事项刚更新且没有暂停标记',
  references: [{ uid: 'u1' }],
  candidate_bot: context.candidateBot,
  model: context.model,
  expected_calls: 'unknown',
  expected_cost: 'unknown',
  side_effects: ['向事项回传成果摘要'],
  requires_confirmation: true
}

function plan(): AssistantPlan {
  const result = validateAssistantPlan(rawPlan, context)
  if (result.kind !== 'valid') throw new Error(result.reason)
  return result.plan
}

function transport(overrides: Partial<AssistantTransport> = {}): AssistantTransport {
  return {
    comment: async () => ({ kind: 'done', result: { eventId: 'e1' } }),
    setStatus: async () => ({ kind: 'done' }),
    read: async () => ({ kind: 'read', value: { item: { status: 'working', closeNote: null } } }),
    ...overrides
  }
}

describe('assistant service adapter', () => {
  it('validates structured model plans against allowed evidence and model', () => {
    const result = validateAssistantPlan(JSON.stringify(rawPlan), context)
    expect(result.kind).toBe('valid')
    if (result.kind === 'valid') {
      expect(result.plan.references[0]?.uid).toBe('u1')
      expect(result.plan.requires_confirmation).toBe(true)
    }
  })

  it('rejects a paused reference and an unconfirmed side effect plan', async () => {
    const paused = validateAssistantPlan({ ...rawPlan, references: [{ uid: 'paused' }] }, context)
    expect(paused.kind).toBe('invalid')
    const calls: string[] = []
    const service = createAssistantService(
      transport({
        comment: async () => {
          calls.push('comment')
          return { kind: 'done' }
        }
      })
    )
    const receipt = await service.execute(plan(), false, 'request-1')
    expect(receipt.state).toBe('failed')
    expect(receipt.reason).toContain('明确确认')
    expect(calls).toEqual([])
  })

  it('calls the real transport only after explicit confirmation and keeps receipt', async () => {
    const calls: Array<{ uid: string; requestId: string; text: string }> = []
    const service = createAssistantService(
      transport({
        comment: async (uid, text, extra) => {
          calls.push({ uid, requestId: extra.requestId, text })
          return { kind: 'done', result: { eventId: 'event-7' } }
        }
      })
    )
    const receipt = await service.execute(plan(), true, 'request-7')
    expect(receipt).toMatchObject({
      requestId: 'request-7',
      itemUid: 'u1',
      eventId: 'event-7',
      state: 'queued',
      model: '当前 Orca 模型'
    })
    expect(calls[0]?.text).toContain('goal=整理资料并给出下一步')
  })

  it('preserves old revision when the user changes the goal and can retry', async () => {
    const service = createAssistantService(transport())
    const oldPlan = plan()
    const changed = service.revise(oldPlan, {
      ...oldPlan,
      goal: '只整理前三秒',
      revision: 1
    })
    expect(oldPlan.revision).toBe(1)
    expect(changed.revision).toBe(2)
    expect(changed.goal).toContain('前三秒')
    const retry = await service.retry(changed, 'request-8')
    expect(retry.revision).toBe(2)
    expect(retry.state).toBe('queued')
  })

  it('maps pause, cancel, observe, timeout and unknown delivery explicitly', async () => {
    const service = createAssistantService(
      transport({
        read: async () => ({
          kind: 'read',
          value: { item: { status: 'waiting', closeNote: null } }
        }),
        comment: async () => ({ kind: 'unknown' })
      })
    )
    const unknown = await service.execute(plan(), true, 'request-u')
    expect(unknown.state).toBe('failed')
    expect(unknown.reason).toContain('结果未知')
    const working = { ...unknown, state: 'queued' as const }
    expect((await service.observe(working)).state).toBe('paused')
    expect((await service.pause(working)).state).toBe('paused')
    expect((await service.cancel(working)).state).toBe('canceled')
  })

  it('degrades paid plans and model mismatches without sending', async () => {
    const calls: string[] = []
    const service = createAssistantService(
      transport({
        comment: async () => {
          calls.push('sent')
          return { kind: 'done' }
        }
      })
    )
    const paid = { ...plan(), expected_cost: 'paid' as const }
    expect((await service.execute(paid, true, 'request-p')).reason).toContain('付费')
    expect(calls).toEqual([])
    expect(validateAssistantPlan({ ...rawPlan, model: { name: 'other' } }, context).kind).toBe(
      'invalid'
    )
  })
})

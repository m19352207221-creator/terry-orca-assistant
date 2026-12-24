import { describe, expect, it } from 'vitest'
import { chooseAssistantRoute } from './assistant-routing'
import { recordRoutingOutcome, recordRoutingRework } from './routing-learning'
import {
  emptyPortableMemory,
  exportPortableMemory,
  importPortableMemory
} from './native-assistant-policy'
import type { Target } from './call-plan'

const target = (botId: string, bot: string, title: string): Target => ({
  bot,
  agent: 'codex',
  model: 'gpt-6.3-astra',
  item: {
    uid: botId + '-item',
    number: 1,
    title,
    status: 'planned',
    snoozedUntil: null,
    updatedAt: 1,
    lastActivityAt: 1,
    owner: { botId, name: null },
    chat: { id: botId + '-chat', kind: 'home', title: null },
    version: 1,
    links: [],
    description: null,
    doneMeans: null,
    madeBy: null,
    question: null,
    closeNote: null,
    wait: null,
    lastEventId: 'e1',
    othersLastEventId: 'e1',
    createdAt: 1,
    closedAt: null
  }
})

describe('assistant routing and learning', () => {
  it('selects a unique matching Bot instead of the first online Bot', () => {
    const result = chooseAssistantRoute('整理工具选型证据', [
      target('review', '评测 Bot', '整理工具选型和证据'),
      target('shoot', '拍摄 Bot', '检查样品短片前三秒')
    ])
    expect(result.kind).toBe('selected')
    if (result.kind === 'selected') {
      expect(result.botId).toBe('review')
    }
  })

  it('does not silently choose when candidates tie', () => {
    const result = chooseAssistantRoute('给我建议', [
      target('a', '甲 Bot', '整理资料'),
      target('b', '乙 Bot', '整理资料')
    ])
    expect(result.kind).toBe('ambiguous')
  })

  it('lets a project-isolated success break an otherwise equal tie', () => {
    const result = chooseAssistantRoute(
      '整理资料',
      [target('a', '甲 Bot', '整理资料'), target('b', '乙 Bot', '整理资料')],
      [
        {
          project: 'b-item',
          category: 'summary',
          botId: 'b',
          successes: 2,
          failures: 0,
          reworks: 0,
          lastUsed: 1
        }
      ]
    )
    expect(result.kind).toBe('selected')
    if (result.kind === 'selected') {
      expect(result.botId).toBe('b')
    }
  })

  it('uses a prior successful route and keeps stats isolated by project and category', () => {
    const plan = {
      version: 1 as const,
      revision: 1,
      goal: '整理一份摘要',
      rationale: '依据',
      references: [{ uid: 'project-a', number: 1, title: '摘要' }],
      candidate_bot: { id: 'review', name: '评测 Bot' },
      model: { name: 'gpt-6.3-astra', calls: 'unknown' as const, cost: 'unknown' as const },
      expected_calls: 'unknown' as const,
      expected_cost: 'unknown' as const,
      side_effects: [],
      requires_confirmation: true as const
    }
    let memory = emptyPortableMemory()
    memory = recordRoutingOutcome(memory, plan, { requestId: 'request-a1', state: 'succeeded' })
    memory = recordRoutingOutcome(memory, plan, { requestId: 'request-a1', state: 'succeeded' })
    expect(memory.routing_stats).toHaveLength(1)
    expect(memory.routing_stats?.[0]?.successes).toBe(1)
    memory = recordRoutingRework(memory, plan, 'request-a2')
    expect(memory.routing_stats?.[0]?.reworks).toBe(1)
    const restored = importPortableMemory(exportPortableMemory(memory))
    expect(restored.routing_stats?.[0]?.botId).toBe('review')
    expect(restored.routing_stats?.[0]?.requests).toEqual(['request-a1', 'request-a2'])
  })

  it('allows learning to be paused', () => {
    const plan = {
      version: 1 as const,
      revision: 1,
      goal: '检查短片',
      rationale: '依据',
      references: [{ uid: 'project-b', number: 1, title: '检查' }],
      candidate_bot: { id: 'shoot', name: '拍摄 Bot' },
      model: { name: 'gpt-6.3-astra', calls: 'unknown' as const, cost: 'unknown' as const },
      expected_calls: 'unknown' as const,
      expected_cost: 'unknown' as const,
      side_effects: [],
      requires_confirmation: true as const
    }
    const memory = {
      ...emptyPortableMemory(),
      confirmed_preferences: { 'learning.enabled': 'false' }
    }
    expect(
      recordRoutingOutcome(memory, plan, { requestId: 'request-b1', state: 'succeeded' })
    ).toBe(memory)
  })
})

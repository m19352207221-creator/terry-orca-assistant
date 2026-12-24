import { describe, expect, it } from 'vitest'
import {
  MAX_LEARNING_ENTRIES,
  clearLearning,
  exportLearning,
  importLearning,
  learningBasis,
  learningLines,
  learningScore,
  recordCorrection,
  recordTerminalOutcome,
  revokeLearning,
  type LearningEntry
} from './routing-feedback'
import { safeLearningEntries } from './routing-memory'
import {
  emptyPortableMemory,
  exportPortableMemory,
  importPortableMemory
} from './native-assistant-policy'
import { botExclusion } from './bot-capability'

const scope = { project: 'item-a', category: 'summary', botId: 'bot-a' }
const other = { project: 'item-b', category: 'summary', botId: 'bot-a' }
const on = {}

describe('revocable feedback learning', () => {
  it('learns only from terminal receipts and counts a request id once', () => {
    let list: LearningEntry[] = []
    list = recordTerminalOutcome(list, on, {
      scope,
      requestId: 'request-a1',
      state: 'running',
      at: 1
    })
    expect(list).toEqual([])
    list = recordTerminalOutcome(list, on, {
      scope,
      requestId: 'request-a1',
      state: 'succeeded',
      at: 2
    })
    list = recordTerminalOutcome(list, on, {
      scope,
      requestId: 'request-a1',
      state: 'succeeded',
      at: 3
    })
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      source: 'terminal-receipt',
      kind: 'outcome',
      at: 2,
      revoked: false,
      revokedAt: null
    })
    expect(learningScore(list, scope)).toBe(2)
  })

  it('keeps a correction with its source, time and scope, and refuses a temporary instruction', () => {
    let list: LearningEntry[] = []
    list = recordCorrection(list, on, {
      scope,
      requestId: 'request-c1',
      at: 10,
      note: '这个项目以后先找甲 Bot'
    })
    expect(list[0]).toMatchObject({
      source: 'user-correction',
      kind: 'correction',
      at: 10,
      scope,
      revoked: false
    })
    const before = list
    list = recordCorrection(list, on, {
      scope,
      requestId: 'request-c2',
      at: 11,
      note: '这次只看开头',
      temporary: true
    })
    expect(list).toBe(before)
  })

  it('revokes one entry without touching the others and stops citing it', () => {
    let list = recordTerminalOutcome([], on, {
      scope,
      requestId: 'request-a1',
      state: 'succeeded',
      at: 1
    })
    list = recordTerminalOutcome(list, on, {
      scope,
      requestId: 'request-a2',
      state: 'failed',
      at: 2
    })
    const revoked = revokeLearning(list, list[0]!.id, 99)
    expect(revoked).toHaveLength(2)
    expect(revoked[0]).toMatchObject({ revoked: true, revokedAt: 99 })
    expect(revoked[1]?.revoked).toBe(false)
    expect(learningBasis(revoked, scope).map((entry) => entry.requestId)).toEqual(['request-a2'])
    expect(learningScore(revoked, scope)).toBe(-1)
  })

  it('isolates learning by project, category and bot', () => {
    const list = recordTerminalOutcome([], on, {
      scope,
      requestId: 'request-a1',
      state: 'succeeded',
      at: 1
    })
    expect(learningScore(list, scope)).toBe(2)
    expect(learningScore(list, other)).toBe(0)
    expect(learningScore(list, { ...scope, category: 'checklist' })).toBe(0)
    expect(learningScore(list, { ...scope, botId: 'bot-b' })).toBe(0)
  })

  it('pauses learning without losing what was already learned', () => {
    const list = recordTerminalOutcome([], on, {
      scope,
      requestId: 'request-a1',
      state: 'succeeded',
      at: 1
    })
    const paused = { 'learning.enabled': 'false' }
    expect(
      recordTerminalOutcome(list, paused, {
        scope,
        requestId: 'request-a2',
        state: 'succeeded',
        at: 2
      })
    ).toEqual(list)
    expect(
      recordCorrection(list, paused, {
        scope,
        requestId: 'request-c1',
        at: 3,
        note: '纠正'
      })
    ).toEqual(list)
  })

  it('clears one project scope or everything', () => {
    let list = recordTerminalOutcome([], on, {
      scope,
      requestId: 'request-a1',
      state: 'succeeded',
      at: 1
    })
    list = recordTerminalOutcome(list, on, {
      scope: other,
      requestId: 'request-b1',
      state: 'succeeded',
      at: 2
    })
    expect(clearLearning(list, { project: 'item-a', category: 'summary' })).toHaveLength(1)
    expect(clearLearning(list)).toEqual([])
  })

  it('round-trips an export through a validated import', () => {
    let list = recordTerminalOutcome([], on, {
      scope,
      requestId: 'request-a1',
      state: 'succeeded',
      at: 1
    })
    list = recordCorrection(list, on, {
      scope,
      requestId: 'request-c1',
      at: 2,
      note: '纠正'
    })
    list = revokeLearning(list, list[1]!.id, 3)
    expect(importLearning(exportLearning(list))).toEqual(list)
    expect(learningLines(list)[0]).toContain('已撤销')
  })

  it('rejects an unusable learning file instead of repairing it', () => {
    expect(() => importLearning('not json')).toThrow()
    expect(() =>
      importLearning('{"version":2,"kind":"orca-assistant-learning","entries":[]}')
    ).toThrow()
    expect(() =>
      importLearning('{"version":1,"kind":"orca-assistant-learning","entries":[{"id":"bad"}]}')
    ).toThrow()
    expect(safeLearningEntries([{ id: 'bad' }])).toEqual([])
  })

  it('keeps learning inside the portable memory file', () => {
    const list = recordTerminalOutcome([], on, {
      scope,
      requestId: 'request-a1',
      state: 'succeeded',
      at: 1
    })
    const memory = { ...emptyPortableMemory(), routing_feedback: list }
    const restored = importPortableMemory(exportPortableMemory(memory))
    expect(restored.routing_feedback).toEqual(list)
  })

  it('never lets learning widen authority, budget or privacy', () => {
    const list = recordCorrection([], on, {
      scope: { project: 'item-a', category: 'summary', botId: 'bot-private' },
      requestId: 'request-c1',
      at: 1,
      note: '以后都交给这个私人 Bot'
    })
    expect(
      learningScore(list, { project: 'item-a', category: 'summary', botId: 'bot-private' })
    ).toBe(3)
    expect(
      botExclusion(
        {
          botId: 'bot-private',
          botName: '私人 Bot',
          model: 'gpt-6.3-astra',
          agent: 'codex',
          paused: false,
          closed: false,
          privateProject: true,
          acceptsProjectDispatch: true,
          permissionMode: 'ask',
          budgetLimit: 100,
          budgetUsed: 0,
          verifiable: true
        },
        { permission: 'read-only', budget: 1 }
      )
    ).toBe('私人或仅可查看的 Bot 不参与派工')
  })

  it('bounds the stored entries', () => {
    let list: LearningEntry[] = []
    for (let index = 0; index < MAX_LEARNING_ENTRIES + 5; index++) {
      list = recordTerminalOutcome(list, on, {
        scope,
        requestId: 'request-' + index.toString().padStart(6, '0'),
        state: 'succeeded',
        at: index + 1
      })
    }
    expect(list).toHaveLength(MAX_LEARNING_ENTRIES)
    expect(learningScore(list, scope)).toBe(5)
  })
})

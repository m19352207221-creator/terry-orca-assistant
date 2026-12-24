import { describe, expect, it } from 'vitest'
import {
  MAX_PARALLEL,
  composeTaskGraph,
  executionWaves,
  splitClauses,
  validateTaskGraph,
  type TaskGraph
} from './task-graph'

const spec = (id: string, dependsOn: string[] = []) => ({
  id,
  botId: 'bot-' + id,
  botName: 'Bot ' + id,
  agent: 'codex',
  model: 'gpt-6.3-astra',
  goal: '整理 ' + id,
  evidenceUid: 'item-' + id,
  evidenceTitle: '事项 ' + id,
  permission: 'read-only' as const,
  budget: 1,
  dependsOn,
  sideEffect: false
})

const graph = (subtasks: ReturnType<typeof spec>[], patch: Partial<TaskGraph> = {}): TaskGraph => ({
  version: 1,
  graphId: 'graph-0001',
  revision: 1,
  createdAt: 1,
  parentGoal: '目标',
  budgetCap: 10,
  maxParallel: MAX_PARALLEL,
  subtasks,
  ...patch
})

describe('task graph', () => {
  it('chains sequential markers and keeps parallel markers independent', () => {
    expect(splitClauses('先让甲整理，再让乙核对')).toEqual([
      { text: '让甲整理', after: null },
      { text: '让乙核对', after: 0 }
    ])
    expect(splitClauses('让甲整理，同时让乙核对')).toEqual([
      { text: '让甲整理', after: null },
      { text: '让乙核对', after: null }
    ])
    expect(splitClauses('只做一件事')).toEqual([{ text: '只做一件事', after: null }])
  })

  it('orders waves by dependency and keeps independent subtasks in one wave', () => {
    const ordered = graph([spec('s1'), spec('s2', ['s1']), spec('s3')])
    expect(executionWaves(ordered)).toEqual([['s1', 's3'], ['s2']])
  })

  it('rejects a cycle, a duplicate id, an unusable budget and a non read-only subtask', () => {
    expect(validateTaskGraph(graph([spec('s1', ['s2']), spec('s2', ['s1'])])).kind).toBe('invalid')
    expect(validateTaskGraph(graph([spec('s1'), spec('s1')])).kind).toBe('invalid')
    expect(validateTaskGraph(graph([spec('s1')], { budgetCap: 0 })).kind).toBe('invalid')
    expect(validateTaskGraph(graph([{ ...spec('s1'), budget: 0 }])).kind).toBe('invalid')
    const paid = { ...spec('s1'), permission: 'write' as unknown as 'read-only' }
    expect(validateTaskGraph(graph([paid])).kind).toBe('invalid')
  })

  it('stops the whole graph when a clause has no unique eligible bot', () => {
    const result = composeTaskGraph({
      graphId: 'graph-0001',
      revision: 1,
      now: 1,
      utterance: '先让甲整理，再让乙核对',
      requirement: { permission: 'read-only', budget: 1 },
      budgetCap: 5,
      assign: (clause) =>
        clause.text.includes('乙')
          ? { kind: 'unresolved', reason: '多个候选 Bot 匹配度相同' }
          : {
              kind: 'assigned',
              botId: 'bot-a',
              botName: '甲 Bot',
              agent: 'codex',
              model: 'gpt-6.3-astra',
              evidenceUid: 'item-a',
              evidenceTitle: '事项 A'
            }
    })
    expect(result.kind).toBe('invalid')
    if (result.kind === 'invalid') {
      expect(result.reason).toContain('多个候选 Bot 匹配度相同')
    }
  })

  it('composes a dependent graph from the confirmed words', () => {
    const result = composeTaskGraph({
      graphId: 'graph-0002',
      revision: 1,
      now: 1,
      utterance: '先让甲整理，然后让乙核对',
      requirement: { permission: 'read-only', budget: 1 },
      budgetCap: 5,
      assign: (clause) => ({
        kind: 'assigned',
        botId: clause.text.includes('甲') ? 'bot-a' : 'bot-b',
        botName: clause.text.includes('甲') ? '甲 Bot' : '乙 Bot',
        agent: 'codex',
        model: 'gpt-6.3-astra',
        evidenceUid: clause.text.includes('甲') ? 'item-a' : 'item-b',
        evidenceTitle: '事项'
      })
    })
    expect(result.kind).toBe('valid')
    if (result.kind === 'valid') {
      expect(result.graph.subtasks.map((subtask) => subtask.dependsOn)).toEqual([[], ['s1']])
      expect(result.graph.maxParallel).toBe(MAX_PARALLEL)
    }
  })
  it('marks an outward clause and leaves a read-only clause alone', () => {
    const result = composeTaskGraph({
      graphId: 'graph-0003',
      revision: 1,
      now: 1,
      utterance: '整理甲，同时发送结论',
      requirement: { permission: 'read-only', budget: 1 },
      budgetCap: 5,
      assign: () => ({
        kind: 'assigned',
        botId: 'bot-a',
        botName: '甲 Bot',
        agent: 'codex',
        model: 'gpt-6.3-astra',
        evidenceUid: 'item-a',
        evidenceTitle: '事项 A'
      })
    })
    expect(result.kind).toBe('valid')
    if (result.kind === 'valid') {
      expect(result.graph.subtasks.map((subtask) => subtask.sideEffect)).toEqual([false, true])
    }
  })
})

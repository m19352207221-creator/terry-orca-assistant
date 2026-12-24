import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { planTaskGraph } from './assistant-graph-plan'
import type { BotCapability } from './bot-capability'
import type { Target } from './call-plan'
import type { LearningEntry } from './routing-feedback'
import type { AssignmentIntent } from './assistant-assignment-intent'

const now = 1735000000000

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(now)
})
afterEach(() => vi.restoreAllMocks())

const target = (botId: string, bot: string, title: string): Target => ({
  bot,
  agent: 'codex',
  model: 'gpt-6.3-astra',
  item: {
    uid: `${botId}-item`,
    number: 1,
    title,
    status: 'planned',
    snoozedUntil: null,
    updatedAt: 1,
    lastActivityAt: 1,
    owner: { botId, name: null },
    chat: { id: `${botId}-chat`, kind: 'home', title: null },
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

const capability = (botId: string, patch: Partial<BotCapability> = {}): BotCapability => ({
  botId,
  botName: `${botId} Bot`,
  model: 'gpt-6.3-astra',
  agent: 'codex',
  paused: false,
  closed: false,
  contractVersion: 2,
  projectId: 'test-project',
  privacyScope: 'public',
  readOnly: true,
  productionOutbound: false,
  allowedProjectIds: ['test-project'],
  source: 'owner-manifest',
  updatedAt: now,
  privateProject: false,
  acceptsProjectDispatch: true,
  permissionMode: 'ask',
  budgetLimit: 10,
  budgetUsed: 0,
  verifiable: true,
  ...patch
})

const plan = (input: {
  utterance: string
  scope: readonly Target[]
  capabilities: readonly BotCapability[]
  learning?: readonly LearningEntry[]
  assignment?: AssignmentIntent
  budgetCap?: number
  previousGoal?: string
}) =>
  planTaskGraph({
    graphId: 'graph-0001',
    revision: 1,
    now: 1,
    ...input
  })

describe('task graph planning over the capability directory', () => {
  it('composes one subtask for a unique eligible Bot', () => {
    const result = plan({
      utterance: '整理评测',
      scope: [target('review', '评测 Bot', '工具选型'), target('shoot', '拍摄 Bot', '样品短片')],
      capabilities: [capability('review'), capability('shoot')]
    })
    expect(result.kind).toBe('ready')
    if (result.kind === 'ready') {
      expect(result.graph.subtasks).toHaveLength(1)
      expect(result.graph.subtasks[0]?.botId).toBe('review')
      expect(result.graph.subtasks[0]?.evidenceUid).toBe('review-item')
      expect(result.graph.subtasks[0]?.permission).toBe('read-only')
      expect(result.excluded).toEqual([])
    }
  })

  it('chooses the stable candidate on a tie in the same project', () => {
    const result = plan({
      utterance: '整理资料',
      scope: [target('b', '乙 Bot', '整理资料'), target('a', '甲 Bot', '整理资料')],
      capabilities: [capability('b'), capability('a')]
    })
    expect(result.kind).toBe('ready')
    if (result.kind === 'ready') {
      expect(result.graph.subtasks[0]).toMatchObject({
        botId: 'a',
        routeReason: expect.stringContaining('同分')
      })
    }
  })

  it('lets a cited correction break a tie without granting any authority', () => {
    const learning: LearningEntry[] = [
      {
        id: 'C-request-0001',
        kind: 'correction',
        source: 'user-correction',
        scope: { project: 'b-item', category: 'summary', botId: 'b' },
        requestId: 'request-0001',
        at: 1,
        weight: 3,
        note: '这类摘要以后先给乙',
        revoked: false,
        revokedAt: null
      }
    ]
    const result = plan({
      utterance: '整理资料',
      scope: [target('a', '甲 Bot', '整理资料'), target('b', '乙 Bot', '整理资料')],
      capabilities: [capability('a'), capability('b')],
      learning
    })
    expect(result.kind).toBe('ready')
    if (result.kind === 'ready') {
      expect(result.graph.subtasks[0]?.botId).toBe('b')
      expect(result.graph.subtasks[0]?.permission).toBe('read-only')
    }
  })

  it('refuses every clause when no Bot can be verified, and says why', () => {
    const result = plan({
      utterance: '整理评测',
      scope: [target('review', '评测 Bot', '工具选型')],
      capabilities: [
        capability('review', { privateProject: 'unknown', acceptsProjectDispatch: 'unknown' })
      ]
    })
    expect(result.kind).toBe('refused')
    if (result.kind === 'refused') {
      expect(result.reason).toContain('无法核对')
      expect(result.excluded.map((entry) => entry.reason)).toContain('无法核对是否为私人项目')
    }
  })

  it('excludes paused, closed, private, undispatchable, unpermitted, over-budget and unverifiable Bots', () => {
    const result = plan({
      utterance: '整理评测',
      scope: [target('review', '评测 Bot', '工具选型')],
      capabilities: [
        capability('paused', { paused: true }),
        capability('closed', { closed: true }),
        capability('private', { privateProject: true }),
        capability('nodispatch', { acceptsProjectDispatch: false }),
        capability('nopermission', { permissionMode: 'auto' }),
        capability('overbudget', { budgetLimit: 1, budgetUsed: 1 }),
        capability('unverifiable', { verifiable: false })
      ]
    })
    expect(result.kind).toBe('refused')
    if (result.kind === 'refused') {
      expect(result.excluded.map((entry) => entry.botId).sort()).toEqual([
        'closed',
        'nodispatch',
        'nopermission',
        'overbudget',
        'paused',
        'private',
        'unverifiable'
      ])
    }
  })

  it('keeps parallel clauses independent and chains sequential ones', () => {
    const parallel = plan({
      utterance: '整理评测，同时检查拍摄',
      scope: [target('review', '评测 Bot', '工具选型'), target('shoot', '拍摄 Bot', '样品短片')],
      capabilities: [capability('review'), capability('shoot')]
    })
    expect(parallel.kind).toBe('ready')
    if (parallel.kind === 'ready') {
      expect(parallel.graph.subtasks.map((subtask) => subtask.dependsOn)).toEqual([[], []])
      expect(parallel.graph.subtasks.map((subtask) => subtask.botId)).toEqual(['review', 'shoot'])
    }
    const chained = plan({
      utterance: '先整理评测，再检查拍摄',
      scope: [target('review', '评测 Bot', '工具选型'), target('shoot', '拍摄 Bot', '样品短片')],
      capabilities: [capability('review'), capability('shoot')]
    })
    expect(chained.kind).toBe('ready')
    if (chained.kind === 'ready') {
      expect(chained.graph.subtasks.map((subtask) => subtask.dependsOn)).toEqual([[], ['s1']])
    }
  })

  it('refuses an outward clause under a read-only contract', () => {
    const result = plan({
      utterance: '整理评测，同时发送结论',
      scope: [target('review', '评测 Bot', '工具选型')],
      capabilities: [capability('review')]
    })
    expect(result.kind).toBe('refused')
  })

  it('refuses a Bot whose model or subscription is not confirmed', () => {
    const result = plan({
      utterance: '整理评测',
      scope: [target('review', '评测 Bot', '工具选型')],
      capabilities: [capability('review', { model: null })]
    })
    expect(result.kind).toBe('refused')
    if (result.kind === 'refused') {
      expect(result.reason).toContain('无法核对')
    }
  })

  it('selects by approved duties and joins independent results without a third assignment', () => {
    const result = plan({
      utterance:
        '请给手机助理的任务进度页拟一版按钮和状态文案，再独立列出断网重连后防重复交付的验收用例，合并给我',
      scope: [target('ux', '甲 Bot', '任务'), target('qa', '乙 Bot', '任务')],
      capabilities: [
        capability('qa', { duties: ['断网重连', '验收用例'] }),
        capability('ux', { duties: ['状态文案', '按钮'] })
      ]
    })
    expect(result.kind).toBe('ready')
    if (result.kind === 'ready') {
      expect(result.graph.subtasks.map(({ botId, dependsOn }) => ({ botId, dependsOn }))).toEqual([
        { botId: 'ux', dependsOn: [] },
        { botId: 'qa', dependsOn: [] }
      ])
    }
  })

  it('keeps a composite goal on one eligible item when one unit covers it, and refuses a cross-project tie', () => {
    const input = {
      scope: [target('a', '甲 Bot', '按钮文案和状态说明')],
      capabilities: [capability('a', { budgetLimit: 1 })]
    }
    expect(plan({ ...input, utterance: '拟按钮文案，同时写状态说明', budgetCap: 1 })).toMatchObject(
      {
        kind: 'ready',
        graph: { subtasks: [expect.objectContaining({ botId: 'a', budget: 1 })] }
      }
    )
    expect(
      plan({
        ...input,
        utterance: '拟按钮文案',
        budgetCap: 0
      })
    ).toMatchObject({ kind: 'refused' })
    expect(
      plan({
        scope: [...input.scope, target('b', '乙 Bot', '按钮文案和状态说明')],
        capabilities: [
          ...input.capabilities,
          capability('b', { projectId: 'other', allowedProjectIds: ['other'] })
        ],
        utterance: '拟按钮文案'
      })
    ).toMatchObject({ kind: 'refused', reason: expect.stringContaining('项目范围') })
  })

  it('honors a correction, removes a named exclusion and refuses unavailable explicit candidates', () => {
    const common = {
      scope: [target('a', '甲 Bot', '按钮文案'), target('b', '乙 Bot', '事项')],
      capabilities: [capability('a', { botName: '甲 Bot' }), capability('b', { botName: '乙 Bot' })]
    }
    expect(plan({ ...common, utterance: '改用乙 Bot', previousGoal: '拟按钮文案' })).toMatchObject({
      kind: 'ready',
      graph: { subtasks: [expect.objectContaining({ botId: 'b', goal: '拟按钮文案' })] }
    })
    const cases = [
      ['让乙 Bot 来拟按钮文案', 'b'],
      ['排除甲 Bot，拟按钮文案', 'b'],
      ['取消指定，拟按钮文案', 'a']
    ] as const
    for (const [utterance, botId] of cases) {
      const decision = plan({
        ...common,
        utterance,
        assignment: { botId: 'b', excludedBotIds: [] }
      })
      expect(decision).toMatchObject({
        kind: 'ready',
        graph: { subtasks: [expect.objectContaining({ botId })] }
      })
    }
    expect(
      plan({
        ...common,
        capabilities: [common.capabilities[0]!, { ...common.capabilities[1]!, paused: true }],
        utterance: '指定乙 Bot，拟按钮文案'
      })
    ).toMatchObject({ kind: 'refused', reason: expect.stringContaining('已暂停') })
    expect(plan({ ...common, utterance: '指定不存在的 Bot，拟按钮文案' })).toMatchObject({
      kind: 'refused',
      reason: expect.stringContaining('找不到')
    })
  })
})

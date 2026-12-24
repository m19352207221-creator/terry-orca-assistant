import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { botExclusion, eligibleBots, type BotCapability } from './bot-capability'

const now = 1735000000000

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(now)
})
afterEach(() => vi.restoreAllMocks())

const entry = (patch: Partial<BotCapability> = {}): BotCapability => ({
  botId: 'bot-a',
  botName: '甲 Bot',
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

const requirement = { permission: 'read-only', budget: 1 } as const

describe('bot capability filter', () => {
  it('keeps a fully verified bot', () => {
    expect(botExclusion(entry(), requirement)).toBeNull()
    expect(eligibleBots([entry()], requirement).eligible).toHaveLength(1)
  })

  it('excludes paused, closed, private, non-dispatching, unpermitted, over-budget and unverifiable bots', () => {
    const cases: Array<[Partial<BotCapability>, string]> = [
      [{ paused: true }, '已暂停'],
      [{ closed: true }, '已关闭或离线'],
      [{ privateProject: true }, '私人'],
      [{ privateProject: 'unknown' }, '无法核对是否为私人项目'],
      [{ acceptsProjectDispatch: false }, '不允许接收项目派工'],
      [{ acceptsProjectDispatch: 'unknown' }, '无法核对是否允许项目派工'],
      [{ permissionMode: null }, '无法核对权限'],
      [{ permissionMode: 'full-access' }, '缺少只读权限'],
      [{ budgetLimit: null }, '预算未知'],
      [{ budgetUsed: 10 }, '超出预算'],
      [{ verifiable: false }, '无法核验事项']
    ]
    for (const [patch, reason] of cases) {
      expect(botExclusion(entry(patch), requirement)).toContain(reason)
    }
  })

  it('reports every excluded bot with its reason and never promotes one', () => {
    const result = eligibleBots(
      [entry(), entry({ botId: 'bot-b', botName: '乙 Bot', paused: true })],
      requirement
    )
    expect(result.eligible.map((bot) => bot.botId)).toEqual(['bot-a'])
    expect(result.excluded).toEqual([{ botId: 'bot-b', botName: '乙 Bot', reason: '已暂停' }])
  })

  it('refuses a bot whose remaining budget cannot cover the subtask', () => {
    expect(botExclusion(entry({ budgetLimit: 5, budgetUsed: 5 }), requirement)).toBe('超出预算')
    expect(botExclusion(entry({ budgetLimit: 5, budgetUsed: 4 }), requirement)).toBeNull()
  })
})

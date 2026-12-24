import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import { phoneBotSchema } from '../bots/host-bots-operations'
import type { HomeBotRow } from '../home/bots/home-bot-rows'
import { botCapabilityDirectory } from './assistant-capability-directory'
import { eligibleBots } from './bot-capability'
import { planTaskGraph } from './assistant-graph-plan'
import type { Target } from './call-plan'

const now = 1735000000000

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(now)
})
afterEach(() => vi.restoreAllMocks())

const HOST = 'host-1'
const requirement = { permission: 'read-only', budget: 1, projectId: 'project-367' } as const

/** One Bot as a host's `bots.list` sends it, plus whatever else that host may state about it. */
const hostRecord = (id: string, stated?: Record<string, unknown>) => ({
  id,
  name: id + ' Bot',
  folder: id,
  projectId: 'project-367',
  folderWorkspaceId: 'ws-' + id,
  hostId: 'local',
  avatar: null,
  paused: false,
  agent: 'codex',
  permissionMode: 'ask',
  launch: { model: 'gpt-6.3-astra' },
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'chat-' + id,
  createdAt: 1,
  updatedAt: 2,
  ...(stated ? { assistantDispatch: stated } : {})
})

const row = (
  id: string,
  stated?: Record<string, unknown>,
  also?: Record<string, unknown>
): HomeBotRow => ({
  kind: 'bot',
  key: 'bot:' + id,
  placeKey: HOST,
  computerKey: HOST,
  pairedHostId: HOST,
  executionHost: LOCAL_EXECUTION_HOST_ID,
  hostLabel: '电脑',
  title: id + ' Bot',
  preview: '',
  age: null,
  unread: false,
  needsYou: 0,
  activityAt: 1,
  bot: phoneBotSchema.parse({ ...hostRecord(id, stated), ...also }),
  dot: null,
  line: null,
  asking: false
})

const target = (botId: string, title: string): Target => ({
  bot: botId + ' Bot',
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
    chat: { id: 'chat-' + botId, kind: 'home', title: null },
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

const directory = (rows: readonly HomeBotRow[], readable: readonly string[] = []) =>
  botCapabilityDirectory(rows, HOST, new Set(readable))

const stated = {
  version: 2,
  privacyScope: 'public',
  acceptsProjectDispatch: true,
  budgetLimit: 5,
  budgetUsed: 1,
  allowedProjectIds: ['project-367'],
  readOnly: true,
  productionOutbound: false,
  source: 'owner-manifest',
  updatedAt: now
}

describe('capability directory over real bots.list records', () => {
  it('keeps every Bot out and names the fields when the host states none', () => {
    const result = directory([row('review'), row('shoot')], ['review', 'shoot'])
    expect(result.hostUnstated).toEqual([
      'privacyScope',
      'acceptsProjectDispatch',
      'budgetLimit',
      'budgetUsed',
      'allowedProjectIds',
      'readOnly',
      'productionOutbound',
      'source',
      'updatedAt'
    ])
    const { eligible, excluded } = eligibleBots(result.entries, requirement)
    expect(eligible).toEqual([])
    expect(excluded.map((entry) => entry.reason)).toEqual([
      '无法核对是否为私人项目',
      '无法核对是否为私人项目'
    ])
  })

  it('admits a public, dispatchable Bot whose stated budget covers the subtask', () => {
    const result = directory([row('review', stated)], ['review'])
    expect(result.hostUnstated).toEqual([])
    const { eligible, excluded } = eligibleBots(result.entries, requirement)
    expect(excluded).toEqual([])
    expect(eligible).toHaveLength(1)
    expect(eligible[0]).toMatchObject({
      botId: 'review',
      botName: 'review Bot',
      model: 'gpt-6.3-astra',
      agent: 'codex',
      paused: false,
      closed: false,
      privateProject: false,
      acceptsProjectDispatch: true,
      permissionMode: 'ask',
      budgetLimit: 5,
      budgetUsed: 1,
      verifiable: true
    })
  })

  it('excludes a private Bot, a Bot that refuses project dispatch and one over budget', () => {
    const result = directory(
      [
        row('private', { ...stated, privacyScope: 'private' }),
        row('refuses', { ...stated, acceptsProjectDispatch: false }),
        row('spent', { ...stated, budgetLimit: 1, budgetUsed: 1 })
      ],
      ['private', 'refuses', 'spent']
    )
    const { eligible, excluded } = eligibleBots(result.entries, requirement)
    expect(eligible).toEqual([])
    expect(excluded.map((entry) => entry.reason)).toEqual([
      '私人或仅可查看的 Bot 不参与派工',
      '不允许接收项目派工',
      '超出预算'
    ])
  })

  it('refuses a field the host leaves out or states with the wrong type', () => {
    const { budgetUsed: _unused, ...withoutUsed } = stated
    const result = directory(
      [
        row('missing', withoutUsed),
        row('wrongType', { ...stated, budgetLimit: '5' }),
        row('notBoolean', { ...stated, acceptsProjectDispatch: 'yes' })
      ],
      ['missing', 'wrongType', 'notBoolean']
    )
    const { eligible, excluded } = eligibleBots(result.entries, requirement)
    expect(eligible).toEqual([])
    expect(excluded.map((entry) => entry.reason)).toEqual([
      '预算未知，无法核对',
      '预算未知，无法核对',
      '无法核对是否允许项目派工'
    ])
  })

  it('keeps a shared viewer copy private whatever the host states', () => {
    const viewer = row('review', stated, {
      shareViewer: { accountId: 'a1', ownerName: '甲', teammates: [] }
    })
    const result = directory([viewer], ['review'])
    expect(eligibleBots(result.entries, requirement).excluded[0]?.reason).toBe(
      '私人或仅可查看的 Bot 不参与派工'
    )
  })

  it('plans parallel and chained subtasks from the directory it built', () => {
    const rows = [row('review', stated), row('shoot', stated)]
    const capabilities = directory(rows, ['review', 'shoot']).entries
    const scope = [target('review', '评测工具选型'), target('shoot', '拍摄样品短片')]
    const plan = (utterance: string) =>
      planTaskGraph({ graphId: 'graph-0001', revision: 1, now: 1, utterance, scope, capabilities })
    const parallel = plan('整理评测，同时检查拍摄')
    expect(parallel.kind).toBe('ready')
    if (parallel.kind === 'ready') {
      expect(parallel.graph.subtasks.map((subtask) => subtask.botId)).toEqual(['review', 'shoot'])
      expect(parallel.graph.subtasks.map((subtask) => subtask.dependsOn)).toEqual([[], []])
    }
    const chained = plan('先整理评测，再检查拍摄')
    expect(chained.kind).toBe('ready')
    if (chained.kind === 'ready') {
      expect(chained.graph.subtasks.map((subtask) => subtask.dependsOn)).toEqual([[], ['s1']])
    }
  })
})

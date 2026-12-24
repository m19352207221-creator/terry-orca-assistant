import { createElement, type ReactNode } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PLAIN_TEXT_QA_EVIDENCE_UID,
  PLAIN_TEXT_QA_MODE,
  PLAIN_TEXT_QA_RISK_DISCLOSURE,
  PlainTextQaRpcRequest,
  type PlainTextQaBot,
  type PlainTextQaCatalog
} from '../../../src/shared/rpc-contract/speech/plain-text-qa'
import type { UnvalidatedRpcRequestPort } from '../transport/rpc/unvalidated-rpc-request-port'
import { planTaskGraph } from './assistant-graph-plan'
import { createScheduler } from './multi-bot-scheduler'
import { createPlainTextDispatchAdapter } from './plain-text-dispatch-adapter'
import { planPlainTextGraph } from './plain-text-graph-plan'
import { splitClauses } from './task-graph'

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('view', null, children),
  Text: ({ children }: { children?: ReactNode }) => createElement('text', null, children),
  Pressable: ({ children }: { children?: ReactNode }) => createElement('pressable', null, children),
  StyleSheet: { create: <T>(styles: T) => styles },
  Alert: { alert: vi.fn() }
}))

vi.mock('../i18n/use-mobile-translation', () => ({
  useMobileTranslation: () => (_key: string, fallback?: string) => fallback ?? ''
}))

import { TaskGraphCard } from './TaskGraphCard'

let renderer: ReactTestRenderer | undefined

afterEach(() => {
  if (renderer) {
    act(() => renderer?.unmount())
    renderer = undefined
  }
})

const bot = (
  botId: string,
  botName: string,
  specialty: string | null,
  patch: Partial<PlainTextQaBot> = {}
): PlainTextQaBot => ({
  botId,
  botName,
  agent: 'codex',
  paused: false,
  self: false,
  ownerOnly: true,
  hasHome: true,
  model: null,
  specialty,
  ...patch
})

const realisticCatalog = (overrides: Partial<PlainTextQaCatalog> = {}): PlainTextQaCatalog => ({
  mode: PLAIN_TEXT_QA_MODE,
  botsEnabled: true,
  riskDisclosure: PLAIN_TEXT_QA_RISK_DISCLOSURE,
  bots: [
    bot(
      'b-ceo',
      'CEO-Terry',
      '负责 Terry 一人公司的项目选择、用户验证、交付、独立验收和经营复盘，当前产品为「喝酒计划」。'
    ),
    bot(
      'b-ui',
      'UI-Bot',
      '页面设计、交互和素材接入优先 Gemini 4 Neon low。统一负责间距、图标、贴纸、角色、插画、地图与原创生图。先看现版，优先复用素材。',
      { agent: 'antigravity' }
    ),
    bot(
      'b-feat',
      '功能-Bot',
      '常规实现及局部回归优先派 MiniMax Code，权限、事务和疑难故障优先 Sol。负责运行验证和微信实测，独审交验收-Bot。已有充分证据时直接回报。'
    ),
    bot(
      'b-qa',
      '验收-Bot',
      '统一承担正式只读独审，默认 DeepSeek V4.1 Flash。作者使用同款模型时，由 CEO 为该轮独审另选模型。每轮只安排一位独审者，能直接审查时不重复委派。运行验证交功能或实施方。',
      { agent: 'dsh' }
    ),
    bot(
      'b-personal',
      '个人助理',
      '只为 Terry 处理个人生活事务，不参与任何项目，不接收项目派工，不访问项目工作区或向项目 Bot 分享个人信息。'
    ),
    bot('b-pro', 'Terry Pro', '为 Terry 提供符合其个人价值观的独立决策分析，帮助他发现盲点。'),
    bot('b-twin', 'Terry 分身', '为 Terry 私下模拟他本人的表达、判断与选择。'),
    bot(
      'b-friend-twin',
      'Terry 朋友版分身',
      '面向朋友的 Terry 风格 AI 聊天角色，每段新对话先表明是 AI，只用本角色公开设定和本次对话。'
    ),
    bot(
      'b-mobile-auto',
      '手机自动化-Bot',
      '专职负责 Terry 的安卓手机自动化与电脑协同，优先使用原厂系统、免 Root、不开开发者选项的方案。'
    ),
    bot('b-paused', '暂停文案-Bot', '负责界面按钮和状态短文案编写。', { paused: true }),
    bot('b-self', '当前会话-Bot', '负责界面按钮和状态短文案编写。', { self: true }),
    bot('b-shared', '共享文案-Bot', '负责界面按钮和状态短文案编写。', { ownerOnly: false })
  ],
  ...overrides
})

const plan = (utterance: string, extra: Partial<Parameters<typeof planPlainTextGraph>[0]> = {}) =>
  planPlainTextGraph({
    graphId: 'ptqa-test-0001',
    revision: 1,
    now: 1735000000000,
    utterance,
    catalog: realisticCatalog(),
    ...extra
  })

describe('plain-text general Q&A automatic routing', () => {
  it('splits the unnamed dual-Bot goal, matches duties without hardcoding, and isolates each question', () => {
    const utterance =
      '请为一款通用任务应用的手机进度页写按钮和四种状态的短文案，另列断网重连避免重复交付的可观察验收用例，汇总给我'
    expect(splitClauses(utterance)).toEqual([
      { text: '请为一款通用任务应用的手机进度页写按钮和四种状态的短文案', after: null },
      { text: '列断网重连避免重复交付的可观察验收用例', after: null }
    ])

    const result = plan(utterance)
    expect(result.kind).toBe('ready')
    if (result.kind !== 'ready') {
      return
    }
    expect(result.mode).toBe(PLAIN_TEXT_QA_MODE)
    expect(result.riskDisclosure).toContain('无项目')
    expect(result.riskDisclosure).toContain('不提供沙箱')
    expect(result.graph.subtasks).toHaveLength(2)
    expect(result.graph.subtasks.map((s) => ({ botId: s.botId, dependsOn: s.dependsOn }))).toEqual([
      { botId: 'b-ui', dependsOn: [] },
      { botId: 'b-qa', dependsOn: [] }
    ])
    expect(result.graph.subtasks[0]?.goal).toBe(
      '请为一款通用任务应用的手机进度页写按钮和四种状态的短文案'
    )
    expect(result.graph.subtasks[1]?.goal).toBe('列断网重连避免重复交付的可观察验收用例')
    expect(result.graph.subtasks[0]?.goal).not.toContain('断网重连')
    expect(result.graph.subtasks[1]?.goal).not.toContain('短文案')
    expect(result.graph.subtasks.every((s) => s.scope === PLAIN_TEXT_QA_MODE)).toBe(true)
    expect(result.graph.subtasks.every((s) => s.projectId === '')).toBe(true)
    expect(result.graph.subtasks.every((s) => s.evidenceUid === PLAIN_TEXT_QA_EVIDENCE_UID)).toBe(
      true
    )

    const excludedIds = result.excluded.map((e) => e.botId)
    expect(excludedIds).toEqual(
      expect.arrayContaining([
        'b-personal',
        'b-pro',
        'b-twin',
        'b-friend-twin',
        'b-paused',
        'b-self',
        'b-shared'
      ])
    )
  })

  it('handles a single-goal plain-text request with one Bot and one question', () => {
    const result = plan('请为一款通用任务应用的手机进度页写按钮和四种状态的短文案')
    expect(result.kind).toBe('ready')
    if (result.kind === 'ready') {
      expect(result.graph.subtasks).toHaveLength(1)
      expect(result.graph.subtasks[0]?.botId).toBe('b-ui')
      expect(result.graph.budgetCap).toBe(1)
    }
  })

  it('supports temporary pinning, exclusion, and restoring automatic matching', () => {
    const pinned = plan('指定 功能-Bot，请为一款通用任务应用的手机进度页写按钮短文案')
    expect(pinned.kind).toBe('ready')
    if (pinned.kind === 'ready') {
      expect(pinned.graph.subtasks[0]).toMatchObject({
        botId: 'b-feat',
        routeReason: '本次明确指定。'
      })
    }

    const excludedQa = plan('排除 验收-Bot，列断网重连避免重复交付的可观察验收用例')
    expect(excludedQa.kind).toBe('ready')
    if (excludedQa.kind === 'ready') {
      expect(excludedQa.graph.subtasks[0]?.botId).toBe('b-ceo')
    }

    const restored = plan('取消指定，请为一款通用任务应用的手机进度页写按钮短文案', {
      assignment: { botId: 'b-feat', excludedBotIds: [] }
    })
    expect(restored.kind).toBe('ready')
    if (restored.kind === 'ready') {
      expect(restored.graph.subtasks[0]?.botId).toBe('b-ui')
    }
  })

  it('refuses personal, persona, paused, self, shared, unknown, and unrelated role targets', () => {
    for (const badTarget of [
      '指定 个人助理，写按钮短文案',
      '指定 Terry Pro，写按钮短文案',
      '指定 Terry 分身，写按钮短文案',
      '指定 Terry 朋友版分身，写按钮短文案',
      '指定 暂停文案-Bot，写按钮短文案',
      '指定 当前会话-Bot，写按钮短文案',
      '指定 共享文案-Bot，写按钮短文案',
      '指定 不存在-Bot，写按钮短文案'
    ]) {
      expect(plan(badTarget).kind).toBe('refused')
    }

    const unrelated = plan('请帮我起草一份租房合同的违约条款')
    expect(unrelated.kind).toBe('refused')
    if (unrelated.kind === 'refused') {
      expect(unrelated.reason).toContain('无关角色')
    }

    const tooMany = plan(
      '请为通用任务应用的进度页写按钮短文案，同时列断网重连验收用例，另外写一份安卓免 Root 自动点击思路'
    )
    expect(tooMany.kind).toBe('refused')
    if (tooMany.kind === 'refused') {
      expect(tooMany.reason).toContain('上限')
    }
  })

  it('keeps plain-text and project boundaries strictly separated without automatic downgrade', () => {
    for (const projectOrUnsafe of [
      '请查项目里的代码库并写按钮文案',
      '请读取仓库附件和历史记录再回答',
      '请改文件并提交 PR 说明',
      '请写按钮文案并外发通知',
      '请写验收用例并调用工具执行命令'
    ]) {
      expect(plan(projectOrUnsafe).kind).toBe('refused')
    }

    // Project task graph refusal remains refused and does not silently fall back to plain-text.
    const refusedProject = planTaskGraph({
      graphId: 'proj-0001',
      revision: 1,
      now: 1735000000000,
      utterance: '整理按钮文案',
      scope: [],
      capabilities: []
    })
    expect(refusedProject.kind).toBe('refused')
  })

  it('handles partial failure cleanly and renders combined delivery on the same TaskGraphCard', async () => {
    const planResult = plan(
      '请为一款通用任务应用的手机进度页写按钮和四种状态的短文案，另列断网重连避免重复交付的可观察验收用例，汇总给我'
    )
    expect(planResult.kind).toBe('ready')
    if (planResult.kind !== 'ready') {
      return
    }
    const calls: unknown[] = []
    let pollCount = 0
    const rpc: UnvalidatedRpcRequestPort = {
      async sendRequest(method, params) {
        calls.push({ method, params })
        const p = PlainTextQaRpcRequest.parse(params)
        if (p.action === 'submit') {
          if (p.subtaskId === 's2') {
            return {
              id: 'rpc-1',
              ok: false,
              error: { code: 'refused', message: 'plain_text_qa_target_unverified' }
            }
          }
          return {
            id: 'rpc-2',
            ok: true,
            result: {
              requestId: p.requestId,
              state: 'sent',
              messageId: 'msg_test0001'
            }
          }
        }
        if (p.action !== 'receipt') {
          throw new Error('unexpected action')
        }
        pollCount += 1
        return {
          id: 'rpc-3',
          ok: true,
          result: {
            requestId: p.requestId,
            state: pollCount >= 1 ? 'answered' : 'sent',
            messageId: 'msg_test0001',
            replyId: 'msg_test0002',
            answer: '按钮：开始 / 暂停 / 重试；状态：排队中、进行中、已完成、需重试。'
          }
        }
      }
    }
    const scheduler = createScheduler(createPlainTextDispatchAdapter(rpc))
    const started = await scheduler.start(planResult.graph, {
      confirmed: true,
      confirmedSideEffects: []
    })
    expect(started.kind).toBe('ok')
    const settled = await scheduler.poll()
    expect(settled.summary).toMatchObject({ state: 'partial', succeeded: 1, failed: 1 })
    expect(settled.adapterKind).toBe('orca-plain-text-home-rpc')

    act(() => {
      renderer = create(
        createElement(TaskGraphCard, {
          plan: null,
          snapshot: settled,
          busy: false,
          active: false,
          disabled: false,
          onDispatch: () => {},
          onPause: () => {},
          onCancel: () => {},
          onRevise: () => {},
          onCorrect: () => {}
        })
      )
    })
    const renderedText = JSON.stringify(renderer?.toJSON())
    expect(renderedText).toContain('普通文本常规 Home 问答')
    expect(renderedText).toContain('成果汇总')
    expect(renderedText).toContain('部分完成')
    expect(renderedText).toContain('按钮：开始 / 暂停 / 重试')
  })

  it('recovers a late reply after restart from checkpoint without resending and combines both on the same card', async () => {
    const planResult = plan(
      '请为一款通用任务应用的手机进度页写按钮和四种状态的短文案，另列断网重连避免重复交付的可观察验收用例，汇总给我'
    )
    expect(planResult.kind).toBe('ready')
    if (planResult.kind !== 'ready') {
      return
    }
    let submitCount = 0
    let s1Ready = false
    const rpc: UnvalidatedRpcRequestPort = {
      async sendRequest(_method, params) {
        const p = PlainTextQaRpcRequest.parse(params)
        if (p.action === 'submit') {
          submitCount += 1
          return {
            id: `rpc-sub-${submitCount}`,
            ok: true,
            result: {
              requestId: p.requestId,
              state: 'sent',
              messageId: p.subtaskId === 's1' ? 'msg_late0001' : 'msg_late0002'
            }
          }
        }
        if (p.action !== 'receipt') {
          throw new Error('unexpected action')
        }
        if (p.subtaskId === 's2') {
          return {
            id: 'rpc-rec-s2',
            ok: true,
            result: {
              requestId: p.requestId,
              state: 'answered',
              messageId: 'msg_late0002',
              replyId: 'msg_ans0002',
              answer: '验收用例：重连后同请求号仅交付一次。'
            }
          }
        }
        return {
          id: 'rpc-rec-s1',
          ok: true,
          result: s1Ready
            ? {
                requestId: p.requestId,
                state: 'answered',
                messageId: 'msg_late0001',
                replyId: 'msg_ans0001',
                answer: '按钮：继续 / 暂停 / 重试；状态：排队中、进行中、已完成、待重连。'
              }
            : {
                requestId: p.requestId,
                state: 'sent',
                messageId: 'msg_late0001'
              }
        }
      }
    }
    const checkpoints: ReturnType<ReturnType<typeof createScheduler>['snapshot']>[] = []
    const first = createScheduler(createPlainTextDispatchAdapter(rpc), {
      persist: async (snapshot) => {
        checkpoints.push(snapshot)
      }
    })
    await first.start(planResult.graph, { confirmed: true, confirmedSideEffects: [] })
    const mid = await first.poll()
    expect(mid.summary).toMatchObject({ state: 'running', succeeded: 1, pending: 1 })
    expect(submitCount).toBe(2)

    act(() => {
      renderer = create(
        createElement(TaskGraphCard, {
          plan: null,
          snapshot: mid,
          busy: false,
          active: true,
          disabled: false,
          onDispatch: () => {},
          onPause: () => {},
          onCancel: () => {},
          onRevise: () => {},
          onCorrect: () => {}
        })
      )
    })
    const inFlightText = JSON.stringify(renderer?.toJSON())
    expect(inFlightText).toContain('执行中（在途）')
    expect(inFlightText).toContain('成果汇总')
    expect(inFlightText).toContain('实答')
    expect(inFlightText).toContain('在途')
    expect(inFlightText).toContain('验收用例：重连后同请求号仅交付一次')
    expect(inFlightText).toContain('在途（未收到原回复，不重发、不编造）')

    // Simulate mobile restart: restore saved checkpoint, never resubmit, and recover late reply for s1.
    s1Ready = true
    const restored = createScheduler(createPlainTextDispatchAdapter(rpc))
    restored.restore(checkpoints.at(-1)!)
    const done = await restored.poll()
    expect(submitCount).toBe(2)
    expect(done.summary).toMatchObject({ state: 'succeeded', succeeded: 2, failed: 0, pending: 0 })

    act(() => {
      renderer = create(
        createElement(TaskGraphCard, {
          plan: null,
          snapshot: done,
          busy: false,
          active: false,
          disabled: false,
          onDispatch: () => {},
          onPause: () => {},
          onCancel: () => {},
          onRevise: () => {},
          onCorrect: () => {}
        })
      )
    })
    const renderedText = JSON.stringify(renderer?.toJSON())
    expect(renderedText).toContain('全部完成')
    expect(renderedText).toContain('成果汇总')
    expect(renderedText).toContain('按钮：继续 / 暂停 / 重试')
    expect(renderedText).toContain('验收用例：重连后同请求号仅交付一次')
    expect(renderedText).not.toContain('在途')
  })
})

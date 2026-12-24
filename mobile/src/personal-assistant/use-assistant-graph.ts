import { useEffect, useRef, useState } from 'react'
import { Alert } from 'react-native'
import { randomSecureBytes } from '../platform/random-secure-bytes'
import { BOTS_ITEM_CANCEL_NO_REASON_CAPABILITY } from '../../../src/shared/bot-runtime-capabilities'
import { useRouteCapability } from '../worktree/execution-hosts/use-route-capability'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { ask } from './assistant-controls'
import { planTaskGraph, type GraphPlan } from './assistant-graph-plan'
import {
  createScheduler,
  type GraphSnapshot,
  type Scheduler,
  type SchedulerResult
} from './multi-bot-scheduler'
import { createOwnerDispatchAdapter } from './owner-dispatch-adapter'
import type { BotCapability } from './bot-capability'
import type { Target } from './call-plan'
import type { PortableMemory } from './native-assistant-policy'
import type { TaskGraph } from './task-graph'

export type GraphSession = {
  client: RpcClient
  scope: Target[]
  capabilities: BotCapability[]
}

const newId = () =>
  'g' + Array.from(randomSecureBytes(12), (v) => v.toString(16).padStart(2, '0')).join('')

/**
 * Composes a restricted task graph after the user confirms, and drives it only through the owner's
 * item RPCs. Every dispatch, reword and stop waits for its own confirmation.
 */
export function useAssistantGraph({
  session,
  memory,
  setStatus
}: {
  session: GraphSession | undefined
  memory: PortableMemory
  setStatus: (s: string) => void
}) {
  const t = useMobileTranslation()
  const cancelTakesNoReason = useRouteCapability(BOTS_ITEM_CANCEL_NO_REASON_CAPABILITY)
  const [plan, setPlan] = useState<GraphPlan | null>(null)
  const [snapshot, setSnapshot] = useState<GraphSnapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const held = useRef<{ client: RpcClient; scheduler: Scheduler } | null>(null)
  const revision = useRef(0)

  function schedulerFor(): Scheduler | null {
    if (!session) {
      return null
    }
    if (held.current?.client !== session.client) {
      held.current = {
        client: session.client,
        scheduler: createScheduler(
          createOwnerDispatchAdapter(session.client, { cancelTakesNoReason })
        )
      }
    }
    return held.current.scheduler
  }

  async function run(work: Promise<SchedulerResult>) {
    setBusy(true)
    try {
      const result = await work
      setSnapshot(result.snapshot)
      if (result.kind === 'refused') {
        setStatus(result.reason)
      }
    } catch {
      setStatus(t('assistant.graphFailed', '任务图操作未完成，状态未知'))
    } finally {
      setBusy(false)
    }
  }

  function build(utterance: string, nextRevision: number) {
    if (!session) {
      setStatus(t('assistant.graphNeedSession', '请先连接近期工作'))
      return null
    }
    return planTaskGraph({
      graphId: newId(),
      revision: nextRevision,
      now: Date.now(),
      utterance,
      scope: session.scope,
      capabilities: session.capabilities,
      stats: memory.routing_stats ?? [],
      learning: memory.routing_feedback ?? []
    })
  }

  function compose(utterance: string) {
    const words = utterance.trim()
    if (!words) {
      setStatus(t('assistant.graphNeedWords', '请先写下要拆分给多个 Bot 的任务'))
      return
    }
    ask(
      t('assistant.graphComposeTitle', '生成多 Bot 任务图？'),
      t(
        'assistant.graphComposeBody',
        '只读取已核对的 Bot 能力和近期事项来排布子任务，本步不派工、不调用模型。'
      ) +
        '\n' +
        (session?.scope.map((entry) => entry.item.title.slice(0, 80)).join('\n') ?? ''),
      t('assistant.graphComposeGo', '生成预览'),
      () => {
        const result = build(words, 1)
        if (!result) {
          return
        }
        revision.current = 1
        setPlan(result)
      }
    )
  }

  function confirmSideEffects(graph: TaskGraph, done: (ids: string[]) => void) {
    const outward = graph.subtasks.filter((subtask) => subtask.sideEffect)
    const confirmed: string[] = []
    const step = (index: number) => {
      const subtask = outward[index]
      if (!subtask) {
        done(confirmed)
        return
      }
      Alert.alert(
        t('assistant.graphSideEffectTitle', '单独确认这个对外动作？'),
        subtask.botName +
          ' · ' +
          subtask.goal +
          '\n' +
          t(
            'assistant.graphSideEffectBody',
            '该子任务会对外产生动作，只执行目标中写明的内容，不扩大范围。'
          ),
        [
          {
            text: t('assistant.graphSideEffectSkip', '本次不确认'),
            style: 'cancel',
            onPress: () => step(index + 1)
          },
          {
            text: t('assistant.graphSideEffectGo', '单独确认'),
            onPress: () => {
              confirmed.push(subtask.id)
              step(index + 1)
            }
          }
        ]
      )
    }
    step(0)
  }

  function describe(graph: TaskGraph) {
    return graph.subtasks
      .map(
        (subtask) =>
          subtask.botName +
          ' · ' +
          subtask.goal +
          (subtask.dependsOn.length ? '（依赖 ' + subtask.dependsOn.join('、') + '）' : '') +
          (subtask.sideEffect
            ? ' · ' + t('assistant.subtaskSideEffect', '含对外动作，需单独确认')
            : '')
      )
      .join('\n')
  }

  function dispatch() {
    const graph = plan?.kind === 'ready' ? plan.graph : null
    const scheduler = schedulerFor()
    if (!graph || !scheduler) {
      return
    }
    ask(
      t('assistant.graphDispatchTitle', '确认派工？'),
      t(
        'assistant.graphDispatchBody',
        '每个子任务只在本事项内只读回复一次；实际模型调用与费用未知。'
      ) +
        '\n' +
        describe(graph),
      t('assistant.graphDispatchGo', '确认派工'),
      () => {
        confirmSideEffects(graph, (ids) => {
          void run(scheduler.start(graph, { confirmed: true, confirmedSideEffects: ids }))
        })
      }
    )
  }

  function revise(utterance: string) {
    const words = utterance.trim()
    const scheduler = schedulerFor()
    if (!scheduler) {
      return
    }
    if (!words) {
      setStatus(t('assistant.graphReviseNeedWords', '请先写下新的说法'))
      return
    }
    ask(
      t('assistant.graphReviseTitle', '按新说法改口？'),
      t('assistant.graphReviseBody', '旧版在途子任务会被隔离并请求终止，新版重新排布。'),
      t('assistant.graphReviseGo', '确认改口'),
      () => {
        const result = build(words, revision.current + 1)
        if (!result) {
          return
        }
        setPlan(result)
        if (result.kind !== 'ready') {
          setStatus(result.reason)
          return
        }
        revision.current += 1
        confirmSideEffects(result.graph, (ids) => {
          void run(scheduler.revise(result.graph, { confirmed: true, confirmedSideEffects: ids }))
        })
      }
    )
  }

  function halt(mode: 'pause' | 'cancel') {
    const scheduler = schedulerFor()
    if (!scheduler) {
      return
    }
    ask(
      mode === 'pause'
        ? t('assistant.graphPauseTitle', '暂停整个任务图？')
        : t('assistant.graphCancelTitle', '取消整个任务图？'),
      t('assistant.graphStopBody', '电脑会更新在途事项并通知 Bot；已执行的动作不可撤回。'),
      mode === 'pause'
        ? t('assistant.graphPauseGo', '确认暂停')
        : t('assistant.graphCancelGo', '确认取消'),
      () => {
        void run(scheduler.halt(mode, true))
      }
    )
  }

  const active = !!snapshot?.subtasks.some(
    (subtask) => subtask.state === 'dispatched' || subtask.state === 'running'
  )

  useEffect(() => {
    if (!active || busy) {
      return
    }
    let keep = true
    const timer = setTimeout(() => {
      const scheduler = held.current?.scheduler
      if (!scheduler) {
        return
      }
      void scheduler
        .poll()
        .then((next) => {
          if (keep) {
            setSnapshot(next)
          }
        })
        .catch(() => undefined)
    }, 4000)
    return () => {
      keep = false
      clearTimeout(timer)
    }
  }, [active, busy, snapshot])

  return { plan, snapshot, busy, active, compose, dispatch, revise, halt }
}

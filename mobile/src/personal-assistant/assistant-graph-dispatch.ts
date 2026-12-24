import { useEffect, type MutableRefObject } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { PLAIN_TEXT_QA_MODE } from '../../../src/shared/rpc-contract/speech/plain-text-qa'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { ask } from './assistant-controls'
import { parseGraphCheckpoint } from './assistant-graph-checkpoint'
import type { GraphPlan } from './assistant-graph-plan'
import { createScheduler, type Scheduler } from './multi-bot-scheduler'
import type { GraphSnapshot, SchedulerResult } from './multi-bot-scheduler-types'
import { createOwnerDispatchAdapter } from './owner-dispatch-adapter'
import { createPlainTextDispatchAdapter } from './plain-text-dispatch-adapter'

export type GraphMode = 'project' | 'plain-text'
export type HeldGraphSchedulers = {
  client: RpcClient
  hostId: string
  scheduler: Scheduler
  plainTextScheduler: Scheduler
}

const checkpointKey = (host: string) => `assistant-graph-checkpoint:${host}`
const plainTextCheckpointKey = (host: string) => `assistant-plain-text-checkpoint:${host}`
export const activeSnapshot = (snapshot: GraphSnapshot | null) =>
  snapshot?.summary.state === 'running'

export function createHostGraphSchedulers(
  client: RpcClient,
  hostId: string,
  cancelTakesNoReason: boolean
) {
  let writes = Promise.resolve()
  let plainWrites = Promise.resolve()
  const key = checkpointKey(hostId)
  const plainKey = plainTextCheckpointKey(hostId)
  const scheduler = createScheduler(createOwnerDispatchAdapter(client, { cancelTakesNoReason }), {
    persist(next) {
      const write = writes.then(() => AsyncStorage.setItem(key, JSON.stringify(next)))
      writes = write.catch(() => undefined)
      return write
    }
  })
  const plainTextScheduler = createScheduler(createPlainTextDispatchAdapter(client), {
    persist(next) {
      const write = plainWrites.then(() => AsyncStorage.setItem(plainKey, JSON.stringify(next)))
      plainWrites = write.catch(() => undefined)
      return write
    }
  })
  return {
    held: { client, hostId, scheduler, plainTextScheduler } satisfies HeldGraphSchedulers,
    async restore(): Promise<{ mode: GraphMode; snapshot: GraphSnapshot } | null> {
      const [raw, plainRaw] = await Promise.all([
        AsyncStorage.getItem(key),
        AsyncStorage.getItem(plainKey)
      ])
      const projectRestored = raw ? scheduler.restore(parseGraphCheckpoint(raw)) : null
      const plainRestored = plainRaw
        ? plainTextScheduler.restore(parseGraphCheckpoint(plainRaw))
        : null
      if (plainRestored && (!projectRestored || activeSnapshot(plainRestored))) {
        return { mode: 'plain-text', snapshot: plainRestored }
      }
      if (projectRestored) {
        return { mode: 'project', snapshot: projectRestored }
      }
      return null
    }
  }
}

export function confirmGraphDispatch(input: {
  proposed: Extract<GraphPlan, { kind: 'ready' }>
  t: (key: string, fallback: string) => string
  onConfirmed: (mode: GraphMode) => Promise<SchedulerResult> | void
}) {
  const { proposed, t, onConfirmed } = input
  const isPlainText = proposed.mode === PLAIN_TEXT_QA_MODE
  const details = proposed.graph.subtasks
    .map(({ botName, goal }) => [botName, goal].join(' · '))
    .join('\n')
  ask(
    isPlainText
      ? t('assistant.graphPlainTextDispatchTitle', '确认发送普通文本问答？')
      : t('assistant.graphDispatchTitle', '确认派工？'),
    `${
      isPlainText
        ? (proposed.riskDisclosure ??
          t(
            'assistant.graphPlainTextDispatchBody',
            '公开普通文本常规 Home 问答：无项目、无附件、无记忆历史，按宿主现有权限运行，可能消耗模型额度或产生费用，不提供隔离保证。'
          ))
        : t('assistant.graphAutoDispatchBody', '仅授权这一次项目内只读问答。模型用量取决于宿主。')
    }\n${details}`,
    isPlainText
      ? t('assistant.graphPlainTextDispatchGo', '确认发送')
      : t('assistant.graphDispatchGo', '确认派工'),
    () => {
      void onConfirmed(isPlainText ? 'plain-text' : 'project')
    }
  )
}

export function confirmGraphHalt(input: {
  haltMode: 'pause' | 'cancel'
  t: (key: string, fallback: string) => string
  onConfirmed: () => void
}) {
  const { haltMode, t, onConfirmed } = input
  ask(
    haltMode === 'pause'
      ? t('assistant.graphPauseTitle', '暂停整个任务图？')
      : t('assistant.graphCancelTitle', '取消整个任务图？'),
    t('assistant.graphStopBody', '电脑会更新在途事项并通知 Bot；已执行的动作不可撤回。'),
    haltMode === 'pause'
      ? t('assistant.graphPauseGo', '确认暂停')
      : t('assistant.graphCancelGo', '确认取消'),
    onConfirmed
  )
}

export function previewStatusMessage(
  result: GraphPlan,
  targetMode: GraphMode,
  t: (key: string, fallback: string) => string
): string {
  if (result.kind !== 'ready') {
    return result.reason
  }
  if (result.adviceOnly) {
    return t('assistant.graphAdviceOnly', '仅建议分工。')
  }
  return targetMode === 'plain-text'
    ? t('assistant.graphPlainTextPreviewOnly', '已按普通文本自动匹配专业 Bot。确认前不会发信。')
    : t('assistant.graphPreviewOnly', '已自动安排分工。请确认后再派工。')
}

export function useGraphPolling(input: {
  active: boolean
  busy: boolean
  client: RpcClient | undefined
  snapshot: GraphSnapshot | null
  held: MutableRefObject<HeldGraphSchedulers | null>
  activeMode: MutableRefObject<GraphMode>
  pending: MutableRefObject<boolean>
  setSnapshot: (next: GraphSnapshot) => void
}) {
  const { active, busy, client, snapshot, held, activeMode, pending, setSnapshot } = input
  useEffect(() => {
    if (!active || busy || !client) {
      return
    }
    let keep = true
    const timer = setTimeout(() => {
      const bound = held.current
      const currentScheduler =
        activeMode.current === 'plain-text' ? bound?.plainTextScheduler : bound?.scheduler
      if (
        !bound ||
        !currentScheduler ||
        pending.current ||
        bound.client !== client ||
        client.getState() !== 'connected'
      ) {
        if (keep && bound?.client === client && currentScheduler && !pending.current) {
          setSnapshot(currentScheduler.snapshot())
        }
        return
      }
      pending.current = true
      void currentScheduler
        .poll()
        .catch(() => currentScheduler.snapshot())
        .then((next) => {
          if (keep && held.current === bound) {
            setSnapshot(next)
          }
        })
        .finally(() => {
          pending.current = false
        })
    }, 4000)
    return () => {
      keep = false
      clearTimeout(timer)
    }
  }, [active, busy, client, snapshot, held, activeMode, pending, setSnapshot])
}

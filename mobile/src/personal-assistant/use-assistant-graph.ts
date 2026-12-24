import { useEffect, useRef, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { randomSecureBytes } from '../platform/random-secure-bytes'
import { BOTS_ITEM_CANCEL_NO_REASON_CAPABILITY } from '../../../src/shared/bot-runtime-capabilities'
import { useRouteCapability } from '../worktree/execution-hosts/use-route-capability'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { ask } from './assistant-controls'
import { planTaskGraph, type GraphPlan } from './assistant-graph-plan'
import { createScheduler, type Scheduler } from './multi-bot-scheduler'
import type { GraphSnapshot, SchedulerResult } from './multi-bot-scheduler-types'
import { createOwnerDispatchAdapter } from './owner-dispatch-adapter'
import type { BotCapability } from './bot-capability'
import type { GraphDirectory } from './assistant-graph-directory-read'
import type { PortableMemory } from './native-assistant-policy'
import { parseGraphCheckpoint } from './assistant-graph-checkpoint'

type GraphHost = { client: RpcClient; hostId: string }
export type GraphSession = {
  client: RpcClient
  host: string
  directory: GraphDirectory
}

const newId = () =>
  `g${Array.from(randomSecureBytes(12), (v) => v.toString(16).padStart(2, '0')).join('')}`
const activeSnapshot = (snapshot: GraphSnapshot | null) => snapshot?.summary.state === 'running'
const checkpointKey = (host: string) => `assistant-graph-checkpoint:${host}`

export function useAssistantGraph({
  host,
  load,
  memory,
  setStatus
}: {
  host: GraphHost | undefined
  load: () => Promise<GraphSession | undefined>
  memory: PortableMemory
  setStatus: (s: string) => void
}) {
  const t = useMobileTranslation()
  const cancelTakesNoReason = useRouteCapability(BOTS_ITEM_CANCEL_NO_REASON_CAPABILITY)
  const [plan, setPlan] = useState<GraphPlan | null>(null)
  const [snapshot, setSnapshot] = useState<GraphSnapshot | null>(null)
  const [directory, setDirectory] = useState<readonly BotCapability[]>([])
  const [selected, setSelected] = useState<string | null>()
  const [busy, setBusy] = useState(false)
  const held = useRef<{ client: RpcClient; hostId: string; scheduler: Scheduler } | null>(null)
  const preview = useRef<GraphPlan | null>(null)
  const pending = useRef(false)
  const previewEpoch = useRef(0)
  const lastIntent = useRef<Extract<GraphPlan, { kind: 'ready' }>['intent'] | undefined>(undefined)
  const currentHost = useRef(host)
  currentHost.current = host
  const client = host?.client
  const hostId = host?.hostId

  useEffect(() => {
    if (!client || !hostId || (held.current?.client === client && held.current.hostId === hostId)) {
      return
    }
    let keep = true
    let writes = Promise.resolve()
    const key = checkpointKey(hostId)
    const scheduler = createScheduler(createOwnerDispatchAdapter(client, { cancelTakesNoReason }), {
      persist(next) {
        const write = writes.then(() => AsyncStorage.setItem(key, JSON.stringify(next)))
        writes = write.catch(() => undefined)
        return write
      }
    })
    held.current = null
    preview.current = null
    setPlan(null)
    setSnapshot(null)
    setSelected(undefined)
    void AsyncStorage.getItem(key)
      .then((raw) => {
        if (!keep) {
          return
        }
        if (raw) {
          setSnapshot(scheduler.restore(parseGraphCheckpoint(raw)))
        }
        held.current = { client, hostId, scheduler }
      })
      .catch(() => {
        if (keep) {
          setStatus(t('assistant.graphCheckpointUnavailable', '无法核对上次任务回执，已停止派工。'))
        }
      })
    return () => {
      keep = false
    }
  }, [client, hostId, cancelTakesNoReason, setStatus, t])

  async function run(work: () => Promise<SchedulerResult>) {
    if (pending.current) {
      return
    }
    pending.current = true
    const origin = held.current
    setBusy(true)
    try {
      const result = await work()
      if (origin !== held.current) {
        return
      }
      setSnapshot(result.snapshot)
      if (result.kind === 'refused') {
        setStatus(result.reason)
      }
    } catch {
      setStatus(t('assistant.graphFailed', '任务图操作未完成，状态未知'))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  function select(botId?: string) {
    setSelected(botId ?? null)
    setPlan(null)
    preview.current = null
  }

  async function compose(utterance: string, revision = false): Promise<string | null> {
    if (!utterance.trim() || pending.current) {
      return null
    }
    if (activeSnapshot(snapshot) && !revision) {
      const message = t(
        'assistant.graphActiveRevision',
        '已有任务在进行。请预览修改，或先暂停或取消。'
      )
      setStatus(message)
      return message
    }
    const initialHost = currentHost.current
    if (!initialHost) {
      setStatus(t('assistant.graphNeedSession', '请先连接近期工作'))
      return null
    }
    pending.current = true
    const epoch = ++previewEpoch.current
    setBusy(true)
    const preceding = preview.current?.kind === 'ready' ? preview.current : undefined
    preview.current = null
    setPlan(null)
    try {
      const session = await load()
      if (
        !session ||
        previewEpoch.current !== epoch ||
        currentHost.current?.client !== initialHost.client ||
        currentHost.current?.hostId !== initialHost.hostId ||
        session.client !== initialHost.client ||
        session.host !== initialHost.hostId
      ) {
        return null
      }
      const directory = session.directory
      if (directory.kind === 'blocked') {
        setStatus(directory.reason)
        return directory.reason
      }
      setDirectory(directory.capabilities)
      const previousIntent = preceding?.intent ?? (revision ? lastIntent.current : undefined)
      const result = planTaskGraph({
        graphId: newId(),
        revision: revision ? (snapshot?.revision ?? 0) + 1 : 1,
        now: Date.now(),
        utterance,
        previousGoal: preceding?.graph.parentGoal ?? (revision ? snapshot?.parentGoal : undefined),
        scope: directory.scope,
        capabilities: directory.capabilities,
        stats: memory.routing_stats ?? [],
        learning: memory.routing_feedback ?? [],
        assignment: {
          botId: selected === null ? undefined : (selected ?? previousIntent?.botId),
          excludedBotIds: previousIntent?.excludedBotIds ?? []
        }
      })
      setPlan(result)
      preview.current = result
      const message =
        result.kind === 'ready'
          ? result.adviceOnly
            ? t('assistant.graphAdviceOnly', '仅建议分工。')
            : t('assistant.graphPreviewOnly', '已自动安排分工。请确认后再派工。')
          : result.reason
      setStatus(message)
      return message
    } catch {
      setStatus(t('assistant.graphDirectoryUnavailable', '暂时无法核对项目目录。'))
      return null
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  function dispatch() {
    const proposed = preview.current
    const bound = held.current
    const canSend = () =>
      bound === held.current &&
      !pending.current &&
      currentHost.current?.client === bound?.client &&
      currentHost.current?.hostId === bound?.hostId
    if (proposed?.kind !== 'ready' || proposed.adviceOnly || !bound || !canSend()) {
      return
    }
    const { graph } = proposed
    const details = graph.subtasks
      .map(({ botName, goal }) => [botName, goal].join(' · '))
      .join('\n')
    ask(
      t('assistant.graphDispatchTitle', '确认派工？'),
      `${t(
        'assistant.graphAutoDispatchBody',
        '仅授权这一次项目内只读问答。模型用量取决于宿主。'
      )}\n${details}`,
      t('assistant.graphDispatchGo', '确认派工'),
      () => {
        if (preview.current !== proposed || !canSend()) {
          return
        }
        preview.current = null
        setPlan(null)
        setSelected(undefined)
        lastIntent.current = proposed.intent
        const confirmation = { confirmed: true, confirmedSideEffects: [] }
        void run(() =>
          graph.revision > 1
            ? bound.scheduler.revise(graph, confirmation)
            : bound.scheduler.start(graph, confirmation)
        )
      }
    )
  }

  function halt(mode: 'pause' | 'cancel') {
    const scheduler = held.current?.scheduler
    if (!scheduler || pending.current) {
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
      () => void run(() => scheduler.halt(mode, true))
    )
  }

  const active = !!activeSnapshot(snapshot)
  useEffect(() => {
    if (!active || busy || !client) {
      return
    }
    let keep = true
    const timer = setTimeout(() => {
      const bound = held.current
      if (
        !bound ||
        pending.current ||
        bound.client !== client ||
        client.getState() !== 'connected'
      ) {
        if (keep && bound?.client === client && !pending.current) {
          setSnapshot(bound.scheduler.snapshot())
        }
        return
      }
      pending.current = true
      void bound.scheduler
        .poll()
        .catch(() => bound.scheduler.snapshot())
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
  }, [active, busy, client, snapshot])

  return {
    plan,
    snapshot,
    directory,
    selected,
    select,
    busy,
    active,
    compose,
    dispatch,
    halt,
    discardPendingPreview: () => ++previewEpoch.current
  }
}

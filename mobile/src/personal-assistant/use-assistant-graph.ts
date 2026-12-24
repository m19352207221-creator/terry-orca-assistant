import { useEffect, useRef, useState } from 'react'
import { randomSecureBytes } from '../platform/random-secure-bytes'
import { BOTS_ITEM_CANCEL_NO_REASON_CAPABILITY } from '../../../src/shared/bot-runtime-capabilities'
import { useRouteCapability } from '../worktree/execution-hosts/use-route-capability'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import {
  activeSnapshot,
  confirmGraphDispatch,
  confirmGraphHalt,
  createHostGraphSchedulers,
  previewStatusMessage,
  useGraphPolling,
  type GraphMode,
  type HeldGraphSchedulers
} from './assistant-graph-dispatch'
import { planTaskGraph, type GraphPlan } from './assistant-graph-plan'
import { planPlainTextGraph, plainTextBotExclusion } from './plain-text-graph-plan'
import type { GraphSnapshot, SchedulerResult } from './multi-bot-scheduler-types'
import { readPlainTextCatalog } from './plain-text-qa-service'
import type { BotCapability } from './bot-capability'
import type { GraphDirectory } from './assistant-graph-directory-read'
import type { PortableMemory } from './native-assistant-policy'
import {
  PLAIN_TEXT_QA_MODE,
  type PlainTextQaBot
} from '../../../src/shared/rpc-contract/speech/plain-text-qa'

type GraphHost = { client: RpcClient; hostId: string }
export type GraphSession = {
  client: RpcClient
  host: string
  directory: GraphDirectory
}

const newId = () =>
  `g${Array.from(randomSecureBytes(12), (v) => v.toString(16).padStart(2, '0')).join('')}`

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
  const [plainTextDirectory, setPlainTextDirectory] = useState<readonly PlainTextQaBot[]>([])
  const [mode, setMode] = useState<GraphMode>('project')
  const [selected, setSelected] = useState<string | null>()
  const [busy, setBusy] = useState(false)
  const held = useRef<HeldGraphSchedulers | null>(null)
  const activeMode = useRef<GraphMode>('project')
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
    const created = createHostGraphSchedulers(client, hostId, cancelTakesNoReason)
    held.current = null
    preview.current = null
    setPlan(null)
    setSnapshot(null)
    setSelected(undefined)
    void created
      .restore()
      .then((restored) => {
        if (!keep) {
          return
        }
        if (restored) {
          activeMode.current = restored.mode
          setMode(restored.mode)
          setSnapshot(restored.snapshot)
        }
        held.current = created.held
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

  async function composeForMode(
    targetMode: GraphMode,
    utterance: string,
    revision = false
  ): Promise<string | null> {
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
      setStatus(
        targetMode === 'plain-text'
          ? t('assistant.graphNeedHost', '请先连接配对电脑。')
          : t('assistant.graphNeedSession', '请先连接近期工作')
      )
      return null
    }
    pending.current = true
    const epoch = ++previewEpoch.current
    setBusy(true)
    const preceding =
      preview.current?.kind === 'ready' &&
      (preview.current.mode === PLAIN_TEXT_QA_MODE) === (targetMode === 'plain-text')
        ? preview.current
        : undefined
    preview.current = null
    setPlan(null)
    setMode(targetMode)
    const isStale = () =>
      previewEpoch.current !== epoch ||
      currentHost.current?.client !== initialHost.client ||
      currentHost.current?.hostId !== initialHost.hostId
    try {
      const previousIntent = preceding?.intent ?? (revision ? lastIntent.current : undefined)
      const sharedInput = {
        graphId: newId(),
        revision: revision ? (snapshot?.revision ?? 0) + 1 : 1,
        now: Date.now(),
        utterance,
        previousGoal: preceding?.graph.parentGoal ?? (revision ? snapshot?.parentGoal : undefined),
        assignment: {
          botId: selected === null ? undefined : (selected ?? previousIntent?.botId),
          excludedBotIds: previousIntent?.excludedBotIds ?? []
        }
      }
      let result: GraphPlan
      if (targetMode === 'plain-text') {
        const catalog = await readPlainTextCatalog(initialHost.client)
        if (isStale()) {
          return null
        }
        setPlainTextDirectory(catalog.bots)
        result = planPlainTextGraph({ ...sharedInput, catalog })
      } else {
        const session = await load()
        if (
          !session ||
          isStale() ||
          session.client !== initialHost.client ||
          session.host !== initialHost.hostId
        ) {
          return null
        }
        if (session.directory.kind === 'blocked') {
          setStatus(session.directory.reason)
          return session.directory.reason
        }
        setDirectory(session.directory.capabilities)
        result = planTaskGraph({
          ...sharedInput,
          scope: session.directory.scope,
          capabilities: session.directory.capabilities,
          stats: memory.routing_stats ?? [],
          learning: memory.routing_feedback ?? []
        })
      }
      setPlan(result)
      preview.current = result
      const message = previewStatusMessage(result, targetMode, t)
      setStatus(message)
      return message
    } catch {
      setStatus(
        targetMode === 'plain-text'
          ? t('assistant.graphPlainTextDirectoryUnavailable', '暂时无法读取宿主的专业 Bot 目录。')
          : t('assistant.graphDirectoryUnavailable', '暂时无法核对项目目录。')
      )
      return null
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const compose = (utterance: string, revision = false) =>
    composeForMode('project', utterance, revision)
  const composePlainText = (utterance: string, revision = false) =>
    composeForMode('plain-text', utterance, revision)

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
    confirmGraphDispatch({
      proposed,
      t,
      onConfirmed: (nextMode) => {
        if (preview.current !== proposed || !canSend()) {
          return
        }
        preview.current = null
        setPlan(null)
        setSelected(undefined)
        lastIntent.current = proposed.intent
        activeMode.current = nextMode
        setMode(nextMode)
        const targetScheduler =
          nextMode === 'plain-text' ? bound.plainTextScheduler : bound.scheduler
        const confirmation = { confirmed: true, confirmedSideEffects: [] }
        void run(() =>
          proposed.graph.revision > 1
            ? targetScheduler.revise(proposed.graph, confirmation)
            : targetScheduler.start(proposed.graph, confirmation)
        )
      }
    })
  }

  function halt(haltMode: 'pause' | 'cancel') {
    const bound = held.current
    const scheduler =
      activeMode.current === 'plain-text' ? bound?.plainTextScheduler : bound?.scheduler
    if (!scheduler || pending.current) {
      return
    }
    confirmGraphHalt({
      haltMode,
      t,
      onConfirmed: () => void run(() => scheduler.halt(haltMode, true))
    })
  }

  const active = !!activeSnapshot(snapshot)
  useGraphPolling({ active, busy, client, snapshot, held, activeMode, pending, setSnapshot })

  return {
    plan,
    snapshot,
    directory,
    plainTextDirectory: plainTextDirectory.filter((bot) => !plainTextBotExclusion(bot)),
    mode,
    selected,
    select,
    busy,
    active,
    compose,
    composePlainText,
    dispatch,
    halt,
    discardPendingPreview: () => ++previewEpoch.current
  }
}

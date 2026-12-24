import { MAX_SUBTASKS, validateTaskGraph, type TaskGraph } from './task-graph'
import {
  activeStates,
  defaultRequestId,
  dependencyOf,
  dispatchRequestFor,
  initialRecords,
  summarize
} from './multi-bot-scheduler-records'
import type {
  Confirmation,
  DispatchAdapter,
  GraphSnapshot,
  SchedulerOptions,
  SchedulerResult,
  SubtaskRecord
} from './multi-bot-scheduler-types'

export type {
  Confirmation,
  DispatchAck,
  DispatchAdapter,
  DispatchRequest,
  GraphSnapshot,
  GraphSummary,
  HaltAck,
  Observation,
  ObservationRequest,
  SchedulerOptions,
  SchedulerResult,
  SubtaskRecord,
  SubtaskState
} from './multi-bot-scheduler-types'

export function createScheduler(adapter: DispatchAdapter, options: SchedulerOptions = {}) {
  const now = options.now ?? (() => Date.now())
  const timeoutMs = options.timeoutMs ?? 300000
  const newRequestId = options.newRequestId ?? defaultRequestId
  let graph: TaskGraph | null = null
  let records = new Map<string, SubtaskRecord>()
  let isolated: SubtaskRecord[] = []
  let epoch = 0
  let spent = 0
  let note = ''

  function snapshot(): GraphSnapshot {
    return {
      adapterKind: adapter.kind,
      graphId: graph?.graphId ?? '',
      revision: graph?.revision ?? 0,
      parentGoal: graph?.parentGoal ?? '',
      budgetCap: graph?.budgetCap ?? 0,
      budgetSpent: spent,
      summary: summarize(records.values(), note),
      subtasks: [...records.values()],
      isolated
    }
  }

  function set(id: string, patch: Partial<SubtaskRecord>) {
    const current = records.get(id)
    if (current) {
      records.set(id, { ...current, ...patch })
    }
  }

  function settle() {
    for (let guard = 0; guard <= MAX_SUBTASKS; guard++) {
      let changed = false
      for (const entry of records.values()) {
        if (entry.state !== 'pending') {
          continue
        }
        const dep = dependencyOf(entry, records)
        if (dep.kind === 'blocked') {
          set(entry.subtaskId, { state: 'canceled', reason: dep.reason, finishedAt: now() })
          changed = true
        }
      }
      if (!changed) {
        return
      }
    }
  }

  function readyList() {
    return [...records.values()].filter(
      (entry) => entry.state === 'pending' && dependencyOf(entry, records).kind === 'ready'
    )
  }

  async function advance() {
    if (!graph) {
      return
    }
    for (let guard = 0; guard <= MAX_SUBTASKS; guard++) {
      settle()
      const running = [...records.values()].filter(
        (r) => r.state === 'dispatched' || r.state === 'running'
      ).length
      const candidates = readyList().slice(0, Math.max(0, graph.maxParallel - running))
      if (candidates.length === 0) {
        return
      }
      await Promise.all(candidates.map((entry) => dispatchOne(entry)))
    }
  }

  async function dispatchOne(entry: SubtaskRecord) {
    const current = graph
    if (!current) {
      return
    }
    if (spent + entry.budget > current.budgetCap) {
      set(entry.subtaskId, {
        state: 'rejected',
        reason: '超出本次预算上限，未派工',
        finishedAt: now()
      })
      return
    }
    spent += entry.budget
    const requestId = newRequestId(current.graphId, entry.subtaskId, epoch)
    const before = epoch
    set(entry.subtaskId, { requestId, dispatchedAt: now() })
    const ack = await adapter.dispatch(dispatchRequestFor(current, entry, requestId))
    if (before !== epoch || records.get(entry.subtaskId)?.requestId !== requestId) {
      return
    }
    if (ack.kind === 'accepted') {
      set(entry.subtaskId, { state: 'dispatched', eventId: ack.eventId, reason: undefined })
      return
    }
    set(entry.subtaskId, {
      state: 'failed',
      reason: ack.kind === 'unknown' ? ack.reason + '，禁止重复发送' : ack.reason,
      finishedAt: now()
    })
  }

  function install(next: TaskGraph, confirmation: Confirmation): SchedulerResult {
    const validation = validateTaskGraph(next)
    if (validation.kind === 'invalid') {
      return { kind: 'refused', reason: validation.reason, snapshot: snapshot() }
    }
    if (!confirmation.confirmed) {
      return { kind: 'refused', reason: '需要明确确认后才能派工', snapshot: snapshot() }
    }
    epoch += 1
    graph = validation.graph
    spent = 0
    note = ''
    records = initialRecords(validation.graph, confirmation)
    return { kind: 'ok', snapshot: snapshot() }
  }

  return {
    async start(next: TaskGraph, confirmation: Confirmation): Promise<SchedulerResult> {
      if ([...records.values()].some((r) => activeStates.has(r.state))) {
        return { kind: 'refused', reason: '已有任务图在运行，请先暂停或取消', snapshot: snapshot() }
      }
      isolated = []
      const result = install(next, confirmation)
      if (result.kind === 'ok') {
        await advance()
      }
      return { ...result, snapshot: snapshot() }
    },

    async revise(next: TaskGraph, confirmation: Confirmation): Promise<SchedulerResult> {
      const validation = validateTaskGraph(next)
      if (validation.kind === 'invalid') {
        return { kind: 'refused', reason: validation.reason, snapshot: snapshot() }
      }
      if (!confirmation.confirmed) {
        return { kind: 'refused', reason: '改口需要明确确认', snapshot: snapshot() }
      }
      const previous = graph
      const superseded = [...records.values()].filter((r) => activeStates.has(r.state))
      const result = install(next, confirmation)
      if (result.kind !== 'ok') {
        return result
      }
      note = '已按新版执行，旧版子任务已隔离'
      isolated = [
        ...isolated,
        ...superseded.map((entry) => ({ ...entry, state: 'stale' as const }))
      ]
      for (const entry of superseded) {
        if (entry.state === 'pending' || !previous) {
          continue
        }
        void adapter
          .halt({
            graphId: previous.graphId,
            revision: previous.revision,
            subtaskId: entry.subtaskId,
            requestId: entry.requestId,
            evidenceUid: entry.evidenceUid,
            mode: 'cancel'
          })
          .catch(() => undefined)
      }
      await advance()
      return { kind: 'ok', snapshot: snapshot() }
    },

    async poll(): Promise<GraphSnapshot> {
      const current = graph
      if (!current) {
        return snapshot()
      }
      const startedEpoch = epoch
      const watched = [...records.values()].filter(
        (r) => r.state === 'dispatched' || r.state === 'running'
      )
      const answers = await Promise.all(
        watched.map(async (entry) => ({
          entry,
          observation: await adapter
            .observe({
              graphId: current.graphId,
              revision: current.revision,
              subtaskId: entry.subtaskId,
              requestId: entry.requestId,
              evidenceUid: entry.evidenceUid,
            })
            .catch(() => ({ kind: 'unknown' as const, reason: '读取失败' }))
        }))
      )
      if (startedEpoch !== epoch) {
        return snapshot()
      }
      for (const { entry, observation } of answers) {
        const latest = records.get(entry.subtaskId)
        if (!latest || latest.requestId !== entry.requestId || latest.state !== entry.state) {
          continue
        }
        const expired = latest.dispatchedAt !== undefined && now() - latest.dispatchedAt > timeoutMs
        if (expired && observation.kind !== 'succeeded') {
          set(entry.subtaskId, {
            state: 'timed-out',
            reason: '超过等待上限，已隔离并取消下游；在途动作需你确认后才会终止',
            finishedAt: now()
          })
          continue
        }
        if (observation.kind === 'succeeded') {
          set(entry.subtaskId, {
            state: 'succeeded',
            result: observation.result,
            files: observation.files,
            reason: undefined,
            finishedAt: now()
          })
        } else if (observation.kind === 'failed') {
          set(entry.subtaskId, { state: 'failed', reason: observation.reason, finishedAt: now() })
        } else if (observation.kind === 'canceled' || observation.kind === 'paused') {
          set(entry.subtaskId, { state: observation.kind, finishedAt: now() })
        } else if (observation.kind === 'running') {
          set(entry.subtaskId, { state: 'running', reason: undefined })
        } else if (observation.kind === 'unknown') {
          set(entry.subtaskId, { reason: observation.reason })
        }
      }
      await advance()
      return snapshot()
    },

    async halt(mode: 'pause' | 'cancel', confirmed: boolean): Promise<SchedulerResult> {
      const current = graph
      if (!current) {
        return { kind: 'refused', reason: '没有进行中的任务图', snapshot: snapshot() }
      }
      if (!confirmed) {
        return { kind: 'refused', reason: '终止需要明确确认', snapshot: snapshot() }
      }
      for (const entry of [...records.values()].filter((r) => activeStates.has(r.state))) {
        if (entry.state === 'pending') {
          set(entry.subtaskId, { state: 'canceled', reason: '未派工即已终止', finishedAt: now() })
          continue
        }
        const ack = await adapter
          .halt({
            graphId: current.graphId,
            revision: current.revision,
            subtaskId: entry.subtaskId,
            requestId: entry.requestId,
            evidenceUid: entry.evidenceUid,
            mode
          })
          .catch(() => ({ kind: 'refused' as const, reason: '终止请求未送达' }))
        if (ack.kind === 'done') {
          set(entry.subtaskId, {
            state: mode === 'pause' ? 'paused' : 'canceled',
            reason: '已请求终止，不保证在途进程立即停止',
            finishedAt: now()
          })
        } else {
          set(entry.subtaskId, { reason: ack.reason })
        }
      }
      note = mode === 'pause' ? '已暂停，子任务已隔离' : '已取消，子任务已隔离'
      return { kind: 'ok', snapshot: snapshot() }
    },

    snapshot
  }
}

export type Scheduler = ReturnType<typeof createScheduler>

import { MAX_SUBTASKS, validateTaskGraph, type TaskGraph } from './task-graph'
import {
  activeStates,
  defaultRequestId,
  dependencyOf,
  dispatchRequestFor,
  initialRecords,
  haltSubtask,
  recoveredRecords,
  restoredGraph,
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

export type * from './multi-bot-scheduler-types'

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
    set(entry.subtaskId, { requestId, dispatchedAt: now(), state: 'dispatched' })
    try {
      await options.persist?.(snapshot())
    } catch {
      set(entry.subtaskId, { state: 'rejected', reason: '无法保存请求回执，未派工。' })
      return
    }
    if (before !== epoch || records.get(entry.subtaskId)?.state !== 'dispatched') {
      return
    }
    const ack = await adapter
      .dispatch(dispatchRequestFor(current, entry, requestId))
      .catch(() => ({ kind: 'unknown' as const, reason: '无法核对投递回执' }))
    if (before !== epoch || records.get(entry.subtaskId)?.requestId !== requestId) {
      return
    }
    if (ack.kind === 'accepted') {
      set(entry.subtaskId, { state: 'dispatched', eventId: ack.eventId, reason: undefined })
      return
    }
    if (ack.kind === 'unknown') {
      set(entry.subtaskId, { reason: ack.reason })
      return
    }
    set(entry.subtaskId, {
      state: 'failed',
      reason: ack.reason,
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
    restore(saved: GraphSnapshot): GraphSnapshot {
      if (graph || saved.adapterKind !== adapter.kind || !saved.graphId) {
        return snapshot()
      }
      graph = restoredGraph(saved, now())
      records = recoveredRecords(saved.subtasks)
      isolated = [...saved.isolated]
      spent = saved.budgetSpent
      note = saved.summary.reason
      return snapshot()
    },

    async start(next: TaskGraph, confirmation: Confirmation): Promise<SchedulerResult> {
      if ([...records.values()].some((r) => activeStates.has(r.state))) {
        return { kind: 'refused', reason: '已有任务图在运行，请先暂停或取消', snapshot: snapshot() }
      }
      isolated = []
      const result = install(next, confirmation)
      if (result.kind === 'ok') {
        await advance()
        await options.persist?.(snapshot())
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
      ].slice(-MAX_SUBTASKS * 4)
      for (const entry of superseded) {
        if (entry.state === 'pending' || !previous) {
          continue
        }
        await haltSubtask(adapter, previous, entry, 'cancel')
      }
      await advance()
      await options.persist?.(snapshot())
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
              evidenceUid: entry.evidenceUid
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
        if (expired) {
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
      await options.persist?.(snapshot())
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
      const active = [...records.values()].filter((r) => activeStates.has(r.state))
      epoch += 1
      for (const entry of active) {
        set(entry.subtaskId, {
          state: mode === 'pause' && entry.state !== 'pending' ? 'paused' : 'canceled',
          reason: entry.state === 'pending' ? '???????' : '????????????',
          finishedAt: now()
        })
      }
      note = mode === 'pause' ? '??????????' : '??????????'
      await options.persist?.(snapshot())
      for (const entry of active.filter(({ requestId }) => requestId)) {
        const ack = await haltSubtask(adapter, current, entry, mode)
        set(entry.subtaskId, { reason: ack.kind === 'done' ? '?????????' : ack.reason })
      }
      await options.persist?.(snapshot())
      return { kind: 'ok', snapshot: snapshot() }
    },

    snapshot
  }
}

export type Scheduler = ReturnType<typeof createScheduler>

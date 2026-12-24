import type {
  Confirmation,
  DispatchRequest,
  DispatchAdapter,
  GraphSnapshot,
  GraphSummary,
  SubtaskRecord,
  SubtaskState
} from './multi-bot-scheduler-types'
import type { TaskGraph } from './task-graph'

export const activeStates = new Set<SubtaskState>(['pending', 'dispatched', 'running'])
export const failedStates = new Set<SubtaskState>(['failed', 'rejected', 'timed-out'])
export const canceledStates = new Set<SubtaskState>(['canceled', 'stale', 'paused'])

export function defaultRequestId(graphId: string, subtaskId: string, epoch: number) {
  return `${graphId.slice(0, 60)}-${subtaskId}-${epoch}`
}

export type Dependency =
  | { kind: 'ready' }
  | { kind: 'waiting' }
  | { kind: 'blocked'; reason: string }

export function dependencyOf(
  entry: SubtaskRecord,
  records: ReadonlyMap<string, SubtaskRecord>
): Dependency {
  let waiting = false
  for (const id of entry.dependsOn) {
    const dep = records.get(id)
    if (!dep) {
      return { kind: 'blocked', reason: '依赖缺失，已取消' }
    }
    if (dep.state === 'succeeded') {
      continue
    }
    if (activeStates.has(dep.state)) {
      waiting = true
      continue
    }
    return { kind: 'blocked', reason: `上游任务未完成（${dep.state}），已取消` }
  }
  return waiting ? { kind: 'waiting' } : { kind: 'ready' }
}

export function summarize(records: Iterable<SubtaskRecord>, note: string): GraphSummary {
  const all = [...records]
  const counts = {
    succeeded: all.filter((r) => r.state === 'succeeded').length,
    failed: all.filter((r) => failedStates.has(r.state)).length,
    canceled: all.filter((r) => canceledStates.has(r.state)).length,
    pending: all.filter((r) => activeStates.has(r.state)).length
  }
  if (all.length === 0) {
    return { state: 'idle', ...counts, reason: note }
  }
  if (counts.pending > 0) {
    return { state: 'running', ...counts, reason: note || '子任务进行中' }
  }
  if (counts.succeeded === all.length) {
    return { state: 'succeeded', ...counts, reason: note || '全部子任务已交付' }
  }
  if (counts.succeeded > 0) {
    return { state: 'partial', ...counts, reason: note || '部分子任务已完成，其余已终止' }
  }
  if (counts.failed > 0) {
    return { state: 'failed', ...counts, reason: note || '没有子任务交付成果' }
  }
  return { state: 'canceled', ...counts, reason: note || '全部子任务已终止' }
}

export function dispatchRequestFor(
  graph: TaskGraph,
  entry: SubtaskRecord,
  requestId: string
): DispatchRequest {
  return {
    graphId: graph.graphId,
    revision: graph.revision,
    subtaskId: entry.subtaskId,
    requestId,
    botId: entry.botId,
    botName: entry.botName,
    agent: entry.agent,
    model: entry.model,
    goal: entry.goal,
    evidenceUid: entry.evidenceUid,
    projectId: entry.projectId,
    scope: entry.scope,
    permission: entry.permission,
    budget: entry.budget,
    sideEffect: entry.sideEffect
  }
}

/** A side-effecting subtask stays unassigned until the user confirmed that one on its own. */
export function initialRecords(
  graph: TaskGraph,
  confirmation: Confirmation
): Map<string, SubtaskRecord> {
  return new Map(
    graph.subtasks.map((subtask) => {
      const unconfirmed =
        subtask.sideEffect && !confirmation.confirmedSideEffects.includes(subtask.id)
      return [
        subtask.id,
        {
          subtaskId: subtask.id,
          requestId: '',
          botId: subtask.botId,
          botName: subtask.botName,
          agent: subtask.agent,
          model: subtask.model,
          permission: subtask.permission,
          budget: subtask.budget,
          goal: subtask.goal,
          evidenceUid: subtask.evidenceUid,
          projectId: subtask.projectId ?? '',
          scope: subtask.scope ?? 'public-project-readonly',
          evidenceTitle: subtask.evidenceTitle,
          routeReason: subtask.routeReason,
          dependsOn: subtask.dependsOn,
          sideEffect: subtask.sideEffect,
          state: unconfirmed ? ('rejected' as SubtaskState) : ('pending' as SubtaskState),
          reason: unconfirmed ? '有副作用的子任务未单独确认，未派工' : undefined
        }
      ]
    })
  )
}

export function haltSubtask(
  adapter: DispatchAdapter,
  graph: TaskGraph,
  entry: SubtaskRecord,
  mode: 'pause' | 'cancel'
) {
  return adapter
    .halt({
      graphId: graph.graphId,
      revision: graph.revision,
      subtaskId: entry.subtaskId,
      requestId: entry.requestId,
      evidenceUid: entry.evidenceUid,
      mode
    })
    .catch(() => ({ kind: 'refused' as const, reason: '操作未确认，请检查原任务状态' }))
}

export function restoredGraph(saved: GraphSnapshot, now: number): TaskGraph {
  return {
    version: 1,
    graphId: saved.graphId,
    revision: saved.revision,
    parentGoal: saved.parentGoal,
    createdAt: now,
    budgetCap: saved.budgetCap,
    maxParallel: 2,
    subtasks: []
  }
}

export function recoveredRecords(saved: readonly SubtaskRecord[]): Map<string, SubtaskRecord> {
  return new Map(
    saved.map((entry) => [
      entry.subtaskId,
      entry.state === 'pending'
        ? { ...entry, state: 'canceled', reason: '重启前未派工，已取消' }
        : entry
    ])
  )
}

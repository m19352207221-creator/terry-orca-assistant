export type DispatchScope = 'public-project-readonly' | 'plain-text-home-qa'

export type DispatchRequest = {
  graphId: string
  revision: number
  subtaskId: string
  requestId: string
  botId: string
  botName: string
  expectedBotName?: string
  agent: string
  model: string
  goal: string
  evidenceUid: string
  projectId: string
  scope: DispatchScope
  permission: 'read-only'
  budget: number
  sideEffect: boolean
}

export type DispatchAck =
  | { kind: 'accepted'; eventId: string }
  | { kind: 'refused'; reason: string }
  | { kind: 'unknown'; reason: string }

export type Observation =
  | { kind: 'succeeded'; result: string; files?: readonly string[] }
  | { kind: 'failed'; reason: string }
  | { kind: 'running' }
  | { kind: 'queued' }
  | { kind: 'canceled' }
  | { kind: 'paused' }
  | { kind: 'unknown'; reason: string }

export type HaltAck = { kind: 'done' } | { kind: 'refused'; reason: string }

/** The only write paths. `orca-owner-rpc` is project items; `orca-plain-text-home-rpc` is plain-text Home Q&A; `synthetic-test` exists for tests alone. */
export type DispatchAdapter = {
  readonly kind: 'orca-owner-rpc' | 'orca-plain-text-home-rpc' | 'synthetic-test'
  dispatch(request: DispatchRequest): Promise<DispatchAck>
  observe(request: ObservationRequest): Promise<Observation>
  halt(request: ObservationRequest & { mode: 'pause' | 'cancel' }): Promise<HaltAck>
}

export type ObservationRequest = {
  graphId: string
  revision: number
  subtaskId: string
  requestId: string
  evidenceUid: string
}

export type SubtaskState =
  | 'pending'
  | 'dispatched'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'canceled'
  | 'paused'
  | 'rejected'
  | 'timed-out'
  | 'stale'

export type SubtaskRecord = {
  subtaskId: string
  requestId: string
  botId: string
  botName: string
  agent: string
  model: string
  permission: 'read-only'
  budget: number
  goal: string
  evidenceUid: string
  projectId: string
  scope: DispatchScope
  evidenceTitle: string
  routeReason?: string
  dependsOn: readonly string[]
  sideEffect: boolean
  state: SubtaskState
  reason?: string
  eventId?: string
  result?: string
  files?: readonly string[]
  dispatchedAt?: number
  finishedAt?: number
}

export type GraphSummary = {
  state: 'idle' | 'running' | 'succeeded' | 'failed' | 'canceled' | 'partial'
  succeeded: number
  failed: number
  canceled: number
  pending: number
  reason: string
}

export type GraphSnapshot = {
  adapterKind: DispatchAdapter['kind']
  graphId: string
  revision: number
  parentGoal: string
  budgetCap: number
  budgetSpent: number
  summary: GraphSummary
  subtasks: readonly SubtaskRecord[]
  /** Subtasks of a superseded version: shown, never polled, never counted. */
  isolated: readonly SubtaskRecord[]
}

export type SchedulerResult =
  | { kind: 'ok'; snapshot: GraphSnapshot }
  | { kind: 'refused'; reason: string; snapshot: GraphSnapshot }

export type Confirmation = {
  confirmed: boolean
  /** Subtask ids whose side effects the user confirmed one by one. */
  confirmedSideEffects: readonly string[]
}

export type SchedulerOptions = {
  now?: () => number
  timeoutMs?: number
  newRequestId?: (graphId: string, subtaskId: string, epoch: number) => string
  persist?: (snapshot: GraphSnapshot) => Promise<void>
}

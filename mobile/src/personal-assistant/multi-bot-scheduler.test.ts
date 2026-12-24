import { describe, expect, it } from 'vitest'
import {
  createScheduler,
  type DispatchAdapter,
  type DispatchRequest,
  type Observation,
  type ObservationRequest
} from './multi-bot-scheduler'
import type { SubtaskSpec, TaskGraph } from './task-graph'

/**
 * 合成测试适配器（synthetic-test）：只在测试里使用，不连接任何真实电脑或 Bot，
 * 不发送任何 RPC。生产代码只使用 owner-dispatch-adapter.ts 里的 orca-owner-rpc 适配器。
 */
function syntheticAdapter(options: { defer?: boolean } = {}) {
  const dispatched: DispatchRequest[] = []
  const halted: (ObservationRequest & { mode: 'pause' | 'cancel' })[] = []
  const answered = new Map<string, Observation>()
  const waiting = new Map<string, (value: Observation) => void>()
  const adapter: DispatchAdapter = {
    kind: 'synthetic-test',
    async dispatch(request) {
      dispatched.push(request)
      return { kind: 'accepted', eventId: `e${dispatched.length}` }
    },
    async observe(request) {
      const known = answered.get(request.requestId)
      if (known) {
        return known
      }
      if (!options.defer) {
        return { kind: 'queued' }
      }
      return new Promise<Observation>((resolve) => {
        waiting.set(request.requestId, resolve)
      })
    },
    async halt(request) {
      halted.push(request)
      return { kind: 'done' }
    }
  }
  return {
    adapter,
    dispatched,
    halted,
    answer: (requestId: string, observation: Observation) => {
      answered.set(requestId, observation)
      waiting.get(requestId)?.(observation)
      waiting.delete(requestId)
    },
    ids: () => dispatched.map((request) => request.subtaskId)
  }
}

const spec = (id: string, patch: Partial<SubtaskSpec> = {}): SubtaskSpec => ({
  id,
  botId: `bot-${id}`,
  botName: `Bot ${id}`,
  agent: 'codex',
  model: 'gpt-6.3-astra',
  goal: `整理 ${id}`,
  evidenceUid: `item-${id}`,
  evidenceTitle: `事项 ${id}`,
  permission: 'read-only',
  budget: 1,
  dependsOn: [],
  sideEffect: false,
  ...patch
})

const graph = (subtasks: SubtaskSpec[], patch: Partial<TaskGraph> = {}): TaskGraph => ({
  version: 1,
  graphId: 'graph-0001',
  revision: 1,
  createdAt: 1,
  parentGoal: '目标',
  budgetCap: 10,
  maxParallel: 2,
  subtasks,
  ...patch
})

const yes = { confirmed: true, confirmedSideEffects: [] }
const no = { confirmed: false, confirmedSideEffects: [] }

describe('multi-bot scheduler', () => {
  it('persists request identity before a send and resumes uncertain work by observation only', async () => {
    const wire = syntheticAdapter()
    const adapter = { ...wire.adapter, kind: 'orca-owner-rpc' as const }
    const checkpoints: ReturnType<ReturnType<typeof createScheduler>['snapshot']>[] = []
    const scheduler = createScheduler(
      {
        ...adapter,
        async dispatch(request) {
          expect(checkpoints.at(-1)?.subtasks[0]?.requestId).toBe(request.requestId)
          await adapter.dispatch(request)
          return { kind: 'unknown', reason: 'connection cut' }
        }
      },
      {
        persist: async (snapshot) => {
          checkpoints.push(snapshot)
        }
      }
    )
    await scheduler.start(graph([spec('s1'), spec('s2', { dependsOn: ['s1'] })]), yes)
    const saved = checkpoints.at(-1)!
    expect(saved.subtasks.map(({ state }) => state)).toEqual(['dispatched', 'pending'])
    const recovered = createScheduler(adapter)
    recovered.restore(saved)
    wire.answer(saved.subtasks[0]!.requestId, { kind: 'succeeded', result: '原请求的答复' })
    const after = await recovered.poll()
    expect(after.summary.state).toBe('partial')
    expect(after.subtasks[0]?.result).toBe('原请求的答复')
    expect(wire.ids()).toEqual(['s1'])
  })

  it('never dispatches without an explicit confirmation', async () => {
    const w = syntheticAdapter()
    const scheduler = createScheduler(w.adapter)
    const result = await scheduler.start(graph([spec('s1')]), no)
    expect(result.kind).toBe('refused')
    expect(w.dispatched).toEqual([])
  })

  it('runs two independent subtasks in parallel and keeps each request id', async () => {
    const w = syntheticAdapter()
    const scheduler = createScheduler(w.adapter)
    const result = await scheduler.start(graph([spec('s1'), spec('s2')]), yes)
    expect(result.kind).toBe('ok')
    expect(w.ids().sort()).toEqual(['s1', 's2'])
    expect(new Set(w.dispatched.map((request) => request.requestId)).size).toBe(2)
    expect(result.snapshot.subtasks.every((entry) => entry.state === 'dispatched')).toBe(true)
  })

  it('bounds parallelism and starts the third subtask only after one finishes', async () => {
    const w = syntheticAdapter()
    const scheduler = createScheduler(w.adapter)
    await scheduler.start(graph([spec('s1'), spec('s2'), spec('s3')]), yes)
    expect(w.ids().sort()).toEqual(['s1', 's2'])
    w.answer(w.dispatched[0]!.requestId, { kind: 'succeeded', result: '[result] 成果' })
    const after = await scheduler.poll()
    expect(w.ids()).toContain('s3')
    expect(after.summary.state).toBe('running')
  })

  it('starts a dependent subtask only after its dependency succeeded', async () => {
    const w = syntheticAdapter()
    const scheduler = createScheduler(w.adapter)
    await scheduler.start(graph([spec('s1'), spec('s2', { dependsOn: ['s1'] })]), yes)
    expect(w.ids()).toEqual(['s1'])
    w.answer(w.dispatched[0]!.requestId, { kind: 'succeeded', result: '[result] 成果' })
    await scheduler.poll()
    expect(w.ids()).toEqual(['s1', 's2'])
  })

  it('cancels the downstream subtask when its dependency fails', async () => {
    const w = syntheticAdapter()
    const scheduler = createScheduler(w.adapter)
    await scheduler.start(graph([spec('s1'), spec('s2', { dependsOn: ['s1'] })]), yes)
    w.answer(w.dispatched[0]!.requestId, { kind: 'failed', reason: '执行者未能交付' })
    const after = await scheduler.poll()
    const downstream = after.subtasks.find((entry) => entry.subtaskId === 's2')
    expect(downstream?.state).toBe('canceled')
    expect(downstream?.reason).toContain('上游任务未完成')
    expect(w.ids()).toEqual(['s1'])
    expect(after.summary).toMatchObject({ state: 'failed', failed: 1, canceled: 1 })
  })

  it('rejects a subtask that would exceed the confirmed budget without dispatching it', async () => {
    const w = syntheticAdapter()
    const scheduler = createScheduler(w.adapter)
    const result = await scheduler.start(graph([spec('s1'), spec('s2')], { budgetCap: 1 }), yes)
    expect(w.ids()).toEqual(['s1'])
    const rejected = result.snapshot.subtasks.find((entry) => entry.subtaskId === 's2')
    expect(rejected?.state).toBe('rejected')
    expect(rejected?.reason).toContain('预算')
    expect(result.snapshot.budgetSpent).toBe(1)
  })

  it('needs its own confirmation for a subtask with side effects', async () => {
    const w = syntheticAdapter()
    const scheduler = createScheduler(w.adapter)
    const result = await scheduler.start(graph([spec('s1', { sideEffect: true })]), {
      confirmed: true,
      confirmedSideEffects: []
    })
    expect(w.dispatched).toEqual([])
    expect(result.snapshot.subtasks[0]?.state).toBe('rejected')
    const second = createScheduler(w.adapter)
    await second.start(graph([spec('s1', { sideEffect: true })]), {
      confirmed: true,
      confirmedSideEffects: ['s1']
    })
    expect(w.dispatched).toHaveLength(1)
  })

  it('isolates subtasks on a confirmed pause and refuses an unconfirmed one', async () => {
    const w = syntheticAdapter()
    const scheduler = createScheduler(w.adapter)
    await scheduler.start(graph([spec('s1'), spec('s2')]), yes)
    const refused = await scheduler.halt('pause', false)
    expect(refused.kind).toBe('refused')
    expect(w.halted).toEqual([])
    const halted = await scheduler.halt('pause', true)
    expect(halted.kind).toBe('ok')
    expect(halted.snapshot.subtasks.every((entry) => entry.state === 'paused')).toBe(true)
    expect(w.halted.map((request) => request.mode)).toEqual(['pause', 'pause'])
    expect(halted.snapshot.summary.state).toBe('canceled')
  })

  it('isolates the old version on a reword and a late reply cannot change the new one', async () => {
    const w = syntheticAdapter({ defer: true })
    const scheduler = createScheduler(w.adapter)
    await scheduler.start(graph([spec('s1')]), yes)
    const oldRequestId = w.dispatched[0]!.requestId
    const inFlight = scheduler.poll()
    const revised = await scheduler.revise(
      graph([spec('s2')], { graphId: 'graph-0002', revision: 2 }),
      yes
    )
    expect(revised.kind).toBe('ok')
    w.answer(oldRequestId, { kind: 'succeeded', result: '[result] 迟到的旧成果' })
    const after = await inFlight
    expect(after.revision).toBe(2)
    expect(after.subtasks.map((entry) => entry.subtaskId)).toEqual(['s2'])
    expect(after.subtasks[0]?.state).toBe('dispatched')
    expect(after.isolated.map((entry) => entry.subtaskId)).toEqual(['s1'])
    expect(after.isolated[0]?.state).toBe('stale')
    expect(after.summary.succeeded).toBe(0)
    expect(w.halted.some((request) => request.subtaskId === 's1')).toBe(true)
  })

  it('refuses a reword that the user has not confirmed', async () => {
    const w = syntheticAdapter()
    const scheduler = createScheduler(w.adapter)
    await scheduler.start(graph([spec('s1')]), yes)
    const refused = await scheduler.revise(graph([spec('s2')], { revision: 2 }), no)
    expect(refused.kind).toBe('refused')
    expect(w.ids()).toEqual(['s1'])
  })

  it('isolates a subtask that outlives its wait and cancels what depended on it', async () => {
    const w = syntheticAdapter()
    let clock = 1000
    const scheduler = createScheduler(w.adapter, {
      now: () => clock,
      timeoutMs: 500
    })
    await scheduler.start(graph([spec('s1'), spec('s2', { dependsOn: ['s1'] })]), yes)
    w.answer(w.dispatched[0]!.requestId, { kind: 'running' })
    clock = 2000
    const after = await scheduler.poll()
    expect(after.subtasks[0]?.state).toBe('timed-out')
    expect(after.subtasks[1]?.state).toBe('canceled')
    expect(w.halted).toEqual([])
    expect(after.summary.state).toBe('failed')
  })

  it('summarizes a partial completion', async () => {
    const w = syntheticAdapter()
    const scheduler = createScheduler(w.adapter)
    await scheduler.start(graph([spec('s1'), spec('s2')]), yes)
    w.answer(w.dispatched[0]!.requestId, { kind: 'succeeded', result: '[result] 成果' })
    w.answer(w.dispatched[1]!.requestId, { kind: 'failed', reason: '执行者未能交付' })
    const after = await scheduler.poll()
    expect(after.summary).toMatchObject({ state: 'partial', succeeded: 1, failed: 1 })
  })

  it('reports the adapter kind so a synthetic run can never be mistaken for a real one', async () => {
    const w = syntheticAdapter()
    const scheduler = createScheduler(w.adapter)
    const result = await scheduler.start(graph([spec('s1')]), yes)
    expect(result.snapshot.adapterKind).toBe('synthetic-test')
  })
})

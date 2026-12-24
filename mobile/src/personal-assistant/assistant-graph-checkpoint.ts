import * as z from 'zod'
import { lazyZodSchema } from '../../../src/shared/schema/lazy-zod-schema'
import type { GraphSnapshot } from './multi-bot-scheduler-types'
import { MAX_SUBTASKS } from './task-graph'

const checkpointSchema = lazyZodSchema(() => {
  const text = z.string().max(24_000)
  const token = z.string().max(500)
  const count = z.number().int().nonnegative().max(1_000_000)
  const row = z.object({
    subtaskId: token,
    requestId: token,
    botId: token,
    botName: token,
    agent: token,
    model: token,
    permission: z.literal('read-only'),
    budget: count,
    goal: token,
    evidenceUid: token,
    projectId: token,
    scope: z.enum(['public-project-readonly', 'plain-text-home-qa']),
    evidenceTitle: token,
    routeReason: token.optional(),
    dependsOn: z.array(token).max(MAX_SUBTASKS),
    sideEffect: z.boolean(),
    state: z.enum([
      'pending',
      'dispatched',
      'running',
      'succeeded',
      'failed',
      'canceled',
      'paused',
      'rejected',
      'timed-out',
      'stale'
    ]),
    reason: text.optional(),
    eventId: token.optional(),
    result: text.optional(),
    dispatchedAt: z.number().int().positive().optional(),
    finishedAt: z.number().int().positive().optional()
  })
  return z.object({
    adapterKind: z.enum(['orca-owner-rpc', 'orca-plain-text-home-rpc']),
    graphId: z.string().regex(/^[a-zA-Z0-9_-]{8,96}$/),
    revision: count,
    parentGoal: token,
    budgetCap: count,
    budgetSpent: count,
    summary: z.object({
      state: z.enum(['idle', 'running', 'succeeded', 'failed', 'canceled', 'partial']),
      succeeded: count,
      failed: count,
      canceled: count,
      pending: count,
      reason: text
    }),
    subtasks: z.array(row).min(1).max(MAX_SUBTASKS),
    isolated: z.array(row).max(MAX_SUBTASKS * 4)
  })
})

export function parseGraphCheckpoint(raw: string): GraphSnapshot {
  if (raw.length > 256_000) {
    throw new Error('assistant checkpoint is too large')
  }
  const snapshot = checkpointSchema.parse(JSON.parse(raw))
  for (const entry of snapshot.subtasks) {
    if (
      (entry.state === 'dispatched' || entry.state === 'running') &&
      (!entry.requestId.startsWith(`${snapshot.graphId}-`) || !entry.dispatchedAt)
    ) {
      throw new Error('assistant checkpoint has an invalid request')
    }
  }
  return snapshot
}

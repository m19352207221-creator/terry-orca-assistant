import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import * as z from 'zod'

export const PLANNER = 'gpt-6.3-astra'
export const CALL_TURNS = 4
const id = lazyZodSchema(() => z.string().regex(/^[a-zA-Z0-9_-]{8,96}$/))
const ref = lazyZodSchema(() => z.enum(['r1', 'r2', 'r3', 'r4', 'r5']))
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\r\n]+$/)
export const AssistantRequest = lazyZodSchema(() =>
  z.strictObject({
    requestId: id,
    sessionId: id,
    consent: z.literal('subscription-only'),
    utterance: line(500),
    previous: z.strictObject({ ref, goal: line(180) }).nullable(),
    style: z.enum(['先说结论', '先给动作', '简短']).nullable(),
    evidence: z
      .array(z.strictObject({ ref, title: line(160), updated: z.number().int().positive() }))
      .min(1)
      .max(5)
  })
)
export type AssistantRequestData = z.infer<typeof AssistantRequest>
export const ACTIONS = [
  'summary',
  'checklist',
  'clarify',
  'external',
  'paid',
  'pause',
  'cancel',
  'retry'
] as const
export const AssistantDecision = lazyZodSchema(() =>
  z.strictObject({
    action: z.enum(ACTIONS),
    ref: z.union([ref, z.literal('none')]),
    goal: line(180),
    rationale: line(260)
  })
)
export const AssistantReply = lazyZodSchema(() =>
  z.strictObject({
    requestId: id,
    model: z.literal(PLANNER),
    hostEventId: line(160),
    decision: AssistantDecision,
    calls: z.literal(1),
    cost: z.literal('unknown')
  })
)
export type AssistantReplyData = z.infer<typeof AssistantReply>

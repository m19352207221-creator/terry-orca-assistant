import type { BotItemStatus } from '../../../src/shared/bots/bot-items'

export type AssistantModel = {
  name: string
  calls: number | 'unknown'
  cost: 'unknown' | 'none' | 'paid'
}

export type AssistantPlan = {
  version: 1
  revision: number
  goal: string
  rationale: string
  references: Array<{ uid: string; number: number; title: string }>
  candidate_bot: { id: string; name: string }
  model: AssistantModel
  expected_calls: number | 'unknown'
  expected_cost: 'unknown' | 'none' | 'paid'
  side_effects: string[]
  requires_confirmation: true
}

export type PlanContext = {
  evidence: readonly {
    uid: string
    number: number
    title: string
    status: BotItemStatus
    snoozedUntil: number | null
    updatedAt: number
  }[]
  candidateBot: { id: string; name: string }
  model: AssistantModel
  now?: number
}

export type PlanValidation =
  | { kind: 'valid'; plan: AssistantPlan }
  | { kind: 'invalid'; reason: string }

import { safeLearningEntries, safeRoutingStats } from './routing-memory'
import type { LearningEntry } from './routing-feedback'

export type RoutingStat = {
  project: string
  category: string
  botId: string
  successes: number
  failures: number
  reworks: number
  lastUsed: number
  requests?: string[]
}

export type PortableMemory = {
  version: 2
  source: { kind: 'orca-personal-memory'; label: string }
  confirmed_preferences: Record<string, string>
  temporary_instruction: string | null
  project_context: Record<string, string>
  feedback: string[]
  routing_stats?: RoutingStat[]
  routing_feedback?: LearningEntry[]
}

export type PortableMemoryInput = {
  confirmed_preferences: Record<string, string>
  temporary_instruction?: string | null
  project_context?: Record<string, string>
  feedback?: string[]
  routing_stats?: RoutingStat[]
  routing_feedback?: LearningEntry[]
}

const confirmedLabel = 'user-confirmed'

export const emptyPortableMemory = (): PortableMemory => ({
  version: 2,
  source: { kind: 'orca-personal-memory', label: confirmedLabel },
  confirmed_preferences: {},
  temporary_instruction: null,
  project_context: {},
  feedback: []
})

function safeMap(input: unknown, maxValue: number): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {}
  }
  const safe: Record<string, string> = {}
  for (const [key, value] of Object.entries(input)) {
    if (
      /^[a-z][a-z0-9_.-]{0,40}$/.test(key) &&
      typeof value === 'string' &&
      value.trim().length > 0 &&
      value.length <= maxValue
    ) {
      safe[key] = value.trim()
    }
  }
  return safe
}

export function exportPortableMemory(input: PortableMemoryInput): string {
  const memory: PortableMemory = {
    version: 2,
    source: { kind: 'orca-personal-memory', label: confirmedLabel },
    confirmed_preferences: safeMap(input.confirmed_preferences, 200),
    temporary_instruction:
      typeof input.temporary_instruction === 'string' &&
      input.temporary_instruction.trim().length <= 500
        ? input.temporary_instruction.trim() || null
        : null,
    project_context: safeMap(input.project_context, 300),
    feedback: Array.isArray(input.feedback)
      ? input.feedback
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .map((item) => item.trim().slice(0, 300))
          .slice(0, 20)
      : [],
    ...(input.routing_stats !== undefined
      ? { routing_stats: safeRoutingStats(input.routing_stats) }
      : {}),
    ...(input.routing_feedback !== undefined
      ? { routing_feedback: safeLearningEntries(input.routing_feedback) }
      : {})
  }
  return JSON.stringify(memory, null, 2) + '\n'
}

export function importPortableMemory(raw: string): PortableMemory {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('记忆文件不是有效 JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('记忆文件格式不受支持')
  }
  const value = parsed as Record<string, unknown>
  const source = value.source
  if (
    value.version !== 2 ||
    !source ||
    typeof source !== 'object' ||
    Array.isArray(source) ||
    (source as Record<string, unknown>).kind !== 'orca-personal-memory' ||
    ((source as Record<string, unknown>).label !== undefined &&
      (source as Record<string, unknown>).label !== 'user-confirmed')
  ) {
    throw new Error('记忆文件版本或来源不受支持')
  }
  const confirmed = safeMap(value.confirmed_preferences, 200)
  const project = safeMap(value.project_context, 300)
  const routingStats = safeRoutingStats(value.routing_stats)
  const routingFeedback = safeLearningEntries(value.routing_feedback)
  const temporary =
    typeof value.temporary_instruction === 'string' &&
    value.temporary_instruction.trim().length <= 500
      ? value.temporary_instruction.trim() || null
      : value.temporary_instruction === null
        ? null
        : (() => {
            throw new Error('临时指令格式不受支持')
          })()
  if (
    !Array.isArray(value.feedback) ||
    value.feedback.some((item) => typeof item !== 'string' || item.trim().length === 0)
  ) {
    throw new Error('反馈字段格式不受支持')
  }
  const feedback = value.feedback.map((item) => item.trim().slice(0, 300)).slice(0, 20)
  if (Object.keys(confirmed).some((key) => Object.hasOwn(project, key))) {
    throw new Error('确认偏好与项目上下文存在键冲突')
  }
  return {
    version: 2,
    source: { kind: 'orca-personal-memory', label: confirmedLabel },
    confirmed_preferences: confirmed,
    temporary_instruction: temporary,
    project_context: project,
    feedback,
    ...(value.routing_stats !== undefined ? { routing_stats: routingStats } : {}),
    ...(value.routing_feedback !== undefined ? { routing_feedback: routingFeedback } : {})
  }
}

export function personalOnly(input: PortableMemory): PortableMemory {
  return {
    ...emptyPortableMemory(),
    confirmed_preferences: safeMap(input.confirmed_preferences, 200),
    ...(input.routing_stats !== undefined
      ? { routing_stats: safeRoutingStats(input.routing_stats) }
      : {}),
    ...(input.routing_feedback !== undefined
      ? { routing_feedback: safeLearningEntries(input.routing_feedback) }
      : {})
  }
}

export function mergePreferences(current: PortableMemory, raw: string): PortableMemory {
  if (raw.length > 16384) {
    throw new Error('偏好文件过大')
  }
  const input = importPortableMemory(raw)
  const source = JSON.parse(raw)
  if (
    source.source.label !== 'user-confirmed' ||
    !source.confirmed_preferences ||
    Array.isArray(source.confirmed_preferences) ||
    typeof source.confirmed_preferences !== 'object' ||
    Object.keys(source.confirmed_preferences).length !==
      Object.keys(input.confirmed_preferences).length ||
    input.temporary_instruction ||
    Object.keys(input.project_context).length ||
    input.feedback.length
  ) {
    throw new Error('仅导入已确认的个人偏好')
  }
  const next = personalOnly(current)
  for (const [key, value] of Object.entries(input.confirmed_preferences)) {
    if (next.confirmed_preferences[key] && next.confirmed_preferences[key] !== value) {
      throw new Error('原偏好冲突')
    }
    next.confirmed_preferences[key] = value
  }
  if (input.routing_stats !== undefined) {
    next.routing_stats = safeRoutingStats(input.routing_stats)
  }
  if (input.routing_feedback !== undefined) {
    next.routing_feedback = safeLearningEntries(input.routing_feedback)
  }
  return next
}

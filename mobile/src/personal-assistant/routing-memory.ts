import type { RoutingStat } from './native-assistant-policy'
import {
  MAX_LEARNING_ENTRIES,
  MAX_LEARNING_WEIGHT,
  type LearningEntry,
  type LearningScope
} from './routing-feedback'

const learningId = /^[a-zA-Z0-9_-]{8,96}$/

function learningScope(value: unknown): LearningScope | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const raw = value as Record<string, unknown>
  const text = (input: unknown, max: number) =>
    typeof input === 'string' && input.trim().length > 0 ? input.trim().slice(0, max) : ''
  const project = text(raw.project, 120)
  const category = text(raw.category, 80)
  const botId = text(raw.botId, 160)
  return project && category && botId ? { project, category, botId } : null
}

/** Stored learning is bounded and validated on read; an unusable entry is dropped, never repaired. */
export function safeLearningEntries(input: unknown): LearningEntry[] {
  if (input === undefined) {
    return []
  }
  if (!Array.isArray(input)) {
    throw new Error('学习记录格式不受支持')
  }
  return input
    .flatMap((item): LearningEntry[] => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return []
      }
      const entry = item as Record<string, unknown>
      const scope = learningScope(entry.scope)
      const id = typeof entry.id === 'string' && learningId.test(entry.id) ? entry.id : ''
      const requestId =
        typeof entry.requestId === 'string' && learningId.test(entry.requestId)
          ? entry.requestId
          : ''
      const at = typeof entry.at === 'number' && Number.isInteger(entry.at) && entry.at > 0
      const weight =
        typeof entry.weight === 'number' &&
        Number.isFinite(entry.weight) &&
        Math.abs(entry.weight) <= MAX_LEARNING_WEIGHT
      const note = typeof entry.note === 'string' ? entry.note.trim().slice(0, 200) : ''
      const revokedAt =
        entry.revokedAt === null ||
        (typeof entry.revokedAt === 'number' &&
          Number.isInteger(entry.revokedAt) &&
          entry.revokedAt > 0)
      if (
        !scope ||
        !id ||
        !requestId ||
        !at ||
        !weight ||
        !note ||
        !revokedAt ||
        typeof entry.revoked !== 'boolean' ||
        (entry.kind !== 'outcome' && entry.kind !== 'correction') ||
        (entry.source !== 'terminal-receipt' && entry.source !== 'user-correction')
      ) {
        return []
      }
      return [
        {
          id,
          kind: entry.kind,
          source: entry.source,
          scope,
          requestId,
          at: entry.at as number,
          weight: entry.weight as number,
          note,
          revoked: entry.revoked,
          revokedAt: entry.revokedAt as number | null
        }
      ]
    })
    .slice(-MAX_LEARNING_ENTRIES)
}

export function safeRoutingStats(input: unknown): RoutingStat[] {
  if (input === undefined) {
    return []
  }
  if (!Array.isArray(input)) {
    throw new Error('路由统计格式不受支持')
  }
  return input
    .filter(
      (value): value is Record<string, unknown> =>
        !!value && typeof value === 'object' && !Array.isArray(value)
    )
    .map((value) => ({
      project: typeof value.project === 'string' ? value.project.trim().slice(0, 120) : '',
      category: typeof value.category === 'string' ? value.category.trim().slice(0, 80) : '',
      botId: typeof value.botId === 'string' ? value.botId.trim().slice(0, 160) : '',
      successes:
        typeof value.successes === 'number' && Number.isInteger(value.successes)
          ? value.successes
          : -1,
      failures:
        typeof value.failures === 'number' && Number.isInteger(value.failures)
          ? value.failures
          : -1,
      reworks:
        typeof value.reworks === 'number' && Number.isInteger(value.reworks) ? value.reworks : -1,
      lastUsed:
        typeof value.lastUsed === 'number' && Number.isFinite(value.lastUsed) ? value.lastUsed : 0,
      requests: Array.isArray(value.requests)
        ? value.requests
            .filter(
              (id): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{8,96}$/.test(id)
            )
            .slice(-20)
        : []
    }))
    .filter(
      (value) =>
        value.project.length > 0 &&
        value.category.length > 0 &&
        value.botId.length > 0 &&
        value.successes >= 0 &&
        value.successes <= 100000 &&
        value.failures >= 0 &&
        value.failures <= 100000 &&
        value.reworks >= 0 &&
        value.reworks <= 100000 &&
        value.lastUsed > 0
    )
    .slice(0, 200)
}

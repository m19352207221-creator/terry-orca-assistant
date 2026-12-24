import type { RoutingStat } from './native-assistant-policy'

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

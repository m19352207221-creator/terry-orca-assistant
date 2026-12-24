export type LearningScope = { project: string; category: string; botId: string }

export type LearningEntry = {
  id: string
  kind: 'outcome' | 'correction'
  source: 'terminal-receipt' | 'user-correction'
  scope: LearningScope
  requestId: string
  at: number
  weight: number
  note: string
  revoked: boolean
  revokedAt: number | null
}

export const MAX_LEARNING_ENTRIES = 200
export const MAX_LEARNING_WEIGHT = 5

const terminal = new Set(['succeeded', 'failed', 'canceled'])
const idPattern = /^[a-zA-Z0-9_-]{8,96}$/

export function learningPaused(confirmed: Record<string, string>): boolean {
  return confirmed['learning.enabled'] === 'false'
}

function entriesOf(list: readonly LearningEntry[] | undefined): readonly LearningEntry[] {
  return list ?? []
}

/** A refused write hands back the very list it was given, so a caller can compare by identity. */
function unchanged(list: readonly LearningEntry[] | undefined): LearningEntry[] {
  return (list ?? []) as LearningEntry[]
}

function append(list: readonly LearningEntry[] | undefined, entry: LearningEntry): LearningEntry[] {
  return [...entriesOf(list), entry].slice(-MAX_LEARNING_ENTRIES)
}

/** Only a terminal receipt teaches anything, and a request id is never counted twice. */
export function recordTerminalOutcome(
  list: readonly LearningEntry[] | undefined,
  confirmed: Record<string, string>,
  input: { scope: LearningScope; requestId: string; state: string; at: number }
): LearningEntry[] {
  if (learningPaused(confirmed) || !terminal.has(input.state)) {
    return unchanged(list)
  }
  if (!idPattern.test(input.requestId)) {
    return unchanged(list)
  }
  if (entriesOf(list).some((entry) => entry.requestId === input.requestId)) {
    return unchanged(list)
  }
  return append(list, {
    id: 'L-' + input.requestId,
    kind: 'outcome',
    source: 'terminal-receipt',
    scope: input.scope,
    requestId: input.requestId,
    at: input.at,
    weight: input.state === 'succeeded' ? 2 : input.state === 'failed' ? -1 : -0.5,
    note: '终态回执 ' + input.state,
    revoked: false,
    revokedAt: null
  })
}

/** An explicit correction carries its source, time and scope. A temporary instruction never lands here. */
export function recordCorrection(
  list: readonly LearningEntry[] | undefined,
  confirmed: Record<string, string>,
  input: {
    scope: LearningScope
    requestId: string
    at: number
    note: string
    temporary?: boolean
    weight?: number
  }
): LearningEntry[] {
  if (learningPaused(confirmed) || input.temporary) {
    return unchanged(list)
  }
  if (!idPattern.test(input.requestId) || !input.note.trim()) {
    return unchanged(list)
  }
  if (entriesOf(list).some((entry) => entry.requestId === input.requestId)) {
    return unchanged(list)
  }
  const weight = Math.max(-MAX_LEARNING_WEIGHT, Math.min(MAX_LEARNING_WEIGHT, input.weight ?? 3))
  return append(list, {
    id: 'C-' + input.requestId,
    kind: 'correction',
    source: 'user-correction',
    scope: input.scope,
    requestId: input.requestId,
    at: input.at,
    weight,
    note: input.note.trim().slice(0, 200),
    revoked: false,
    revokedAt: null
  })
}

export function revokeLearning(
  list: readonly LearningEntry[] | undefined,
  id: string,
  at: number
): LearningEntry[] {
  return entriesOf(list).map((entry) =>
    entry.id === id ? { ...entry, revoked: true, revokedAt: at } : entry
  )
}

export function clearLearning(
  list: readonly LearningEntry[] | undefined,
  scope?: Pick<LearningScope, 'project' | 'category'>
): LearningEntry[] {
  if (!scope) {
    return []
  }
  return entriesOf(list).filter(
    (entry) => entry.scope.project !== scope.project || entry.scope.category !== scope.category
  )
}

/** The active entries that justify a ranking, newest first. Revoked ones are never cited. */
export function learningBasis(
  list: readonly LearningEntry[] | undefined,
  scope: LearningScope
): LearningEntry[] {
  return entriesOf(list)
    .filter(
      (entry) =>
        !entry.revoked &&
        entry.scope.project === scope.project &&
        entry.scope.category === scope.category &&
        entry.scope.botId === scope.botId
    )
    .slice()
    .sort((a, b) => b.at - a.at)
}

export function learningScore(
  list: readonly LearningEntry[] | undefined,
  scope: LearningScope
): number {
  const total = learningBasis(list, scope).reduce((sum, entry) => sum + entry.weight, 0)
  return Math.max(-MAX_LEARNING_WEIGHT, Math.min(MAX_LEARNING_WEIGHT, total))
}

export function learningLines(list: readonly LearningEntry[] | undefined): string[] {
  return entriesOf(list)
    .slice()
    .sort((a, b) => b.at - a.at)
    .map(
      (entry) =>
        (entry.revoked ? '已撤销 · ' : '') +
        entry.scope.project +
        ' / ' +
        entry.scope.category +
        ' · ' +
        entry.scope.botId +
        ' · ' +
        (entry.source === 'user-correction' ? '明确纠正' : '终态回执') +
        ' · ' +
        new Date(entry.at).toISOString().slice(0, 10) +
        ' · ' +
        entry.note
    )
}

export type LearningExport = {
  version: 1
  kind: 'orca-assistant-learning'
  entries: LearningEntry[]
}

export function exportLearning(list: readonly LearningEntry[] | undefined): string {
  const payload: LearningExport = {
    version: 1,
    kind: 'orca-assistant-learning',
    entries: [...entriesOf(list)]
  }
  return JSON.stringify(payload, null, 2) + '\n'
}

function scopeOf(value: unknown): LearningScope | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const raw = value as Record<string, unknown>
  const text = (input: unknown, max: number) =>
    typeof input === 'string' && input.trim().length > 0 ? input.trim().slice(0, max) : null
  const project = text(raw.project, 120)
  const category = text(raw.category, 80)
  const botId = text(raw.botId, 160)
  return project && category && botId ? { project, category, botId } : null
}

/** Validated import: an unusable field rejects the whole file rather than guessing. */
export function importLearning(raw: string): LearningEntry[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('学习文件不是有效 JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('学习文件格式不受支持')
  }
  const value = parsed as Record<string, unknown>
  if (value.version !== 1 || value.kind !== 'orca-assistant-learning') {
    throw new Error('学习文件版本或来源不受支持')
  }
  if (!Array.isArray(value.entries) || value.entries.length > MAX_LEARNING_ENTRIES) {
    throw new Error('学习条目数量或格式不受支持')
  }
  return value.entries.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('学习条目格式不受支持')
    }
    const entry = item as Record<string, unknown>
    const scope = scopeOf(entry.scope)
    const id = typeof entry.id === 'string' && idPattern.test(entry.id) ? entry.id : null
    const requestId =
      typeof entry.requestId === 'string' && idPattern.test(entry.requestId)
        ? entry.requestId
        : null
    const at =
      typeof entry.at === 'number' && Number.isInteger(entry.at) && entry.at > 0 ? entry.at : null
    const weight =
      typeof entry.weight === 'number' &&
      Number.isFinite(entry.weight) &&
      Math.abs(entry.weight) <= MAX_LEARNING_WEIGHT
        ? entry.weight
        : null
    const note = typeof entry.note === 'string' && entry.note.trim() ? entry.note.trim() : null
    const revokedAt =
      entry.revokedAt === null ||
      (typeof entry.revokedAt === 'number' &&
        Number.isInteger(entry.revokedAt) &&
        entry.revokedAt > 0)
        ? (entry.revokedAt as number | null)
        : undefined
    if (
      !scope ||
      !id ||
      !requestId ||
      at === null ||
      weight === null ||
      !note ||
      revokedAt === undefined ||
      typeof entry.revoked !== 'boolean' ||
      (entry.kind !== 'outcome' && entry.kind !== 'correction') ||
      (entry.source !== 'terminal-receipt' && entry.source !== 'user-correction')
    ) {
      throw new Error('学习条目字段不受支持')
    }
    return {
      id,
      kind: entry.kind,
      source: entry.source,
      scope,
      requestId,
      at,
      weight,
      note: note.slice(0, 200),
      revoked: entry.revoked,
      revokedAt
    }
  })
}

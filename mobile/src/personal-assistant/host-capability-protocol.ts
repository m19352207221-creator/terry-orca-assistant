/**
 * What a host must state about a Bot before the assistant may hand it a project subtask. No host in
 * this revision sends these facts, so every Bot stays excluded; see mobile/docs/host-capability-protocol.md.
 */

/** The key a `bots.list` bot record carries its facts under. */
export const HOST_CAPABILITY_KEY = 'assistantDispatch'

export const HOST_CAPABILITY_FIELDS = [
  'projectVisibility',
  'acceptsProjectDispatch',
  'budgetLimit',
  'budgetUsed'
] as const

export type HostCapabilityField = (typeof HOST_CAPABILITY_FIELDS)[number]

export type HostBotCapabilityFacts = {
  /** `public`: a project other people can see; `private`: the owner's own. */
  projectVisibility: 'public' | 'private'
  acceptsProjectDispatch: boolean
  budgetLimit: number
  budgetUsed: number
}

export type HostCapabilityRead = {
  /** Only the fields the host stated with the exact type; a field is never inferred or defaulted. */
  stated: Partial<HostBotCapabilityFacts>
  missing: readonly HostCapabilityField[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

export function readHostBotCapabilityFacts(record: unknown): HostCapabilityRead {
  const block = isRecord(record) ? record[HOST_CAPABILITY_KEY] : undefined
  const stated: Partial<HostBotCapabilityFacts> = {}
  const missing: HostCapabilityField[] = []
  if (!isRecord(block)) {
    return { stated, missing: [...HOST_CAPABILITY_FIELDS] }
  }
  const visibility = block.projectVisibility
  if (typeof visibility === 'string' && (visibility === 'public' || visibility === 'private')) {
    stated.projectVisibility = visibility
  } else {
    missing.push('projectVisibility')
  }
  const accepts = block.acceptsProjectDispatch
  if (typeof accepts === 'boolean') {
    stated.acceptsProjectDispatch = accepts
  } else {
    missing.push('acceptsProjectDispatch')
  }
  const limit = block.budgetLimit
  if (isAmount(limit)) {
    stated.budgetLimit = limit
  } else {
    missing.push('budgetLimit')
  }
  const used = block.budgetUsed
  if (isAmount(used)) {
    stated.budgetUsed = used
  } else {
    missing.push('budgetUsed')
  }
  return { stated, missing }
}

/** Versioned facts a host must state before the assistant may hand a Bot a project subtask. */

/** The key a `bots.list` bot record carries its facts under. */
export const HOST_CAPABILITY_KEY = 'assistantDispatch'

export const HOST_CAPABILITY_FIELDS = [
  'privacyScope',
  'acceptsProjectDispatch',
  'budgetLimit',
  'budgetUsed',
  'allowedProjectIds',
  'readOnly',
  'productionOutbound',
  'source',
  'updatedAt'
] as const

export type HostCapabilityField = (typeof HOST_CAPABILITY_FIELDS)[number]

export type HostBotCapabilityFacts = {
  privacyScope: 'public' | 'private'
  acceptsProjectDispatch: boolean
  budgetLimit: number
  budgetUsed: number
  allowedProjectIds: string[]
  readOnly: boolean
  productionOutbound: boolean
  source: 'owner-manifest' | 'host-config'
  updatedAt: number
}

export type HostCapabilityRead = {
  /** Only the fields the host stated with the exact type; a field is never inferred or defaulted. */
  stated: Partial<HostBotCapabilityFacts>
  missing: readonly HostCapabilityField[]
  unknown: readonly HostCapabilityField[]
  version: number | null
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

export function readHostBotCapabilityFacts(record: unknown): HostCapabilityRead {
  const block = isRecord(record) ? record[HOST_CAPABILITY_KEY] : undefined
  const stated: Partial<HostBotCapabilityFacts> = {}
  const missing: HostCapabilityField[] = []
  const unknown: HostCapabilityField[] = []
  if (!isRecord(block)) {
    return { stated, missing: [...HOST_CAPABILITY_FIELDS], unknown: [], version: null }
  }
  const version = typeof block.version === 'number' ? block.version : null
  const privacyScope = block.privacyScope
  if (privacyScope === 'public' || privacyScope === 'private') {
    stated.privacyScope = privacyScope
  } else if (privacyScope === 'unknown') {
    unknown.push('privacyScope')
  } else {
    missing.push('privacyScope')
  }
  const accepts = block.acceptsProjectDispatch
  if (typeof accepts === 'boolean') {
    stated.acceptsProjectDispatch = accepts
  } else if (accepts === 'unknown') {
    unknown.push('acceptsProjectDispatch')
  } else {
    missing.push('acceptsProjectDispatch')
  }
  const limit = block.budgetLimit
  if (isAmount(limit)) {
    stated.budgetLimit = limit
  } else if (limit === 'unknown') {
    unknown.push('budgetLimit')
  } else {
    missing.push('budgetLimit')
  }
  const used = block.budgetUsed
  if (isAmount(used)) {
    stated.budgetUsed = used
  } else if (used === 'unknown') {
    unknown.push('budgetUsed')
  } else {
    missing.push('budgetUsed')
  }
  const projects = block.allowedProjectIds
  if (Array.isArray(projects) && projects.every((id): id is string => typeof id === 'string')) {
    stated.allowedProjectIds = [...projects]
  } else if (projects === 'unknown') {
    unknown.push('allowedProjectIds')
  } else {
    missing.push('allowedProjectIds')
  }
  const readOnly = block.readOnly
  if (typeof readOnly === 'boolean') {
    stated.readOnly = readOnly
  } else if (readOnly === 'unknown') {
    unknown.push('readOnly')
  } else {
    missing.push('readOnly')
  }
  const productionOutbound = block.productionOutbound
  if (typeof productionOutbound === 'boolean') {
    stated.productionOutbound = productionOutbound
  } else if (productionOutbound === 'unknown') {
    unknown.push('productionOutbound')
  } else {
    missing.push('productionOutbound')
  }
  const source = block.source
  if (source === 'owner-manifest' || source === 'host-config') {
    stated.source = source
  } else if (source === 'unknown') {
    unknown.push('source')
  } else {
    missing.push('source')
  }
  const updatedAt = block.updatedAt
  if (typeof updatedAt === 'number' && Number.isFinite(updatedAt) && updatedAt > 0) {
    stated.updatedAt = updatedAt
  } else if (updatedAt === 'unknown') {
    unknown.push('updatedAt')
  } else {
    missing.push('updatedAt')
  }
  return { stated, missing, unknown, version }
}

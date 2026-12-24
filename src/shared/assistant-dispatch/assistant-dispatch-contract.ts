/**
 * What a host must state about a Bot before the personal assistant may hand it a project subtask.
 *
 * Version 2. Every field is read with its exact type: a field the host leaves out, states with
 * another type, or states as `unknown` refuses dispatch. Nothing is inferred from a Bot's name, its
 * online state or any chat content. The host enforces the same contract where the Bot's comment is
 * admitted, so a phone that misreads a record still cannot dispatch.
 */

/** The key a `bots.list` bot record carries its contract under. */
export const ASSISTANT_DISPATCH_KEY = 'assistantDispatch'

export const ASSISTANT_DISPATCH_CONTRACT_VERSION = 2
export const ASSISTANT_DISPATCH_MANIFEST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

export const ASSISTANT_DISPATCH_FIELDS = [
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

export type AssistantDispatchField = (typeof ASSISTANT_DISPATCH_FIELDS)[number]

/** Where the host read the facts: an owner/admin capability manifest, or the host's own config. */
export const ASSISTANT_DISPATCH_SOURCES = ['owner-manifest', 'host-config'] as const
export type AssistantDispatchSource = (typeof ASSISTANT_DISPATCH_SOURCES)[number]

export type AssistantDispatchPrivacyScope = 'public' | 'private' | 'unknown'

export type AssistantDispatchContract = {
  version: number
  privacyScope: AssistantDispatchPrivacyScope
  acceptsProjectDispatch: boolean | 'unknown'
  /** Declared external spend this Bot may still commit, in whole units. */
  budgetLimit: number
  /** What the host has already admitted against that limit. */
  budgetUsed: number
  /** The only projects a subtask may name. */
  allowedProjectIds: readonly string[]
  readOnly: boolean | 'unknown'
  /** Whether a subtask may act outside its item (send, publish, pay, write). */
  productionOutbound: boolean | 'unknown'
  source: AssistantDispatchSource
  updatedAt: number
  /** Owner-declared routing terms. Advisory only and never an authorization grant. */
  duties?: readonly string[]
}

export type AssistantDispatchRead = {
  /** The version the host stated, or null when it stated none. */
  version: number | null
  /** Only the fields the host stated with the exact type; nothing is defaulted. */
  stated: Partial<AssistantDispatchContract>
  /** Fields the host left out or stated with another type. */
  missing: readonly AssistantDispatchField[]
  /** Fields the host stated as `unknown`. */
  unknown: readonly AssistantDispatchField[]
}

export type AssistantDispatchRequirement = {
  /** The project the subtask is for; the host checks it against the Bot's own project too. */
  projectId: string
  /** Declared external spend of this subtask, in whole units; a read-only subtask declares 0. */
  budget: number
  /** The subtask acts outside its item. */
  outward: boolean
}

export type AssistantDispatchRefusalCode =
  | 'no-contract'
  | 'unsupported-version'
  | 'field-missing'
  | 'field-unknown'
  | 'private-scope'
  | 'dispatch-refused'
  | 'not-read-only'
  | 'project-not-allowed'
  | 'budget-exceeded'
  | 'outbound-disabled'

export type AssistantDispatchRefusal = { code: AssistantDispatchRefusalCode; message: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const isUnknownWord = (value: unknown): boolean => value === 'unknown'

export function readAssistantDispatchDuties(value: unknown): readonly string[] | undefined {
  if (
    Array.isArray(value) &&
    value.length <= 16 &&
    value.every(
      (term): term is string =>
        typeof term === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} -]{1,31}$/u.test(term)
    )
  ) {
    return [...new Set(value.map((term) => term.trim().toLowerCase()))]
  }
  return undefined
}

/** The contract as a host stated it on one bot record; never a default, never a guess. */
export function readAssistantDispatchContract(record: unknown): AssistantDispatchRead {
  const block = isRecord(record) ? record[ASSISTANT_DISPATCH_KEY] : undefined
  const stated: Partial<AssistantDispatchContract> = {}
  const missing: AssistantDispatchField[] = []
  const unknown: AssistantDispatchField[] = []
  if (!isRecord(block)) {
    return { version: null, stated, missing: [...ASSISTANT_DISPATCH_FIELDS], unknown }
  }
  const version = typeof block.version === 'number' ? block.version : null

  const scope = block.privacyScope
  if (scope === 'public' || scope === 'private') {
    stated.privacyScope = scope
  } else if (isUnknownWord(scope)) {
    unknown.push('privacyScope')
  } else {
    missing.push('privacyScope')
  }

  const accepts = block.acceptsProjectDispatch
  if (typeof accepts === 'boolean') {
    stated.acceptsProjectDispatch = accepts
  } else if (isUnknownWord(accepts)) {
    unknown.push('acceptsProjectDispatch')
  } else {
    missing.push('acceptsProjectDispatch')
  }

  for (const field of ['budgetLimit', 'budgetUsed'] as const) {
    const amount = block[field]
    if (isAmount(amount)) {
      stated[field] = amount
    } else if (isUnknownWord(amount)) {
      unknown.push(field)
    } else {
      missing.push(field)
    }
  }

  const projects = block.allowedProjectIds
  const duties = readAssistantDispatchDuties(block.duties)
  if (duties) {
    stated.duties = duties
  }
  if (Array.isArray(projects) && projects.every((id): id is string => typeof id === 'string')) {
    stated.allowedProjectIds = [...projects]
  } else if (isUnknownWord(projects)) {
    unknown.push('allowedProjectIds')
  } else {
    missing.push('allowedProjectIds')
  }

  for (const field of ['readOnly', 'productionOutbound'] as const) {
    const flag = block[field]
    if (typeof flag === 'boolean') {
      stated[field] = flag
    } else if (isUnknownWord(flag)) {
      unknown.push(field)
    } else {
      missing.push(field)
    }
  }

  const source = block.source
  if (
    typeof source === 'string' &&
    (ASSISTANT_DISPATCH_SOURCES as readonly string[]).includes(source)
  ) {
    stated.source = source as AssistantDispatchSource
  } else if (isUnknownWord(source)) {
    unknown.push('source')
  } else {
    missing.push('source')
  }

  const updatedAt = block.updatedAt
  if (typeof updatedAt === 'number' && Number.isFinite(updatedAt) && updatedAt > 0) {
    stated.updatedAt = updatedAt
  } else {
    missing.push('updatedAt')
  }

  return { version, stated, missing, unknown }
}

/** The contract only when the host stated every field and none as unknown; null otherwise. */
export function completeAssistantDispatchContract(
  read: AssistantDispatchRead
): AssistantDispatchContract | null {
  if (
    read.version !== ASSISTANT_DISPATCH_CONTRACT_VERSION ||
    read.missing.length > 0 ||
    read.unknown.length > 0
  ) {
    return null
  }
  return read.stated as AssistantDispatchContract
}

/**
 * One reason this Bot may not take this subtask, or null when it may. The same function decides on
 * the phone and at the host's admission, so neither can be more permissive than the other.
 */
export function assistantDispatchRefusal(
  read: AssistantDispatchRead,
  requirement: AssistantDispatchRequirement
): AssistantDispatchRefusal | null {
  if (read.version === null && read.missing.length === ASSISTANT_DISPATCH_FIELDS.length) {
    return { code: 'no-contract', message: '宿主未提供派工能力合同' }
  }
  if (read.version !== ASSISTANT_DISPATCH_CONTRACT_VERSION) {
    return { code: 'unsupported-version', message: '派工能力合同版本不受支持' }
  }
  if (read.missing.length > 0) {
    return { code: 'field-missing', message: `missing fields: ${read.missing.join(', ')}` }
  }
  if (read.unknown.length > 0) {
    return { code: 'field-unknown', message: `unknown fields: ${read.unknown.join(', ')}` }
  }
  const contract = read.stated as AssistantDispatchContract
  if (contract.privacyScope !== 'public') {
    return { code: 'private-scope', message: '私人范围不参与派工' }
  }
  if (contract.acceptsProjectDispatch !== true) {
    return { code: 'dispatch-refused', message: '不允许接收项目派工' }
  }
  if (contract.readOnly !== true) {
    return { code: 'not-read-only', message: '合同未声明只读' }
  }
  if (!contract.allowedProjectIds.includes(requirement.projectId)) {
    return { code: 'project-not-allowed', message: '项目不在派工白名单' }
  }
  if (!Number.isSafeInteger(requirement.budget) || requirement.budget < 0) {
    return { code: 'budget-exceeded', message: '子任务预算无效' }
  }
  if (contract.budgetUsed + requirement.budget > contract.budgetLimit) {
    return { code: 'budget-exceeded', message: '预算不足' }
  }
  if (requirement.outward && contract.productionOutbound !== true) {
    return { code: 'outbound-disabled', message: '未启用生产外发' }
  }
  return null
}

// The owner/admin capability manifest a host states assistant dispatch under, and the host's own
// record of what it admitted. Nothing here is inferred from a Bot's name, its online state or any
// chat content: a Bot without an entry in the manifest has no contract, so it is never dispatchable.
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import {
  ASSISTANT_DISPATCH_CONTRACT_VERSION,
  readAssistantDispatchDuties
} from '../../shared/assistant-dispatch/assistant-dispatch-contract'

export const ASSISTANT_DISPATCH_MANIFEST_FILE = 'assistant-dispatch-manifest.json'
export const ASSISTANT_DISPATCH_LEDGER_FILE = 'assistant-dispatch-ledger.json'

export type AssistantDispatchManifestEntry = {
  botId: string
  projectId: string
  projectUpdatedAt: number
  privacyScope: 'public' | 'private' | 'unknown'
  acceptsProjectDispatch: boolean | 'unknown'
  readOnly: boolean | 'unknown'
  productionOutbound: boolean | 'unknown'
  budgetLimit: number
  budgetUsed: number
  allowedProjectIds: readonly string[]
  duties?: readonly string[]
}

export type AssistantDispatchManifest = {
  version: typeof ASSISTANT_DISPATCH_CONTRACT_VERSION
  updatedAt: number
  bots: readonly AssistantDispatchManifestEntry[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isTriState = (value: unknown): value is boolean | 'unknown' =>
  typeof value === 'boolean' || value === 'unknown'

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

function parseEntry(value: unknown): AssistantDispatchManifestEntry | null {
  if (!isRecord(value) || typeof value.botId !== 'string' || value.botId.length === 0) {
    return null
  }
  if (typeof value.projectId !== 'string' || value.projectId.length === 0) {
    return null
  }
  if (!isAmount(value.projectUpdatedAt) || value.projectUpdatedAt === 0) {
    return null
  }
  const scope = value.privacyScope
  if (scope !== 'public' && scope !== 'private' && scope !== 'unknown') {
    return null
  }
  if (
    !isTriState(value.acceptsProjectDispatch) ||
    !isTriState(value.readOnly) ||
    !isTriState(value.productionOutbound) ||
    !isAmount(value.budgetLimit) ||
    !isAmount(value.budgetUsed)
  ) {
    return null
  }
  const projects = value.allowedProjectIds
  const duties = readAssistantDispatchDuties(value.duties)
  if (!Array.isArray(projects) || !projects.every((id): id is string => typeof id === 'string')) {
    return null
  }
  return {
    botId: value.botId,
    projectId: value.projectId,
    projectUpdatedAt: value.projectUpdatedAt,
    privacyScope: scope,
    acceptsProjectDispatch: value.acceptsProjectDispatch,
    readOnly: value.readOnly,
    productionOutbound: value.productionOutbound,
    budgetLimit: value.budgetLimit,
    budgetUsed: value.budgetUsed,
    allowedProjectIds: [...projects],
    ...(duties ? { duties } : {})
  }
}

function parseManifest(raw: string): AssistantDispatchManifest | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (
    !isRecord(parsed) ||
    parsed.version !== ASSISTANT_DISPATCH_CONTRACT_VERSION ||
    typeof parsed.updatedAt !== 'number' ||
    !Number.isSafeInteger(parsed.updatedAt) ||
    parsed.updatedAt <= 0 ||
    !Array.isArray(parsed.bots)
  ) {
    return null
  }
  const bots: AssistantDispatchManifestEntry[] = []
  const seen = new Set<string>()
  for (const value of parsed.bots) {
    const entry = parseEntry(value)
    // One malformed or repeated entry voids the whole manifest: a partly read grant is not a grant.
    if (!entry || seen.has(entry.botId)) {
      return null
    }
    seen.add(entry.botId)
    bots.push(entry)
  }
  return { version: ASSISTANT_DISPATCH_CONTRACT_VERSION, updatedAt: parsed.updatedAt, bots }
}

export async function readAssistantDispatchManifest(
  dir: string = getCanonicalUserDataPath()
): Promise<AssistantDispatchManifest | null> {
  try {
    return parseManifest(await readFile(join(dir, ASSISTANT_DISPATCH_MANIFEST_FILE), 'utf8'))
  } catch {
    return null
  }
}

/** Any legacy ledger needs reconciliation before the transactional ledger may be used. */
export async function assistantDispatchLegacyLedgerAbsent(
  dir: string = getCanonicalUserDataPath()
): Promise<boolean> {
  try {
    await lstat(join(dir, ASSISTANT_DISPATCH_LEDGER_FILE))
    return false
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT'
  }
}

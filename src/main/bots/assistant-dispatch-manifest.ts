// The owner/admin capability manifest a host states assistant dispatch under, and the host's own
// record of what it admitted. Nothing here is inferred from a Bot's name, its online state or any
// chat content: a Bot without an entry in the manifest has no contract, so it is never dispatchable.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomically } from '../filesystem/atomic-file-publication'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import {
  ASSISTANT_DISPATCH_CONTRACT_VERSION,
  ASSISTANT_DISPATCH_KEY,
  type AssistantDispatchContract
} from '../../shared/assistant-dispatch/assistant-dispatch-contract'

export const ASSISTANT_DISPATCH_MANIFEST_FILE = 'assistant-dispatch-manifest.json'
export const ASSISTANT_DISPATCH_LEDGER_FILE = 'assistant-dispatch-ledger.json'

export type AssistantDispatchManifestEntry = {
  botId: string
  privacyScope: 'public' | 'private' | 'unknown'
  acceptsProjectDispatch: boolean | 'unknown'
  readOnly: boolean | 'unknown'
  productionOutbound: boolean | 'unknown'
  budgetLimit: number
  budgetUsed: number
  allowedProjectIds: readonly string[]
}

export type AssistantDispatchManifest = {
  version: typeof ASSISTANT_DISPATCH_CONTRACT_VERSION
  updatedAt: number
  bots: readonly AssistantDispatchManifestEntry[]
}

export type AssistantDispatchLedger = {
  version: 1
  spent: Readonly<Record<string, number>>
  requests?: Readonly<Record<string, true>>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isTriState = (value: unknown): value is boolean | 'unknown' =>
  typeof value === 'boolean' || value === 'unknown'

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

function parseEntry(value: unknown): AssistantDispatchManifestEntry | null {
  if (!isRecord(value) || typeof value.botId !== 'string' || value.botId.length === 0) {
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
  if (!Array.isArray(projects) || !projects.every((id): id is string => typeof id === 'string')) {
    return null
  }
  return {
    botId: value.botId,
    privacyScope: scope,
    acceptsProjectDispatch: value.acceptsProjectDispatch,
    readOnly: value.readOnly,
    productionOutbound: value.productionOutbound,
    budgetLimit: value.budgetLimit,
    budgetUsed: value.budgetUsed,
    allowedProjectIds: [...projects]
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
    !Number.isFinite(parsed.updatedAt) ||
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

const cache = new Map<string, { mtimeMs: number; manifest: AssistantDispatchManifest | null }>()

/** The manifest this host's owner installed, or null when none is installed or it does not parse. */
export function readAssistantDispatchManifest(
  dir: string = getCanonicalUserDataPath()
): AssistantDispatchManifest | null {
  const path = join(dir, ASSISTANT_DISPATCH_MANIFEST_FILE)
  let mtimeMs: number
  try {
    if (!existsSync(path)) {
      cache.delete(path)
      return null
    }
    mtimeMs = statSync(path).mtimeMs
  } catch {
    return null
  }
  const cached = cache.get(path)
  if (cached && cached.mtimeMs === mtimeMs) {
    return cached.manifest
  }
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return null
  }
  const manifest = parseManifest(raw)
  cache.set(path, { mtimeMs, manifest })
  return manifest
}

/** What this host already admitted per Bot, so a stated budget is spent by the host, not by a client. */
export function readAssistantDispatchLedger(
  dir: string = getCanonicalUserDataPath()
): AssistantDispatchLedger {
  const path = join(dir, ASSISTANT_DISPATCH_LEDGER_FILE)
  try {
    if (!existsSync(path)) {
      return { version: 1, spent: {}, requests: {} }
    }
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.spent)) {
      return { version: 1, spent: {}, requests: {} }
    }
    const spent: Record<string, number> = {}
    for (const [botId, amount] of Object.entries(parsed.spent)) {
      if (isAmount(amount)) {
        spent[botId] = amount
      }
    }
    const requests: Record<string, true> = {}
    if (isRecord(parsed.requests)) {
      for (const [requestId, admitted] of Object.entries(parsed.requests)) {
        if (admitted === true) {
          requests[requestId] = true
        }
      }
    }
    return { version: 1, spent, requests }
  } catch {
    return { version: 1, spent: {}, requests: {} }
  }
}

/** Charges an admitted dispatch to the ledger; a zero-budget dispatch writes nothing. */
export function recordAssistantDispatchSpend(
  botId: string,
  amount: number,
  requestId: string,
  dir: string = getCanonicalUserDataPath()
): void {
  if (!Number.isInteger(amount) || amount <= 0) {
    return
  }
  const current = readAssistantDispatchLedger(dir)
  if (current.requests?.[requestId]) {
    return
  }
  const spent = { ...current.spent, [botId]: (current.spent[botId] ?? 0) + amount }
  const requests = { ...current.requests, [requestId]: true as const }
  writeFileAtomically(
    join(dir, ASSISTANT_DISPATCH_LEDGER_FILE),
    JSON.stringify({ version: 1, spent, requests }),
    { mode: 0o600 }
  )
}

/**
 * The contract a `bots.list` record carries for this Bot, or nothing when the manifest names no
 * such Bot. `budgetUsed` is the manifest's figure plus what this host already admitted.
 */
export function assistantDispatchBlockOf(args: {
  botId: string
  manifest: AssistantDispatchManifest | null
  ledger: AssistantDispatchLedger
}): Record<string, AssistantDispatchContract> {
  const entry = args.manifest?.bots.find((bot) => bot.botId === args.botId)
  if (!args.manifest || !entry) {
    return {}
  }
  return {
    [ASSISTANT_DISPATCH_KEY]: {
      version: ASSISTANT_DISPATCH_CONTRACT_VERSION,
      privacyScope: entry.privacyScope,
      acceptsProjectDispatch: entry.acceptsProjectDispatch,
      budgetLimit: entry.budgetLimit,
      budgetUsed: entry.budgetUsed + (args.ledger.spent[args.botId] ?? 0),
      allowedProjectIds: [...entry.allowedProjectIds],
      readOnly: entry.readOnly,
      productionOutbound: entry.productionOutbound,
      source: 'owner-manifest',
      updatedAt: args.manifest.updatedAt
    }
  }
}

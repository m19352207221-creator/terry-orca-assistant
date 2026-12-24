import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { randomUUID } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import {
  PUBLIC_COMPARISON_REPO_ID,
  PUBLIC_COMPARISON_SCOPE,
  type PublicComparisonEvidence,
  type PublicComparisonInput,
  type PublicComparisonReply
} from '../../shared/rpc-contract/speech/public-comparison'
import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import {
  agentSessionAccountHomesEqual,
  isLegacyAgentSessionAccountHome
} from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { isPathInsideOrEqual } from '../../shared/file-access/cross-platform-path'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { readPublicComparisonEvidence } from './assistant-public-comparison-source'
import type { Bot } from '../../shared/bot-types'

export const PUBLIC_COMPARISON_GRANT_FILE = 'assistant-public-comparison.json'
const MAX_GRANT_AGE = 24 * 60 * 60_000
const PREVIEW_TTL = 120_000

const grantSchema = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(2),
    scope: z.literal(PUBLIC_COMPARISON_SCOPE),
    repositoryId: z.literal(PUBLIC_COMPARISON_REPO_ID),
    botId: z.string().min(1).max(128),
    deviceId: z.string().min(1).max(128),
    botUpdatedAt: z.number().int().positive(),
    agent: z.literal('dsh'),
    provider: z.literal('deepseek'),
    model: z.string().min(1).max(128),
    updatedAt: z.number().int().positive(),
    expiresAt: z.number().int().positive(),
    budget: z.literal(0)
  })
)
type Grant = z.output<typeof grantSchema>

async function readGrant(profile: string): Promise<Grant> {
  try {
    const data = await readFile(join(profile, PUBLIC_COMPARISON_GRANT_FILE), 'utf8')
    if (data.length > 8192) {
      throw new Error('grant_too_large')
    }
    const grant = grantSchema.parse(JSON.parse(data))
    const now = Date.now()
    if (
      grant.updatedAt > now ||
      grant.botUpdatedAt > grant.updatedAt ||
      now >= grant.expiresAt ||
      grant.expiresAt - grant.updatedAt > MAX_GRANT_AGE
    ) {
      throw new Error('grant_expired')
    }
    return grant
  } catch {
    throw new Error('public_comparison_grant_unavailable')
  }
}

export function admitPublicComparisonTarget(
  enabled: boolean,
  bot: Bot | undefined,
  grant: Pick<Grant, 'botId' | 'agent' | 'botUpdatedAt' | 'model'>
) {
  if (
    !enabled ||
    !bot ||
    bot.id !== grant.botId ||
    bot.name !== '\u9a8c\u6536-Bot' ||
    bot.agent !== grant.agent ||
    bot.updatedAt !== grant.botUpdatedAt ||
    bot.launch?.model !== grant.model ||
    bot.permissionMode !== 'ask' ||
    bot.paused ||
    !bot.chatSessionId ||
    bot.shareViewer ||
    bot.shares?.length ||
    bot.members.length
  ) {
    throw new Error('public_comparison_target_unavailable')
  }
  return { ...bot, chatSessionId: bot.chatSessionId }
}

function admittedBot(runtime: OrcaRuntimeService, grant: Grant) {
  return admitPublicComparisonTarget(
    runtime.bots.enabled(),
    runtime.bots.list().find(({ id }) => id === grant.botId),
    grant
  )
}

type Key = { requestId: string; botId: string; deviceId: string }
type Preview = {
  grant: Grant
  expiresAt: number
  confirmation: string
  evidence: PublicComparisonEvidence
}
const previews = new Map<string, Preview>()
const running = new Map<string, AbortController>()

function keyOf(profile: string, key: Key): string {
  return JSON.stringify([profile, key.deviceId, key.botId, key.requestId])
}

async function prepareBotRuntime(runtime: OrcaRuntimeService, grant: Grant, profile: string) {
  await runtime.ensureStructuredAgentSessionHost()
  const bot = admittedBot(runtime, grant)
  const host = getStructuredAgentSessionHost()
  const record = host?.deps.store.getRecord(bot.chatSessionId)
  const adapter = host?.deps.agents.registration(grant.agent)?.adapter
  if (
    !record ||
    record.provider !== grant.agent ||
    !isNativeLocalLocation(record.location) ||
    record.location.workspaceId !== folderWorkspaceKey(bot.folderWorkspaceId) ||
    !isLegacyAgentSessionAccountHome(record.accountHome) ||
    record.accountHome.variable !== 'DSH_HOME'
  ) {
    throw new Error('public_comparison_bot_runtime_unavailable')
  }
  if (!adapter?.publicComparison) {
    throw new Error('public_comparison_dsh_restricted_runtime_unavailable')
  }
  const accountHome = await host?.deps.launchAccountHome?.(record)
  if (!accountHome || !agentSessionAccountHomesEqual(accountHome, record.accountHome)) {
    throw new Error('public_comparison_bot_account_unverified')
  }
  const [profileRoot, accountRoot] = await Promise.all([
    realpath(profile),
    realpath(record.accountHome.path)
  ])
  if (profileRoot === accountRoot || !isPathInsideOrEqual(profileRoot, accountRoot)) {
    throw new Error('public_comparison_requires_isolated_account')
  }
  return {
    run: adapter.publicComparison,
    accountHome: { ...record.accountHome, path: accountRoot },
    sessionId: bot.chatSessionId
  }
}

export async function publicComparison(
  runtime: OrcaRuntimeService,
  deviceId: string,
  input: PublicComparisonInput
): Promise<PublicComparisonReply> {
  const profile = getProfileUserDataPath()
  const grant = await readGrant(profile)
  if (grant.deviceId !== deviceId) {
    throw new Error('public_comparison_owner_phone_required')
  }
  const key = { requestId: input.requestId, deviceId, botId: grant.botId }
  const cacheKey = keyOf(profile, key)
  if (profile !== getProfileUserDataPath()) {
    throw new Error('public_comparison_profile_changed')
  }
  const store = runtime.botItems.store(false)
  const { receipt } = await store.publicComparisonReceipt(key, 'read')
  if (input.action === 'pause' || input.action === 'cancel') {
    const hadPreview = previews.delete(cacheKey)
    if (!receipt && !hadPreview) {
      throw new Error('public_comparison_request_not_found')
    }
    const stopped = await store.publicComparisonReceipt(key, input.action)
    if (stopped.changed) {
      running.get(cacheKey)?.abort()
    }
    return (
      stopped.receipt ?? {
        requestId: key.requestId,
        scope: PUBLIC_COMPARISON_SCOPE,
        budget: 0,
        state: input.action === 'pause' ? 'paused' : 'canceled'
      }
    )
  }
  if (receipt) {
    return receipt.state === 'running' && !running.has(cacheKey)
      ? { ...receipt, state: 'unknown' }
      : receipt
  }
  if (input.action === 'status') {
    throw new Error('public_comparison_request_not_found')
  }
  admittedBot(runtime, grant)
  if (input.action === 'preview') {
    const now = Date.now()
    for (const [k, preview] of previews) {
      if (preview.expiresAt <= now) {
        previews.delete(k)
      }
    }
    if (previews.size >= 16) {
      throw new Error('public_comparison_preview_limit')
    }
    const evidence = await readPublicComparisonEvidence()
    if (previews.size >= 16) {
      throw new Error('public_comparison_preview_limit')
    }
    const confirmation = randomUUID()
    const expiresAt = Math.min(grant.expiresAt, Date.now() + PREVIEW_TTL)
    previews.set(cacheKey, { grant, expiresAt, confirmation, evidence })
    return {
      requestId: key.requestId,
      scope: PUBLIC_COMPARISON_SCOPE,
      budget: 0,
      state: 'preview',
      confirmation,
      expiresAt,
      repositoryId: grant.repositoryId,
      commits: evidence
    }
  }
  const preview = previews.get(cacheKey)
  if (
    !preview ||
    preview.confirmation !== input.confirmation ||
    preview.expiresAt <= Date.now() ||
    JSON.stringify(preview.grant) !== JSON.stringify(grant)
  ) {
    throw new Error('public_comparison_confirmation_required')
  }
  const [evidence, adapter] = await Promise.all([
    readPublicComparisonEvidence(),
    prepareBotRuntime(runtime, grant, profile)
  ])
  const authorize = async () => {
    if (profile !== getProfileUserDataPath()) {
      throw new Error('public_comparison_profile_changed')
    }
    const current = await readGrant(profile)
    if (
      profile !== getProfileUserDataPath() ||
      JSON.stringify(current) !== JSON.stringify(grant) ||
      admittedBot(runtime, current).chatSessionId !== adapter.sessionId
    ) {
      throw new Error('public_comparison_authority_changed')
    }
  }
  await authorize()
  if (
    preview !== previews.get(cacheKey) ||
    preview.expiresAt <= Date.now() ||
    JSON.stringify(evidence) !== JSON.stringify(preview.evidence)
  ) {
    throw new Error('public_comparison_confirmation_changed')
  }
  const claim = await store.publicComparisonReceipt(key, 'claim')
  if (!claim.changed || !claim.receipt) {
    if (claim.receipt) {
      return claim.receipt
    }
    throw new Error('public_comparison_claim_failed')
  }
  previews.delete(cacheKey)
  const abort = new AbortController()
  running.set(cacheKey, abort)
  const beforeTurn = async () => {
    await authorize()
    const { receipt } = await store.publicComparisonReceipt(key, 'read')
    if (receipt?.state !== 'running') {
      throw new Error('public_comparison_stopped')
    }
  }
  void (async () => {
    try {
      await beforeTurn()
      const answer = await adapter.run({
        requestId: key.requestId,
        accountHome: adapter.accountHome,
        model: grant.model,
        evidence,
        signal: abort.signal,
        beforeTurn
      })
      await authorize()
      await store.publicComparisonReceipt(key, answer)
    } catch {
      await store.publicComparisonReceipt(key, 'fail').catch(() => undefined)
    } finally {
      running.delete(cacheKey)
    }
  })()
  return claim.receipt
}

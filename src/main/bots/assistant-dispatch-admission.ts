import {
  ASSISTANT_DISPATCH_CONTRACT_VERSION,
  ASSISTANT_DISPATCH_MANIFEST_MAX_AGE_MS,
  assistantDispatchRefusal,
  readAssistantDispatchContract,
  type AssistantDispatchContract,
  type AssistantDispatchRefusal
} from '../../shared/assistant-dispatch/assistant-dispatch-contract'
import type { Bot } from '../../shared/bot-types'
import type { Project } from '../../shared/project/project-types'
import type { AssistantDispatchManifest } from './assistant-dispatch-manifest'

export type AssistantDispatchRequest = {
  contractVersion: number
  requestId: string
  projectId: string
  budget: number
  readOnly: true
  outward: boolean
  scope: 'public-project-readonly'
}

type DispatchBot = Pick<
  Bot,
  'id' | 'projectId' | 'paused' | 'permissionMode' | 'shareViewer' | 'shares' | 'members'
>

export type AssistantDispatchAuthority = {
  bot: DispatchBot | undefined
  project: Pick<Project, 'id' | 'updatedAt'> | undefined
  ownerView: boolean
  projectVisibility: 'public' | 'private' | 'unknown'
  toolFreeDelivery: boolean
  legacyLedgerAbsent: boolean
}

type Admission =
  | { ok: true; contract: AssistantDispatchContract }
  | { ok: false; refusal: AssistantDispatchRefusal }

const refuse = (code: AssistantDispatchRefusal['code'], message: string): Admission => ({
  ok: false,
  refusal: { code, message }
})

export function admitAssistantDispatch(args: {
  authority: AssistantDispatchAuthority
  manifest: AssistantDispatchManifest | null
  request: Pick<AssistantDispatchRequest, 'projectId' | 'budget' | 'outward'>
  now: number
  spent: number
}): Admission {
  const { authority, manifest, request, now, spent } = args
  const { bot, project } = authority
  const entry = manifest?.bots.find((candidate) => candidate.botId === bot?.id)
  if (!bot || !manifest || !entry) {
    return refuse('no-contract', 'No owner manifest for this Bot.')
  }
  if (manifest.version !== ASSISTANT_DISPATCH_CONTRACT_VERSION) {
    return refuse('unsupported-version', 'Unsupported owner manifest version.')
  }
  if (
    manifest.updatedAt > now ||
    now - manifest.updatedAt >= ASSISTANT_DISPATCH_MANIFEST_MAX_AGE_MS
  ) {
    return refuse('dispatch-refused', 'Owner manifest is expired or future-dated.')
  }
  if (
    !project ||
    project.id !== bot.projectId ||
    project.id !== entry.projectId ||
    project.id !== request.projectId ||
    project.updatedAt !== entry.projectUpdatedAt ||
    project.updatedAt > manifest.updatedAt
  ) {
    return refuse(
      'project-not-allowed',
      'Host project binding or revision differs from the manifest.'
    )
  }
  if (!authority.ownerView || bot.shareViewer || bot.shares?.length || bot.members.length) {
    return refuse(
      'private-scope',
      'The caller or Bot ACL is outside the owner-only dispatch scope.'
    )
  }
  if (authority.projectVisibility !== 'public') {
    return refuse('private-scope', 'The host cannot verify that this project is public.')
  }
  if (bot.paused || bot.permissionMode !== 'ask' || entry.readOnly !== true) {
    return refuse('not-read-only', 'Dispatch requires an active read-only Bot in Ask mode.')
  }
  if (request.outward || entry.productionOutbound !== false) {
    return refuse(
      'outbound-disabled',
      'Read-only dispatch requires production outbound to be disabled.'
    )
  }
  if (!authority.toolFreeDelivery) {
    return refuse(
      'not-read-only',
      'This owner-comment route cannot disable automatic tools and workers.'
    )
  }
  if (!authority.legacyLedgerAbsent || !Number.isSafeInteger(spent) || spent < 0) {
    return refuse('dispatch-refused', 'The dispatch budget ledger is unavailable.')
  }
  const contract: AssistantDispatchContract = {
    version: manifest.version,
    privacyScope: entry.privacyScope,
    acceptsProjectDispatch: entry.acceptsProjectDispatch,
    budgetLimit: entry.budgetLimit,
    budgetUsed: entry.budgetUsed + spent,
    allowedProjectIds: entry.allowedProjectIds,
    readOnly: entry.readOnly,
    productionOutbound: entry.productionOutbound,
    source: 'owner-manifest',
    updatedAt: manifest.updatedAt,
    ...(entry.duties ? { duties: entry.duties } : {})
  }
  const refusal = assistantDispatchRefusal(
    readAssistantDispatchContract({ assistantDispatch: contract }),
    request
  )
  return refusal ? { ok: false, refusal } : { ok: true, contract }
}

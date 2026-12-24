import {
  ASSISTANT_DISPATCH_CONTRACT_VERSION,
  ASSISTANT_DISPATCH_MANIFEST_MAX_AGE_MS
} from '../../../src/shared/assistant-dispatch/assistant-dispatch-contract'

export type BotCapability = {
  contractVersion?: number | null
  botId: string
  botName: string
  model: string | null
  agent: string
  paused: boolean
  closed: boolean
  projectId?: string
  duties?: readonly string[]
  /** `unknown` when the host does not say; an unverified fact never becomes a candidate. */
  privateProject: boolean | 'unknown'
  privacyScope?: 'public' | 'private' | 'unknown'
  acceptsProjectDispatch: boolean | 'unknown'
  /** The Bot's own chat permission mode; only `ask` satisfies a read-only subtask. */
  permissionMode: string | null
  budgetLimit: number | null
  budgetUsed: number | null
  allowedProjectIds?: readonly string[] | null
  readOnly?: boolean | 'unknown'
  productionOutbound?: boolean | 'unknown'
  source?: 'owner-manifest' | 'host-config' | null
  updatedAt?: number | null
  verifiable: boolean
}

export type SubtaskRequirement = {
  permission: 'read-only'
  budget: number
  projectId?: string
  outward?: boolean
}

export type BotExclusion = { botId: string; botName: string; reason: string }

/** One reason a Bot may not take a subtask, or null when it may. */
export function botExclusion(entry: BotCapability, requirement: SubtaskRequirement): string | null {
  if (entry.paused) {
    return '已暂停'
  }
  if (entry.closed) {
    return '已关闭或离线'
  }
  if (entry.privateProject !== false) {
    return entry.privateProject === true
      ? '私人或仅可查看的 Bot 不参与派工'
      : '无法核对是否为私人项目'
  }
  if (entry.contractVersion !== ASSISTANT_DISPATCH_CONTRACT_VERSION) {
    return 'Unsupported assistantDispatch contract version'
  }
  if (entry.privacyScope !== 'public' || entry.readOnly !== true) {
    return 'Public read-only capability is required'
  }
  const now = Date.now()
  if (
    !entry.source ||
    !entry.updatedAt ||
    entry.updatedAt > now ||
    now - entry.updatedAt >= ASSISTANT_DISPATCH_MANIFEST_MAX_AGE_MS
  ) {
    return 'Assistant dispatch contract is incomplete or expired'
  }
  const projectId = requirement.projectId ?? entry.projectId
  if (
    !projectId ||
    projectId !== entry.projectId ||
    !entry.allowedProjectIds?.includes(projectId)
  ) {
    return 'Project is outside the dispatch allowlist'
  }
  if (requirement.outward || entry.productionOutbound !== false) {
    return 'Read-only dispatch requires production outbound to be disabled'
  }
  if (entry.acceptsProjectDispatch !== true) {
    return entry.acceptsProjectDispatch === false
      ? '不允许接收项目派工'
      : '无法核对是否允许项目派工'
  }
  if (entry.permissionMode !== 'ask') {
    return entry.permissionMode === null
      ? '无法核对权限'
      : `缺少只读权限（当前为 ${entry.permissionMode}）`
  }
  if (entry.budgetLimit === null || entry.budgetUsed === null) {
    return '预算未知，无法核对'
  }
  if (entry.budgetUsed + requirement.budget > entry.budgetLimit) {
    return '超出预算'
  }
  if (!entry.verifiable) {
    return '无法核验事项'
  }
  return null
}

export function eligibleBots(
  entries: readonly BotCapability[],
  requirement: SubtaskRequirement
): { eligible: BotCapability[]; excluded: BotExclusion[] } {
  const eligible: BotCapability[] = []
  const excluded: BotExclusion[] = []
  for (const entry of entries) {
    const reason = botExclusion(entry, requirement)
    if (reason === null) {
      eligible.push(entry)
    } else {
      excluded.push({ botId: entry.botId, botName: entry.botName, reason })
    }
  }
  return { eligible, excluded }
}

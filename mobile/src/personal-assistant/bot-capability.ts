export type BotCapability = {
  contractVersion?: number | null
  botId: string
  botName: string
  model: string | null
  agent: string
  paused: boolean
  closed: boolean
  projectId?: string
  /** `unknown` when the host does not say; an unverified fact never becomes a candidate. */
  privateProject: boolean | 'unknown'
  privacyScope?: 'public' | 'private' | 'unknown'
  acceptsProjectDispatch: boolean | 'unknown'
  /** The Bot's own chat permission mode; only `ask` satisfies a read-only subtask. */
  permissionMode: string | null
  budgetLimit: number | null
  budgetUsed: number | null
  allowedProjectIds?: string[] | null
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
  if (
    entry.contractVersion !== undefined &&
    entry.contractVersion !== null &&
    entry.contractVersion !== 1
  ) {
    return 'Unsupported assistantDispatch contract version'
  }
  if (entry.paused) {
    return '已暂停'
  }
  if (entry.closed) {
    return '已关闭或离线'
  }
  if (
    entry.privateProject !== false ||
    (entry.contractVersion !== undefined &&
      entry.contractVersion !== null &&
      entry.privacyScope !== 'public')
  ) {
    return entry.privateProject === true
      ? '私人或仅可查看的 Bot 不参与派工'
      : '无法核对是否为私人项目'
  }
  if (
    entry.contractVersion !== undefined &&
    entry.contractVersion !== null &&
    entry.readOnly !== true
  ) {
    return entry.readOnly === false
      ? 'Dispatch is not read-only'
      : 'Read-only capability is unknown'
  }
  if (
    entry.contractVersion !== undefined &&
    entry.contractVersion !== null &&
    (!entry.source ||
      entry.updatedAt === null ||
      !entry.allowedProjectIds ||
      entry.productionOutbound === undefined)
  ) {
    return 'Assistant dispatch contract fields are incomplete'
  }
  const projectId = requirement.projectId ?? entry.projectId
  if (
    entry.contractVersion !== undefined &&
    entry.contractVersion !== null &&
    (!projectId || !entry.allowedProjectIds?.includes(projectId))
  ) {
    return 'Project is outside the dispatch allowlist'
  }
  if (
    entry.contractVersion !== undefined &&
    entry.contractVersion !== null &&
    requirement.outward &&
    entry.readOnly === true
  ) {
    return 'Read-only dispatch cannot perform outward actions'
  }
  if (entry.acceptsProjectDispatch !== true) {
    return entry.acceptsProjectDispatch === false
      ? '不允许接收项目派工'
      : '无法核对是否允许项目派工'
  }
  if (entry.permissionMode !== 'ask') {
    return entry.permissionMode === null
      ? '无法核对权限'
      : '缺少只读权限（当前为 ' + entry.permissionMode + '）'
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

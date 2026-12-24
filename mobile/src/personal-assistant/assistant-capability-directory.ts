import type { HomeBotRow } from '../home/bots/home-bot-rows'
import type { PhoneBot } from '../bots/host-bots-operations'
import type { BotCapability } from './bot-capability'
import {
  HOST_CAPABILITY_FIELDS,
  readHostBotCapabilityFacts,
  type HostCapabilityField
} from './host-capability-protocol'

type Row = Extract<HomeBotRow, { kind: 'bot' }>

export type BotCapabilityDirectory = {
  entries: BotCapability[]
  /** Protocol fields no listed Bot's host stated; each one keeps its Bot out of every subtask. */
  hostUnstated: readonly HostCapabilityField[]
}

/**
 * Every local Bot on the paired computer, with only the facts the host actually states. A fact the
 * host does not send stays `unknown`, so an unverifiable Bot is excluded instead of assumed.
 */
export function botCapabilityDirectory(
  rows: readonly HomeBotRow[],
  pairedHostId: string,
  readable: ReadonlySet<string>
): BotCapabilityDirectory {
  return buildBotCapabilityDirectory(
    rows
      .filter(
        (row): row is Row =>
          row.kind === 'bot' && row.executionHost === 'local' && row.pairedHostId === pairedHostId
      )
      .map((row) => ({ bot: row.bot, offline: !!row.offline })),
    readable
  )
}

export function buildBotCapabilityDirectory(
  bots: readonly { bot: PhoneBot; offline?: boolean }[],
  readable: ReadonlySet<string>
): BotCapabilityDirectory {
  const stated = new Set<HostCapabilityField>()
  const entries = bots.map(({ bot, offline }): BotCapability => {
    const host = readHostBotCapabilityFacts(bot)
    for (const field of HOST_CAPABILITY_FIELDS) {
      if (!host.missing.includes(field) && !host.unknown.includes(field)) {
        stated.add(field)
      }
    }
    const privacyScope = host.stated.privacyScope
    return {
      contractVersion: host.version,
      botId: bot.id,
      botName: bot.name,
      model: bot.launch?.model ?? null,
      agent: bot.agent,
      paused: bot.paused,
      closed: !!offline || !bot.chatSessionId,
      projectId: bot.projectId,
      duties: host.stated.duties,
      privateProject:
        bot.shareViewer || bot.shares?.length || bot.members.length
          ? true
          : privacyScope === undefined
            ? 'unknown'
            : privacyScope === 'private',
      privacyScope: host.stated.privacyScope ?? 'unknown',
      acceptsProjectDispatch: host.stated.acceptsProjectDispatch ?? 'unknown',
      permissionMode: bot.permissionMode ?? null,
      budgetLimit: host.stated.budgetLimit ?? null,
      budgetUsed: host.stated.budgetUsed ?? null,
      allowedProjectIds: host.stated.allowedProjectIds ?? null,
      readOnly: host.stated.readOnly ?? 'unknown',
      productionOutbound: host.stated.productionOutbound ?? 'unknown',
      source: host.stated.source ?? null,
      updatedAt: host.stated.updatedAt ?? null,
      verifiable: readable.has(bot.id)
    }
  })
  return {
    entries,
    hostUnstated: HOST_CAPABILITY_FIELDS.filter((field) => !stated.has(field))
  }
}

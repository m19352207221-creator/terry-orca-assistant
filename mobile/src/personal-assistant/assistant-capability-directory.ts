import type { HomeBotRow } from '../home/bots/home-bot-rows'
import type { BotCapability } from './bot-capability'

type Row = Extract<HomeBotRow, { kind: 'bot' }>

/**
 * Every local Bot on the paired computer, with only the facts the host actually states. A fact the
 * host does not send stays `unknown`, so an unverifiable Bot is excluded instead of assumed.
 */
export function botCapabilityDirectory(
  rows: readonly HomeBotRow[],
  pairedHostId: string,
  readable: ReadonlySet<string>
): BotCapability[] {
  return rows
    .filter(
      (row): row is Row =>
        row.kind === 'bot' && row.executionHost === 'local' && row.pairedHostId === pairedHostId
    )
    .map((row) => ({
      botId: row.bot.id,
      botName: row.bot.name,
      model: row.bot.launch?.model ?? null,
      agent: row.bot.agent,
      paused: row.bot.paused,
      closed: !!row.offline || !row.bot.chatSessionId,
      privateProject: row.bot.shareViewer ? true : 'unknown',
      acceptsProjectDispatch: 'unknown',
      permissionMode: row.bot.permissionMode ?? null,
      budgetLimit: null,
      budgetUsed: null,
      verifiable: readable.has(row.bot.id)
    }))
}

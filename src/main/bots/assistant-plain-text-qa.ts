import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  PLAIN_TEXT_QA_MODE,
  PLAIN_TEXT_QA_RISK_DISCLOSURE,
  type PlainTextQaBot,
  type PlainTextQaCatalog,
  type PlainTextQaReceiptInput,
  type PlainTextQaReply,
  type PlainTextQaSubmitInput
} from '../../shared/rpc-contract/speech/plain-text-qa'

export type PlainTextQaBridge = {
  catalog: (deviceId: string) => Promise<PlainTextQaCatalog>
  submit: (input: PlainTextQaSubmitInput, deviceId: string) => Promise<PlainTextQaReply>
  receipt: (input: PlainTextQaReceiptInput, deviceId: string) => Promise<PlainTextQaReply>
}

const VALID_MODEL_PATTERN = /^[a-z\d./:_-]{1,128}$/i

export function sanitizePlainTextModel(model: string | undefined | null): string | null {
  return model && VALID_MODEL_PATTERN.test(model) ? model : null
}

export async function readRuntimePlainTextCatalog(
  runtime: OrcaRuntimeService
): Promise<PlainTextQaCatalog> {
  const listing = runtime.bots.listing()
  if (!listing.botsEnabled) {
    return {
      mode: PLAIN_TEXT_QA_MODE,
      botsEnabled: false,
      riskDisclosure: PLAIN_TEXT_QA_RISK_DISCLOSURE,
      bots: []
    }
  }
  const byId = new Map(listing.bots.map((bot) => [bot.id, bot]))
  const roster = await runtime.bots.roster()
  const bots: PlainTextQaBot[] = []
  for (const entry of roster) {
    if (entry.server) {
      continue
    }
    const bot = byId.get(entry.id)
    if (!bot) {
      continue
    }
    bots.push({
      botId: bot.id,
      botName: bot.name,
      agent: bot.agent,
      paused: bot.paused === true || entry.paused === true,
      self: entry.self === true,
      ownerOnly: !bot.shareViewer && !bot.shares?.length && !bot.members.length,
      hasHome: Boolean(bot.chatSessionId),
      model: sanitizePlainTextModel(bot.launch?.model),
      specialty: entry.specialty?.trim() || null
    })
  }
  return {
    mode: PLAIN_TEXT_QA_MODE,
    botsEnabled: true,
    riskDisclosure: PLAIN_TEXT_QA_RISK_DISCLOSURE,
    bots
  }
}

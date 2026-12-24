// Where the host enforces the assistant dispatch contract: the same gate the phone runs, run again
// on the facts the host itself holds, before an assistant comment is admitted.
import {
  ASSISTANT_DISPATCH_CONTRACT_VERSION,
  assistantDispatchRefusal,
  readAssistantDispatchContract,
  type AssistantDispatchContract,
  type AssistantDispatchRefusal
} from '../../shared/assistant-dispatch/assistant-dispatch-contract'
import {
  assistantDispatchBlockOf,
  type AssistantDispatchLedger,
  type AssistantDispatchManifest
} from './assistant-dispatch-manifest'

export type AssistantDispatchRequest = {
  contractVersion: number
  requestId: string
  projectId: string
  budget: number
  readOnly: true
  outward: boolean
  scope: 'public-project-readonly'
}

export type AssistantDispatchAdmission =
  | { ok: true; contract: AssistantDispatchContract }
  | { ok: false; refusal: AssistantDispatchRefusal }

const refuse = (
  code: AssistantDispatchRefusal['code'],
  message: string
): AssistantDispatchAdmission => ({ ok: false, refusal: { code, message } })

/**
 * Admits one assistant dispatch against the host's own manifest and ledger, never against what a
 * client claims. A refusal here is final: the comment is not stored.
 */
export function admitAssistantDispatch(args: {
  bot: { id: string; projectId?: string; paused: boolean } | undefined
  manifest: AssistantDispatchManifest | null
  ledger: AssistantDispatchLedger
  request: AssistantDispatchRequest
  hasAttachments: boolean
  hasSkills: boolean
}): AssistantDispatchAdmission {
  const { bot, request } = args
  if (!bot) {
    return refuse('no-contract', '找不到目标 Bot')
  }
  if (bot.paused) {
    return refuse('dispatch-refused', 'Bot 已暂停')
  }
  if (request.contractVersion !== ASSISTANT_DISPATCH_CONTRACT_VERSION) {
    return refuse('unsupported-version', '请求的合同版本不受支持')
  }
  if (request.readOnly !== true) {
    return refuse('not-read-only', '只读派工必须声明 readOnly')
  }
  if (request.scope !== 'public-project-readonly' || request.requestId.length < 8) {
    return refuse('dispatch-refused', '娲惧伐璇锋眰缂哄皯鍚堝悓鑼冨洿鎴栬姹傛爣璇?')
  }
  if (args.hasAttachments || args.hasSkills) {
    return refuse('not-read-only', '只读派工不得携带附件或技能')
  }
  // The Bot's own bound project is a real host fact; a dispatch may only name that project.
  if (!bot.projectId) {
    return refuse('project-not-allowed', 'Bot 未绑定项目，无法核对派工项目')
  }
  if (bot.projectId !== request.projectId) {
    return refuse('project-not-allowed', '派工项目与 Bot 绑定的项目不一致')
  }
  const block = assistantDispatchBlockOf({
    botId: bot.id,
    manifest: args.manifest,
    ledger: args.ledger
  })
  const read = readAssistantDispatchContract(block)
  const refusal = assistantDispatchRefusal(read, {
    projectId: request.projectId,
    budget: request.budget,
    outward: request.outward
  })
  if (refusal) {
    return { ok: false, refusal }
  }
  return { ok: true, contract: read.stated as AssistantDispatchContract }
}

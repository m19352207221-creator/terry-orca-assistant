import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import type { RpcContext } from '../core'
import type { Bot } from '../../../../shared/bot-types'
import type { AssistantDispatchAuthority } from '../../../bots/assistant-dispatch-admission'
import { itemsViewerOf } from './bots-items-owner-person'

export function assistantDispatchAuthority(
  context: RpcContext,
  bot: Bot | undefined,
  legacyLedgerAbsent: boolean
): AssistantDispatchAuthority {
  return {
    bot,
    project: bot?.projectId
      ? context.runtime.listProjects().find(({ id }) => id === bot.projectId)
      : undefined,
    ownerView:
      !isAgentRpcCaller(context.caller) &&
      context.callerScope?.kind !== 'bot-share' &&
      itemsViewerOf(context) === '',
    // Project records have no public ACL, and normal Home comment mail has no tool-free mode.
    projectVisibility: 'unknown',
    toolFreeDelivery: false,
    legacyLedgerAbsent
  }
}

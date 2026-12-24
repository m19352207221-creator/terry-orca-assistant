import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import type { RpcContext } from '../core'
import type { Bot } from '../../../../shared/bot-types'
import type { AssistantDispatchAuthority } from '../../../bots/assistant-dispatch-admission'
import { itemsViewerOf } from './bots-items-owner-person'

// Projects do not publish a verified public ACL. Home comments also cannot disable tools.
const limits = { projectVisibility: 'unknown', toolFreeDelivery: false } as const
export const assistantDispatchHostBlocker = 'project-visibility-unverified'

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
      !(context.callerScope?.kind === 'mobile' && context.callerScope.delegated) &&
      itemsViewerOf(context) === '',
    ...limits,
    legacyLedgerAbsent
  }
}

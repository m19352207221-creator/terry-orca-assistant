import { SHARE_SCOPED } from '../../../../shared/bots/bot-share-rpc-methods'
import { botShareScopeOf } from '../../../bots/team-share/bot-share-chats'
import {
  assistantDispatchLegacyLedgerAbsent,
  readAssistantDispatchManifest,
  type AssistantDispatchManifest
} from '../../../bots/assistant-dispatch-manifest'
import { admitAssistantDispatch } from '../../../bots/assistant-dispatch-admission'
import type { Bot } from '../../../../shared/bot-types'
import {
  assistantDispatchAuthority,
  assistantDispatchHostBlocker
} from './bots-assistant-dispatch-authority'
import { botShareScopedView } from '../../../bots/team-share/bot-share-scoped-view'
import { defineMethod, type RpcContext } from '../core'
import { itemsSeenForViewer, itemsViewerOf } from './bots-items-owner-person'
import { listedBotsFacts, listedNeedsYouFacts, needsLegacyBotCounts } from './bots-list-facts'
import { normalizeBotFolderMirror } from '../../../../shared/bots/bot-folder-mirror'
import { normalizeBotSidebarView } from '../../../../shared/bots/bot-sidebar-view'
import { orcaSignInServer } from '../../../bots/orca-sign-in-server'

export const BOT_LIST_METHOD = defineMethod({
  name: 'bots.list',
  permission: 'workspace',
  share: SHARE_SCOPED,
  params: null,
  // webhooks: whether this host's Orca Cloud takes them, so a bot can be offered webhook.call;
  // threadReplies: whether it binds an event's run to its thread, for --results-to thread.
  // githubEvents2: whether it sends GitHub's newer events and label=, for trigger-options.
  // githubWorkflows: whether it sends github.workflow_finished, for trigger-options.
  // githubCiFinished: whether it sends github.ci_finished, for trigger-options and watch-pr.
  // waits: each bot's active waits; needsYou: its visible Needs you items for this caller.
  // connectorNeedsSignIn: Orca Cloud refused this host's sign-in, so nothing reaches its bots.
  // connectorStatus: signed out, needs sign-in (the app is signed in but the connector refuses it),
  // can't reach Orca Cloud, refused (connectorMessage says why), or ok; absent without Orca Cloud.
  // signInServer: this host's name when it is a headless server, whose signed-out copy names it;
  // null with a window (an older host omits it, so the CLI can't tell which).
  handler: async (_params, context) => {
    const { runtime } = context
    const listing = runtime.bots.listing()
    const share = botShareScopedView(context)
    const scope = botShareScopeOf(context)
    const legacy = needsLegacyBotCounts(context)
    if (share && scope) {
      // None of this host's own state; the teammate's own Needs you count.
      return {
        bots: share['bots.list'](listing.bots),
        botsEnabled: listing.botsEnabled,
        ...(await listedNeedsYouFacts(runtime, { legacy, teammate: scope }))
      }
    }
    const ui = runtime.getUIState()
    const viewer = itemsViewerOf(context)
    // The owner's own view only: a teammate's shared copy never carries a dispatch contract.
    const manifest =
      viewer === '' && listing.bots.length ? await readAssistantDispatchManifest() : null
    const legacyLedgerAbsent = manifest ? await assistantDispatchLegacyLedgerAbsent() : false
    const webhooks = runtime.getWebhooks()
    const signInServer = orcaSignInServer(runtime)
    return {
      ...listing,
      ...(viewer === '' && !scope
        ? { assistantDispatchBlocker: assistantDispatchHostBlocker }
        : {}),
      // An empty map, not an absent one, says this host keeps item marks: clients tell it from an older host.
      bots: await Promise.all(
        listing.bots.map(async (bot) => ({
          ...bot,
          itemsSeen: itemsSeenForViewer(viewer, bot),
          itemActivityMarks: bot.itemActivityMarks ?? {},
          ...(await listedDispatchContract(context, bot, manifest, legacyLedgerAbsent))
        }))
      ),
      // The host's Bot options, so a phone lists its bots as this sidebar does.
      botSidebarView: normalizeBotSidebarView(ui.botSidebarView),
      botSidebarFolders: normalizeBotFolderMirror(ui.botSidebarFolders),
      ...(listing.bots.length > 0 ? await listedBotsFacts(runtime, legacy) : {}),
      ...(webhooks ? { webhooks: webhooks.advertised() } : {}),
      ...(runtime.getConnectorCloud()?.botListFacts() ?? {
        threadReplies: false,
        githubEvents2: false,
        githubWorkflows: false,
        githubCiFinished: false
      }),
      signInServer
    }
  }
})

async function listedDispatchContract(
  context: RpcContext,
  bot: Bot,
  manifest: AssistantDispatchManifest | null,
  legacyLedgerAbsent: boolean
) {
  if (!manifest?.bots.some((entry) => entry.botId === bot.id) || !bot.projectId) {
    return {}
  }
  const args = {
    authority: assistantDispatchAuthority(context, bot, legacyLedgerAbsent),
    manifest,
    request: { projectId: bot.projectId, budget: 0, outward: false },
    now: Date.now()
  }
  if (!admitAssistantDispatch({ ...args, spent: 0 }).ok) {
    return {}
  }
  const spent = await context.runtime.botItems
    .store(false)
    .assistantDispatchSpent(bot.id)
    .catch(() => Number.NaN)
  const admission = admitAssistantDispatch({ ...args, spent })
  return admission.ok ? { assistantDispatch: admission.contract } : {}
}

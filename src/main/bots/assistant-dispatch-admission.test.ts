import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOT_ITEM_OWNER_COMMENT_METHOD } from '../runtime/rpc/methods/bots-items-owner-comment'
import type { RpcContext } from '../runtime/rpc/core'
import { BotItemsStore } from './bot-items-store'
import * as manifestFile from './assistant-dispatch-manifest'
import {
  admitAssistantDispatch,
  type AssistantDispatchAuthority
} from './assistant-dispatch-admission'
import {
  assistantDispatchLegacyLedgerAbsent,
  type AssistantDispatchManifest
} from './assistant-dispatch-manifest'

const now = 1735000000000

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(now)
})
afterEach(() => vi.restoreAllMocks())
const manifest: AssistantDispatchManifest = {
  version: 2,
  updatedAt: now,
  bots: [
    {
      botId: 'acceptance',
      projectId: 'project-id',
      projectUpdatedAt: now - 100,
      privacyScope: 'public',
      acceptsProjectDispatch: true,
      readOnly: true,
      productionOutbound: false,
      budgetLimit: 1,
      budgetUsed: 0,
      allowedProjectIds: ['project-id']
    }
  ]
}
const bot = {
  id: 'acceptance',
  projectId: 'project-id',
  paused: false,
  permissionMode: 'ask',
  members: []
} as const
const authority: AssistantDispatchAuthority = {
  bot: { ...bot, members: [] },
  project: { id: 'project-id', updatedAt: now - 100 },
  ownerView: true,
  projectVisibility: 'public',
  toolFreeDelivery: true,
  legacyLedgerAbsent: true
}
const input = {
  authority,
  manifest,
  now,
  spent: 0,
  request: { projectId: 'project-id', budget: 1, outward: false }
}

describe('host assistant dispatch admission', () => {
  it('refuses through the owner RPC before the comment or mail is stored when project ACL is unknown', async () => {
    const store = BotItemsStore.open(':memory:')
    vi.spyOn(manifestFile, 'readAssistantDispatchManifest').mockResolvedValue(manifest)
    vi.spyOn(manifestFile, 'assistantDispatchLegacyLedgerAbsent').mockResolvedValue(true)
    try {
      const { uid } = store.add(
        {
          ownerBotId: bot.id,
          chatId: 'home',
          source: { kind: 'home', title: null },
          title: 'Review public commit descriptions',
          status: 'planned',
          links: []
        },
        { kind: 'bot', botId: bot.id, chatId: 'home' }
      )
      const mail = vi.fn()
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture supplies every host dependency reached by this refused owner RPC.
      const context = {
        caller: { kind: 'desktop' },
        runtime: {
          bots: {
            assertEnabled() {},
            enabled: () => true,
            list: () => [
              {
                ...bot,
                agent: 'codex',
                chatSessionId: 'home',
                launch: { model: 'test-model' }
              }
            ]
          },
          listProjects: () => [authority.project],
          botItems: { store: () => store, changed() {}, sendOwedMail: mail }
        }
      } as unknown as RpcContext
      const params = BOT_ITEM_OWNER_COMMENT_METHOD.params.parse({
        item: uid,
        text: 'Compare two public commit descriptions.',
        plain: true,
        requestId: 'public-review-1',
        assistantGuard: {
          version: store.get(uid)!.version,
          botId: bot.id,
          model: 'test-model',
          dispatch: {
            contractVersion: 2,
            requestId: 'public-review-1',
            projectId: bot.projectId,
            agent: 'codex',
            budget: 0,
            readOnly: true,
            outward: false,
            scope: 'public-project-readonly'
          }
        }
      })
      await expect(BOT_ITEM_OWNER_COMMENT_METHOD.handler(params, context)).rejects.toThrow(
        'The host cannot verify that this project is public.'
      )
      expect(store.ownerCommentByRequest(uid, 'public-review-1')).toBeNull()
      expect(mail).not.toHaveBeenCalled()
    } finally {
      store.dispose()
    }
  })
  it('requires public host authority, a current project binding and an owner-only ACL', () => {
    expect(admitAssistantDispatch(input).ok).toBe(true)
    for (const patch of [
      { projectVisibility: 'unknown' },
      { projectVisibility: 'private' },
      { ownerView: false }
    ] as const) {
      expect(
        admitAssistantDispatch({ ...input, authority: { ...authority, ...patch } })
      ).toMatchObject({ refusal: { code: 'private-scope' } })
    }
    expect(
      admitAssistantDispatch({
        ...input,
        authority: {
          ...authority,
          bot: { ...bot, members: [{ id: 'other', name: 'Other' }] }
        }
      })
    ).toMatchObject({ refusal: { code: 'private-scope' } })
    expect(
      admitAssistantDispatch({
        ...input,
        authority: {
          ...authority,
          project: { id: 'project-id', updatedAt: now }
        }
      })
    ).toMatchObject({ refusal: { code: 'project-not-allowed' } })
    expect(admitAssistantDispatch({ ...input, now: now + 604_800_000 })).toMatchObject({
      refusal: { code: 'dispatch-refused' }
    })
  })

  it('refuses Ask mismatches, unrestricted delivery, outbound requests and inadequate budget', () => {
    expect(
      admitAssistantDispatch({
        ...input,
        authority: {
          ...authority,
          bot: { ...bot, members: [], permissionMode: 'full-access' }
        }
      })
    ).toMatchObject({ refusal: { code: 'not-read-only' } })
    expect(
      admitAssistantDispatch({ ...input, authority: { ...authority, toolFreeDelivery: false } })
    ).toMatchObject({ refusal: { code: 'not-read-only' } })
    expect(
      admitAssistantDispatch({ ...input, request: { ...input.request, outward: true } })
    ).toMatchObject({ refusal: { code: 'outbound-disabled' } })
    expect(admitAssistantDispatch({ ...input, spent: 1 })).toMatchObject({
      refusal: { code: 'budget-exceeded' }
    })
  })

  it('blocks corrupt and incomplete legacy ledgers without resetting spend', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orca-assistant-admission-'))
    try {
      expect(await assistantDispatchLegacyLedgerAbsent(dir)).toBe(true)
      for (const contents of ['{', '{"version":1,"spent":{}}']) {
        writeFileSync(join(dir, 'assistant-dispatch-ledger.json'), contents)
        const legacyLedgerAbsent = await assistantDispatchLegacyLedgerAbsent(dir)
        expect(
          admitAssistantDispatch({ ...input, authority: { ...authority, legacyLedgerAbsent } })
        ).toMatchObject({ refusal: { code: 'dispatch-refused' } })
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

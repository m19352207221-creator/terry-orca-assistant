import { describe, expect, it } from 'vitest'
import { admitAssistantDispatch } from './assistant-dispatch-admission'
import {
  assistantDispatchBlockOf,
  type AssistantDispatchManifest
} from './assistant-dispatch-manifest'

const manifest: AssistantDispatchManifest = {
  version: 1,
  updatedAt: 1735000000000,
  bots: [
    {
      botId: 'acceptance',
      privacyScope: 'public',
      acceptsProjectDispatch: true,
      readOnly: true,
      productionOutbound: false,
      budgetLimit: 0,
      budgetUsed: 0,
      allowedProjectIds: ['367']
    }
  ]
}

const request = {
  contractVersion: 1,
  requestId: 'request-0001',
  projectId: '367',
  budget: 0,
  readOnly: true as const,
  outward: false,
  scope: 'public-project-readonly' as const
}

describe('host assistant dispatch admission', () => {
  it('admits only the manifest Bot and rejects private, missing, project and budget facts', () => {
    const accepted = admitAssistantDispatch({
      bot: { id: 'acceptance', projectId: '367', paused: false },
      manifest,
      ledger: { version: 1, spent: {} },
      request,
      hasAttachments: false,
      hasSkills: false
    })
    expect(accepted.ok).toBe(true)

    const missing = admitAssistantDispatch({
      bot: { id: 'other', projectId: '367', paused: false },
      manifest,
      ledger: { version: 1, spent: {} },
      request,
      hasAttachments: false,
      hasSkills: false
    })
    expect(missing).toMatchObject({ ok: false, refusal: { code: 'no-contract' } })

    const project = admitAssistantDispatch({
      bot: { id: 'acceptance', projectId: '368', paused: false },
      manifest,
      ledger: { version: 1, spent: {} },
      request,
      hasAttachments: false,
      hasSkills: false
    })
    expect(project).toMatchObject({ ok: false, refusal: { code: 'project-not-allowed' } })

    const spent = admitAssistantDispatch({
      bot: { id: 'acceptance', projectId: '367', paused: false },
      manifest,
      ledger: { version: 1, spent: { acceptance: 1 } },
      request,
      hasAttachments: false,
      hasSkills: false
    })
    expect(spent).toMatchObject({ ok: false, refusal: { code: 'budget-exceeded' } })
  })

  it('never admits read-only attachments, skills or paused work', () => {
    const block = assistantDispatchBlockOf({
      botId: 'acceptance',
      manifest,
      ledger: { version: 1, spent: {} }
    })
    expect(block.assistantDispatch.source).toBe('owner-manifest')
    for (const patch of [
      { hasAttachments: true, hasSkills: false },
      { hasAttachments: false, hasSkills: true },
      {
        hasAttachments: false,
        hasSkills: false,
        bot: { id: 'acceptance', projectId: '367', paused: true }
      }
    ]) {
      const result = admitAssistantDispatch({
        bot: patch.bot ?? { id: 'acceptance', projectId: '367', paused: false },
        manifest,
        ledger: { version: 1, spent: {} },
        request,
        hasAttachments: patch.hasAttachments,
        hasSkills: patch.hasSkills
      })
      expect(result.ok).toBe(false)
    }
  })
})

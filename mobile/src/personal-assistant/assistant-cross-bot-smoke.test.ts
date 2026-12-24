import { describe, expect, it } from 'vitest'
import { crossBotSmokeDispatchRequest, runCrossBotSmoke } from './assistant-cross-bot-smoke'

describe('cross-Bot smoke entry', () => {
  it('builds the fixed zero-budget scope and refuses synthetic adapters', async () => {
    const request = crossBotSmokeDispatchRequest({
      requestId: 'smoke-request-0001',
      botId: 'acceptance',
      evidenceUid: 'item-367',
      projectId: 'host-project-id',
      model: 'configured-model',
      publicCommitDescriptions: ['First public commit', 'Second public commit']
    })
    expect(request).toMatchObject({
      permission: 'read-only',
      budget: 0,
      sideEffect: false,
      scope: 'public-project-readonly'
    })
    await expect(
      runCrossBotSmoke(
        {
          kind: 'synthetic-test',
          dispatch: async () => ({ kind: 'accepted', eventId: 'e1' }),
          observe: async () => ({ kind: 'succeeded', result: 'three risks' }),
          halt: async () => ({ kind: 'done' })
        },
        {
          requestId: 'smoke-request-0001',
          botId: 'acceptance',
          evidenceUid: 'item-367',
          projectId: 'host-project-id',
          model: 'configured-model',
          publicCommitDescriptions: ['First public commit', 'Second public commit']
        }
      )
    ).rejects.toThrow('real orca-owner-rpc')
  })
})

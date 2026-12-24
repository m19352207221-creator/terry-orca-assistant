import type { DispatchAdapter, DispatchAck, Observation } from './multi-bot-scheduler-types'

export const CROSS_BOT_SMOKE_SCOPE = 'public-project-readonly' as const
export const CROSS_BOT_SMOKE_GOAL =
  'Read only the public Fork commit ba1c94cbfda8db3dff72661211c143a91a465c9c and this round test summary; return exactly three risks.'

export type CrossBotSmokeRequest = {
  requestId: string
  botId: string
  evidenceUid: string
  projectId: string
}

/** Builds the fixed, zero-budget request used by the coordinator's one real smoke run. */
export function crossBotSmokeDispatchRequest(input: CrossBotSmokeRequest) {
  return {
    graphId: 'assistant-smoke-367',
    revision: 1,
    subtaskId: 'smoke-1',
    requestId: input.requestId,
    botId: input.botId,
    botName: '验收-Bot',
    agent: 'codex',
    model: 'MiniMax-Code',
    goal: CROSS_BOT_SMOKE_GOAL,
    evidenceUid: input.evidenceUid,
    projectId: input.projectId,
    scope: CROSS_BOT_SMOKE_SCOPE,
    permission: 'read-only' as const,
    budget: 0,
    sideEffect: false
  }
}

/**
 * Executes a smoke only through the supplied adapter. The caller must supply the real
 * `orca-owner-rpc` adapter. This function never creates a synthetic adapter or sends by itself.
 */
export async function runCrossBotSmoke(
  adapter: DispatchAdapter,
  input: CrossBotSmokeRequest
): Promise<{ ack: DispatchAck; observation: Observation }> {
  if (adapter.kind !== 'orca-owner-rpc') {
    throw new Error('Cross-Bot smoke requires the real orca-owner-rpc adapter')
  }
  const request = crossBotSmokeDispatchRequest(input)
  const ack = await adapter.dispatch(request)
  if (ack.kind !== 'accepted') {
    return { ack, observation: { kind: 'unknown', reason: 'request was not accepted' } }
  }
  const observation = await adapter.observe({
    graphId: request.graphId,
    revision: request.revision,
    subtaskId: request.subtaskId,
    requestId: request.requestId,
    evidenceUid: request.evidenceUid
  })
  return { ack, observation }
}

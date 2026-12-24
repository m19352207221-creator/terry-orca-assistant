import type { DispatchAdapter, DispatchAck, Observation } from './multi-bot-scheduler-types'

export const CROSS_BOT_SMOKE_SCOPE = 'public-project-readonly' as const
export type CrossBotSmokeRequest = {
  requestId: string
  botId: string
  evidenceUid: string
  projectId: string
  model: string
  publicCommitDescriptions: readonly [string, string]
}

/** Builds the fixed, zero-budget request used by the coordinator's one real smoke run. */
export function crossBotSmokeDispatchRequest(input: CrossBotSmokeRequest) {
  const evidence = input.publicCommitDescriptions.map((description) => description.trim())
  if (evidence.some((description) => !description || description.length > 500)) {
    throw new Error('Provide two public commit descriptions of at most 500 characters each')
  }
  return {
    graphId: 'assistant-smoke',
    revision: 1,
    subtaskId: 'smoke-1',
    requestId: input.requestId,
    botId: input.botId,
    botName: '验收-Bot',
    agent: 'codex',
    model: input.model,
    expectedBotName: '验收-Bot',
    goal: [
      'Compare only the two supplied public commit descriptions and return three differences or risks.',
      'Do not use tools, access files or chats, send externally, delegate, or incur any additional spend.',
      JSON.stringify(evidence)
    ].join('\n'),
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

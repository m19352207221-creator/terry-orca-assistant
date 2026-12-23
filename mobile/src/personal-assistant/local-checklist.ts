import { sha256 } from '@noble/hashes/sha256'
import {
  ChecklistConfirm,
  ChecklistFile,
  type ChecklistArtifact
} from '../../../src/shared/rpc-contract/speech/assistant-call'
import { availableWork } from '../../../src/shared/bots/assistant-work'
import { bindDeferredRpcOperation, defineRpcOperation } from '../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../transport/rpc/rpc-operation-result-reader'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { Proposal, Receipt } from './call-plan'

const local = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'speech.assistant-checklist',
    method: 'speech.assistant.checklist',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('assistant-checklist', ChecklistFile)
  })
)

export function checkContent(file: ChecklistArtifact, text: string) {
  const digest = Array.from(sha256(new TextEncoder().encode(text)), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('')
  if (digest !== file.sha256) {
    throw new Error('assistant_file_mismatch')
  }
}

export async function fetchChecklist(
  client: RpcClient,
  p: Proposal,
  confirmed: boolean,
  valid: () => boolean
): Promise<Receipt> {
  const item = p.target?.item
  if (
    !confirmed ||
    !item ||
    !valid() ||
    !availableWork(item) ||
    p.blocked ||
    p.decision.action !== 'checklist' ||
    Date.now() - p.created > 300000
  ) {
    throw new Error('assistant_plan_changed')
  }
  const params = ChecklistConfirm.parse({
    consent: 'local-acceptance-file',
    requestId: p.requestId,
    hostEventId: p.hostEventId,
    uid: item.uid,
    version: item.version
  })
  const result = local.interpret(
    await local.request(client, params, { timeoutMs: 15000, failWhenDisconnected: true })
  )
  if (
    !valid() ||
    result.requestId !== params.requestId ||
    result.hostEventId !== params.hostEventId ||
    result.uid !== params.uid ||
    result.version !== params.version ||
    !result.content.endsWith('请求  ' + p.requestId + '\n')
  ) {
    throw new Error('assistant_file_mismatch')
  }
  checkContent(result, result.content)
  return {
    requestId: p.requestId,
    itemUid: item.uid,
    revision: p.revision,
    createdAt: Date.now(),
    state: 'succeeded',
    model: '本机工具',
    artifact: result,
    result: result.content
  }
}

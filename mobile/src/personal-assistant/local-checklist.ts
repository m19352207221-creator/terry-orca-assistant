import { checklistWindow } from '../../../src/shared/bots/checklist-window'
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

export function localChecklistConfirmation(p: Proposal) {
  const window = checklistWindow(p.utterance, p.decision.goal)
  if (!p.target || window === 'unsupported') {
    return null
  }
  const range =
    window === null
      ? '全部验收条件'
      : '开头 ' + window + ' 秒内有明确时间依据的验收条件，略过其他条目'
  return (
    '读取「' +
    p.target.item.title +
    '」当前版本，整理' +
    range +
    '。生成临时文本文件并送回这里。不会改事项、唤起 Bot 或调用模型。'
  )
}

export function checklistFailure(error: unknown) {
  if (/unsupported_scope/.test(String(error))) {
    return '没有能明确落在本次时间范围内的验收条件，未生成文件。'
  }
  if (/missing_criteria/.test(String(error))) {
    return '事项未设验收条件或条目过多，未生成文件。'
  }
  if (/changed/.test(String(error))) {
    return '计划过期或事项已变化，请重新读取。'
  }
  return '未能核对文件，请检查电脑版本、权限和连接。可重试同一请求。'
}

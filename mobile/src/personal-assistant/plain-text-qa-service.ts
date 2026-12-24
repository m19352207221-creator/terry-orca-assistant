import {
  PlainTextQaCatalogRequest,
  PlainTextQaCatalogResult,
  PlainTextQaReceipt,
  PlainTextQaReceiptRequest,
  PlainTextQaSubmitRequest,
  type PlainTextQaCatalog,
  type PlainTextQaReceiptInput,
  type PlainTextQaReply,
  type PlainTextQaSubmitInput
} from '../../../src/shared/rpc-contract/speech/plain-text-qa'
import type { UnvalidatedRpcRequestPort } from '../transport/rpc/unvalidated-rpc-request-port'
import { bindDeferredRpcOperation, defineRpcOperation } from '../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../transport/rpc/rpc-operation-result-reader'

const plainTextCatalog = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'speech.assistant.plainTextQa.catalog',
    method: 'speech.assistant.plainTextQa',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('plain-text-qa-catalog', PlainTextQaCatalogResult)
  })
)

const plainTextReceipt = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'speech.assistant.plainTextQa.receipt',
    method: 'speech.assistant.plainTextQa',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('plain-text-qa-receipt', PlainTextQaReceipt)
  })
)

export async function readPlainTextCatalog(
  client: UnvalidatedRpcRequestPort
): Promise<PlainTextQaCatalog> {
  const request = PlainTextQaCatalogRequest.parse({ action: 'catalog' })
  return plainTextCatalog.interpret(
    await plainTextCatalog.request(client, request, {
      failWhenDisconnected: true,
      timeoutMs: 15_000
    })
  )
}

export async function submitPlainTextQuestion(
  client: UnvalidatedRpcRequestPort,
  input: PlainTextQaSubmitInput
): Promise<PlainTextQaReply> {
  const request = PlainTextQaSubmitRequest.parse(input)
  const receipt = plainTextReceipt.interpret(
    await plainTextReceipt.request(client, request, {
      failWhenDisconnected: true,
      timeoutMs: 60_000
    })
  )
  if (receipt.requestId !== request.requestId) {
    throw new Error('plain_text_qa_receipt_mismatch')
  }
  return receipt
}

export async function readPlainTextReceipt(
  client: UnvalidatedRpcRequestPort,
  input: PlainTextQaReceiptInput
): Promise<PlainTextQaReply> {
  const request = PlainTextQaReceiptRequest.parse(input)
  const receipt = plainTextReceipt.interpret(
    await plainTextReceipt.request(client, request, {
      failWhenDisconnected: true,
      timeoutMs: 30_000
    })
  )
  if (receipt.requestId !== request.requestId) {
    throw new Error('plain_text_qa_receipt_mismatch')
  }
  return receipt
}

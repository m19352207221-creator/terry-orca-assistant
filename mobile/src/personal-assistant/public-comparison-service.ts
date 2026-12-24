import {
  HomeComparisonRequest,
  HomeComparisonResult,
  PublicComparisonRequest,
  PublicComparisonResult,
  type HomeComparisonInput,
  type PublicComparisonInput
} from '../../../src/shared/rpc-contract/speech/public-comparison'
import type { UnvalidatedRpcRequestPort } from '../transport/rpc/unvalidated-rpc-request-port'
import { bindDeferredRpcOperation, defineRpcOperation } from '../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../transport/rpc/rpc-operation-result-reader'

const publicComparison = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'speech.assistant.publicComparison',
    method: 'speech.assistant.publicComparison',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('public-comparison', PublicComparisonResult)
  })
)

export async function publicComparisonForPhone(
  client: UnvalidatedRpcRequestPort,
  input: PublicComparisonInput
) {
  const request = PublicComparisonRequest.parse(input)
  const receipt = publicComparison.interpret(
    await publicComparison.request(client, request, {
      failWhenDisconnected: true,
      timeoutMs: 30_000
    })
  )
  if (receipt.requestId !== request.requestId) {
    throw new Error('public_comparison_receipt_mismatch')
  }
  return receipt
}

const homeComparison = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'speech.assistant.publicComparison',
    method: 'speech.assistant.publicComparison',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('home-comparison', HomeComparisonResult)
  })
)

export async function homeComparisonForPhone(
  client: UnvalidatedRpcRequestPort,
  input: HomeComparisonInput
) {
  const request = HomeComparisonRequest.parse(input)
  return homeComparison.interpret(
    await homeComparison.request(client, request, {
      failWhenDisconnected: true,
      timeoutMs: 120_000
    })
  )
}

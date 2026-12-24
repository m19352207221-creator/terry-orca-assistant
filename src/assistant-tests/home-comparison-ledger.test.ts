import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { HOME_COMPARISON_REQUEST_ID } from '../shared/rpc-contract/speech/public-comparison'
import { openHomeComparisonLedger, runHomeComparison } from './home-comparison-ledger'
import { matchingHomeReply } from './home-comparison-carrier'

it('keeps the only send consumed across a concurrent submit, unknown delivery and restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-home-comparison-test-'))
  const path = join(root, 'ledger.sqlite')
  const target = 'test-home'
  const requestId = HOME_COMPARISON_REQUEST_ID
  const answer = {
    requestId,
    state: 'answered',
    messageId: 'msg_test0001',
    replyId: 'msg_test0002',
    answer: '差别：新增准入合同。\n无法断定：实际运行行为。'
  } as const
  let sends = 0
  const carrier = {
    prepare: async () => async () => {
      sends++
      throw new Error('unknown delivery')
    },
    recover: async () => answer
  }
  let ledger = openHomeComparisonLedger(path)
  const concurrent = openHomeComparisonLedger(path)
  try {
    const results = await Promise.all([
      runHomeComparison(ledger, target, carrier, 'submit'),
      runHomeComparison(concurrent, target, carrier, 'submit')
    ])
    expect(results).toEqual([
      { requestId, state: 'uncertain' },
      { requestId, state: 'uncertain' }
    ])
    expect(sends).toBe(1)
    ledger.close()
    ledger = openHomeComparisonLedger(path)
    expect(await runHomeComparison(ledger, target, carrier, 'submit')).toEqual(answer)
    expect(await runHomeComparison(ledger, target, carrier, 'receipt')).toEqual(answer)
    expect(() => ledger.read('different-home')).toThrow('public_comparison_home_ledger_mismatch')
    expect(sends).toBe(1)
  } finally {
    concurrent.close()
    ledger.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('accepts only a linked answer from the Home in the verified Dispatch mailbox', () => {
  const home = '49e564a8-68b2-4672-a250-189846a13848'
  const terminal = 'dispatch:ctx_example'
  const messageId = 'msg_example001'
  const answer = '差别：契约/版本和宿主权限。\n无法断定：实际运行行为。'
  const reply = {
    id: 'msg_example002',
    from_handle: 'orca_session_id:49e564a8-68b2-4672-a250-189846a13848',
    to_handle: terminal,
    thread_id: messageId,
    subject: 'Re: example',
    type: 'status',
    body: answer,
    payload: '{"requestId":"msg_example001","botAnswer":{}}'
  }
  for (const unrelated of [
    { ...reply, from_handle: 'run:other' },
    { ...reply, to_handle: 'dispatch:ctx_other' },
    { ...reply, thread_id: 'msg_example007' },
    { ...reply, payload: '{"requestId":"msg_example007","botAnswer":{}}' }
  ]) {
    expect(matchingHomeReply([unrelated], messageId, home, terminal)).toBeUndefined()
  }
  expect(matchingHomeReply([reply], messageId, home, terminal)).toEqual({
    replyId: reply.id,
    answer
  })
})

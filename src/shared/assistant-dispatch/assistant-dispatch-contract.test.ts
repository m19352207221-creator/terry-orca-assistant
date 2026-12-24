import { describe, expect, it } from 'vitest'
import {
  assistantDispatchRefusal,
  completeAssistantDispatchContract,
  readAssistantDispatchContract
} from './assistant-dispatch-contract'

const complete = {
  assistantDispatch: {
    version: 2,
    privacyScope: 'public',
    acceptsProjectDispatch: true,
    budgetLimit: 0,
    budgetUsed: 0,
    allowedProjectIds: ['367'],
    readOnly: true,
    productionOutbound: false,
    source: 'owner-manifest',
    updatedAt: 1735000000000
  }
}

describe('assistantDispatch contract', () => {
  it('requires every versioned field and rejects unknown values', () => {
    const missing = readAssistantDispatchContract({ assistantDispatch: { version: 2 } })
    expect(completeAssistantDispatchContract(missing)).toBeNull()
    expect(missing.missing).toContain('privacyScope')

    const unknown = readAssistantDispatchContract({
      assistantDispatch: { ...complete.assistantDispatch, budgetLimit: 'unknown' }
    })
    expect(completeAssistantDispatchContract(unknown)).toBeNull()
    expect(unknown.unknown).toContain('budgetLimit')
  })

  it('enforces public scope, project allowlist and budget before a graph can run', () => {
    const read = readAssistantDispatchContract(complete)
    expect(completeAssistantDispatchContract(read)).not.toBeNull()
    expect(
      assistantDispatchRefusal(read, { projectId: '368', budget: 0, outward: false })?.code
    ).toBe('project-not-allowed')
    expect(
      assistantDispatchRefusal(read, { projectId: '367', budget: 1, outward: false })?.code
    ).toBe('budget-exceeded')
    expect(
      assistantDispatchRefusal(read, { projectId: '367', budget: 0, outward: true })?.code
    ).toBe('outbound-disabled')
  })
})

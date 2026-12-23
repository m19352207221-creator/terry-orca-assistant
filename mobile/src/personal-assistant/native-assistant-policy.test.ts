import type { BotItem } from '../../../src/shared/bots/bot-items'
import { describe, expect, it } from 'vitest'
import {
  executableItems,
  evidenceText,
  exportPortableMemory,
  importPortableMemory,
  modelUnavailableMessage,
  nativeAssistantDraft,
  permissionFromText,
  prepareAssistantTurn
} from './native-assistant-policy'

const item = (
  status: BotItem['status'],
  number: number,
  updatedAt = 1_700_000_000_000
): BotItem => ({
  status,
  number,
  uid: 'u' + number,
  title: '工作 ' + number,
  updatedAt,
  snoozedUntil: null,
  owner: { botId: 'b', name: null },
  description: null,
  doneMeans: null,
  chat: { kind: 'home', id: 'home', title: null },
  madeBy: null,
  wait: null,
  question: null,
  links: [],
  closeNote: null,
  version: 1,
  lastEventId: 'e1',
  othersLastEventId: 'e1',
  createdAt: updatedAt,
  lastActivityAt: updatedAt,
  closedAt: null
})

describe('native assistant policy', () => {
  it('wraps natural language as advice before any execution', () => {
    const draft = nativeAssistantDraft('我只有十分钟，接着上次的事，你建议做什么？')
    expect(draft).toContain('我只有十分钟')
    expect(draft).toContain('只给一条建议')
    expect(draft).toContain('不创建事项')
    expect(draft).toContain('requires_confirmation')
  })

  it('keeps paused, closed, and snoozed items out of execution', () => {
    const items = [
      item('waiting', 1),
      item('canceled', 2),
      item('done', 3),
      { ...item('planned', 4), snoozedUntil: 1_800_000_000_000 },
      item('planned', 5),
      item('needs_you', 6)
    ]
    expect(executableItems(items, 1_700_000_000_000).map((entry) => entry.number)).toEqual([5])
  })

  it('distinguishes advice, confirmation, pause and cancellation', () => {
    expect(permissionFromText('不要就这个执行')).toBe('clarify')
    expect(permissionFromText('先只给建议')).toBe('suggest')
    expect(permissionFromText('就这个，照刚才的来')).toBe('confirm')
    expect(permissionFromText('先停一下')).toBe('pause')
    expect(permissionFromText('算了，撤回')).toBe('cancel')
    expect(permissionFromText('不要前三秒')).toBe('clarify')
    expect(prepareAssistantTurn('我建议先看看', '').executionAllowed).toBe(false)
    expect(prepareAssistantTurn('就这个，照刚才的来', '').executionAllowed).toBe(true)
  })

  it('shows real evidence and excludes paused work', () => {
    const text = evidenceText([item('waiting', 1), item('planned', 2)])
    expect(text).toContain('#2 工作 2')
    expect(text).not.toContain('#1 工作 1')
  })

  it('exports and imports portable memory without task history', () => {
    const raw = exportPortableMemory({
      confirmed_preferences: { 'personal.one': '只提一件事', 'bad key': 'x' },
      temporary_instruction: '改口只影响当前',
      project_context: { project: '拍摄' },
      feedback: ['确认后再执行']
    })
    expect(importPortableMemory(raw)).toEqual({
      version: 2,
      source: { kind: 'orca-personal-memory', label: 'user-confirmed' },
      confirmed_preferences: { 'personal.one': '只提一件事' },
      temporary_instruction: '改口只影响当前',
      project_context: { project: '拍摄' },
      feedback: ['确认后再执行']
    })
    expect(raw).not.toContain('事项')
  })

  it('drops unsafe memory keys and rejects unsupported versions', () => {
    expect(
      importPortableMemory(
        '{"version":2,"source":{"kind":"orca-personal-memory"},"confirmed_preferences":{"bad key":"x","eval.one":"短"},"temporary_instruction":null,"project_context":{},"feedback":[]}'
      )
    ).toMatchObject({
      confirmed_preferences: { 'eval.one': '短' }
    })
    expect(() => importPortableMemory('{"version":1,"preferences":{}}')).toThrow()
    expect(() =>
      importPortableMemory(
        '{"version":2,"source":{"kind":"other"},"confirmed_preferences":{},"temporary_instruction":null,"project_context":{},"feedback":[]}'
      )
    ).toThrow()
    expect(() =>
      importPortableMemory(
        '{"version":2,"source":{"kind":"orca-personal-memory"},"confirmed_preferences":{"x":"a"},"temporary_instruction":null,"project_context":{"x":"b"},"feedback":[]}'
      )
    ).toThrow()
  })

  it('degrades model timeout without execution', () => {
    expect(modelUnavailableMessage(new Error('request timeout'))).toContain('只读建议')
    expect(modelUnavailableMessage(new Error('offline'))).toContain('没有创建事项')
  })
})

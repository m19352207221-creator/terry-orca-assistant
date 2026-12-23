import { describe, it, expect } from 'vitest'
import { checklistWindow, selectCriteria } from './checklist-window'

describe('acceptance checklist scope', () => {
  it('requires a matching explicit limit and keeps boundary rows without clipping a mixed check', () => {
    const end = checklistWindow('改成只看前两秒', '核对开头 2 秒')
    expect(end).toBe(2)
    const rows = [
      '第 2 秒样品清晰',
      '比较第1秒与第2.2秒',
      '第 2 秒之后转场',
      '旁白',
      '片尾停留 1 秒',
      '对照 4–2 秒',
      '开头 1.5 秒无跳切',
      '第2秒和 00:08 两处无色差',
      '全片时长2秒'
    ]
    expect(selectCriteria(rows, end).rows).toEqual(['第 2 秒样品清晰', '开头 1.5 秒无跳切'])
    expect(selectCriteria(rows, null).rows).toEqual(rows)
  })
  it('fails closed on contradictory limits, pure exclusions and unplaceable checks', () => {
    for (const [words, goal] of [
      ['前五秒', '前 4 秒'],
      ['不要只看前三秒', '只核对前3秒'],
      ['第六秒开始', '看第6秒'],
      ['只看前三秒', '检查样片']
    ] as const) {
      expect(checklistWindow(words, goal)).toBe('unsupported')
    }
    expect(() => selectCriteria(['第 7 秒画面稳定', '颜色准确'], 5)).toThrow('unsupported_scope')
    expect(checklistWindow('前十二秒', '0–12 秒')).toBe(12)
  })
})

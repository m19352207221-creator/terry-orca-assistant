// Verify only unambiguous opening windows in seconds. Planning remains with
// the model. A time-limited plan must not be relabelled as the entire item.
const quantity = String.raw`(?:\d+(?:\.\d+)?|[零〇一二两三四五六七八九十]+)`
const unit = String.raw`(?:秒(?:钟)?|s\b)`
const opening = new RegExp(
  String.raw`(?:前|开头|开场|起始|最初|开始的?|片头|首|0(?:\.0+)?(?:秒|s)?(?:到|至|[-~–—])第?)(${quantity})${unit}`,
  'gi'
)
const anchor = new RegExp(
  String.raw`(?:第|开头|开始的?|开场|起始|最初|片头|前|首|^|[~到至—–-])${quantity}${unit}`,
  'i'
)
const stamp = new RegExp(String.raw`(${quantity})${unit}`, 'gi')
const compact = (s: string) => s.normalize('NFKC').replace(/\s+/g, '')
function seconds(raw: string) {
  if (/^\d/.test(raw)) {
    return Number(raw)
  }
  const digits = '零一二三四五六七八九'
  const value = raw.replaceAll('两', '二').replaceAll('〇', '零')
  if (value.length === 1 && value !== '十') {
    return digits.indexOf(value)
  }
  const pair = /^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(value)
  if (!pair) {
    return Number.NaN
  }
  return 10 * (pair[1] ? digits.indexOf(pair[1]) : 1) + (pair[2] ? digits.indexOf(pair[2]) : 0)
}

type Window = number | 'unsupported' | null
function declaredWindow(text: string): Window {
  const line = compact(text)
  const matches = [...line.matchAll(opening)]
  if (!matches.length) {
    return /秒|[0-9](?:s\b|:\d)/i.test(line) ? 'unsupported' : null
  }
  const limits = matches.map((m) => seconds(m[1]!))
  const limit = limits[0]!
  if (
    !(limit > 0) ||
    !Number.isFinite(limit) ||
    limits.some((t) => t !== limit) ||
    /全片|整段|片尾|排除|除掉|除了|去掉|删掉|不要(?:只)?(?:看|检查)?(?:前|开头)|不看|跳过|忽略|不含|不包括|秒(?:后|以外|之外|以后|之后)/.test(
      line
    ) ||
    [...line.matchAll(stamp)].some((m) => !(seconds(m[1]!) <= limit))
  ) {
    return 'unsupported'
  }
  return limit
}

export function checklistWindow(words: string, goal: string): Window {
  const requested = declaredWindow(words)
  const planned = declaredWindow(goal)
  return requested !== null && requested !== planned ? 'unsupported' : planned
}

function contained(row: string, end: number) {
  const line = compact(row)
  // Exclude unknown or mixed timing, open-ended references and unsupported units.
  if (
    /片尾|结尾|全片|整段|整片|时长|持续|分钟|小时|毫秒|分\d|[0-9]:[0-9]|秒(?:后|以外|之外|以后|之后|起|开始)|\d+s(?:后|以后|起)|[零〇一二两三四五六七八九十]点|半秒|秒半/.test(
      line
    )
  ) {
    return false
  }
  const times = [...line.matchAll(stamp)]
  if (
    !anchor.test(line) ||
    !times.length ||
    times.some((m) => !(seconds(m[1]!) >= 0 && seconds(m[1]!) <= end))
  ) {
    return false
  }
  // A range with one trailing unit, e.g. 4–2 秒, cannot be checked by its end alone.
  const from = new RegExp(String.raw`(${quantity})(?:到|至|[-~–—])第?${quantity}${unit}`, 'gi')
  return ![...line.matchAll(from)].some((m) => !(seconds(m[1]!) <= end))
}

export function selectCriteria(lines: string[], window: Window) {
  if (window === 'unsupported') {
    throw new Error('assistant_unsupported_scope')
  }
  if (window === null) {
    return { rows: lines, scope: '以下为原事项全部验收条件。' }
  }
  const rows = lines.filter((line) => contained(line, window))
  if (!rows.length) {
    throw new Error('assistant_unsupported_scope')
  }
  return {
    rows,
    scope: `仅列开头 ${window} 秒内有明确时间依据的条件，已略过范围外或时间不明的 ${lines.length - rows.length} 项。`
  }
}

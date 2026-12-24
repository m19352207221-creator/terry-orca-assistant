import type { BotCapability } from './bot-capability'

export type AssignmentIntent = { botId?: string; excludedBotIds: readonly string[] }

const directive =
  /^(?:这次|本次)?\s*(?:请)?(?:(让|交给|指定|用|改用|换成|不要用|不用|别用|排除|避开)\s*(.+?)(?=\s*(?:负责|来[做拟列写查整理]|[，,。；;：:\n]|$))\s*(?:负责|来(?=[做拟列写查整理]))?\s*[，,。；;：:\n]*|(?:取消指定|改回自动|自动选择|不指定)\s*[，,。；;：:\n]*)/u

export function readAssignmentIntent(
  utterance: string,
  capabilities: readonly Pick<BotCapability, 'botId' | 'botName'>[],
  selected: AssignmentIntent
): { words: string; intent: AssignmentIntent; error?: string } {
  let words = utterance.trim().replace(/^(?:改口|修改)[，,：:]\s*/u, '')
  const suffix = /\s*[，,；;]\s*((?:交给|改用|不要用|排除)[^，,；;。]+)[。]?\s*$/u.exec(words)
  if (suffix) {
    words = [suffix[1], words.slice(0, suffix.index)].join('，')
  }
  let botId = selected.botId
  const excluded = new Set(selected.excludedBotIds)
  for (;;) {
    const match = directive.exec(words)
    if (!match) {
      return { words, intent: { botId, excludedBotIds: [...excluded] } }
    }
    const [, action, token] = match
    words = words.slice(match[0].length).trim()
    if (!action) {
      botId = undefined
      continue
    }
    const name = token
      ?.trim()
      .replace(/^(?:@|bot:|[“「])|[”」]$/gi, '')
      .toLowerCase()
    const bots = capabilities.filter((entry) => entry.botName.trim().toLowerCase() === name)
    if (!bots.length && action === '用' && !/bot$/i.test(name ?? '')) {
      return { words: utterance.trim(), intent: selected }
    }
    if (bots.length !== 1) {
      return {
        words,
        intent: selected,
        error:
          bots.length > 1
            ? '指定的 Bot 名称有歧义，请在列表中选择。'
            : '找不到指定的 Bot，请核对名称。'
      }
    }
    const id = bots[0]!.botId
    if (/^(不要用|不用|别用|排除|避开)$/.test(action)) {
      excluded.add(id)
      if (botId === id) {
        botId = undefined
      }
    } else {
      botId = id
      excluded.delete(id)
    }
  }
}

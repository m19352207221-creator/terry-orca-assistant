import { fetchChecklist } from './local-checklist'
import { useState, useEffect, useRef, type RefObject } from 'react'
import { useMobileHomeData } from '../home/use-mobile-home-data'
import type { HomeBotRow } from '../home/bots/home-bot-rows'
import { useOpenBotHome } from '../bots/use-open-bot-home'
import { useRpcClientContext } from '../transport/connection/client-context'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { readBotItems } from '../bots/items/bot-item-operations'
import { ask } from './assistant-controls'
import { availableWork } from './native-assistant-policy'
import type { AssistantCall } from './live-call'
import { type Proposal, type Target, type Receipt, messageFor, createDelegation } from './call-plan'
type Row = Extract<HomeBotRow, { kind: 'bot' }>
type Session = {
  client: RpcClient
  host: string
  scope: Target[]
  eligible: (t: Target) => boolean
  work: ReturnType<typeof createDelegation>
}
const active = (r: Receipt) =>
  !r.replacedBy && (r.state === 'queued' || r.state === 'running' || r.unknown)
export function useAssistantWork({
  generation,
  prior,
  latest,
  call,
  setStatus,
  setShowScope,
  invalidate
}: {
  generation: RefObject<number>
  prior: RefObject<Proposal | undefined>
  latest: RefObject<Proposal | undefined>
  call: RefObject<AssistantCall | null>
  setStatus: (s: string) => void
  setShowScope: (v: boolean) => void
  invalidate: () => void
}) {
  const { bots } = useMobileHomeData({ readAllBotAsks: false })
  const connections = useRpcClientContext()
  const open = useOpenBotHome({ standalone: true })
  const rows = bots.rows.filter(
    (r): r is Row =>
      r.kind === 'bot' &&
      r.executionHost === 'local' &&
      !r.offline &&
      !r.bot.paused &&
      !r.bot.shareViewer &&
      !!r.bot.chatSessionId
  )
  const current = useRef(rows)
  current.current = rows
  const [session, setSession] = useState<Session>()
  const [updating, setUpdating] = useState(false)
  const [receipts, setReceipts] = useState<Receipt[]>([])
  const [busy, setBusy] = useState(false)
  const writing = useRef(false)
  const running = receipts.some(active)
  const live = receipts.find(active)
  const store = (r: Receipt) =>
    setReceipts((list) => [
      r,
      ...list
        .filter((x) => x.requestId !== r.requestId)
        .map((x) =>
          x.requestId === r.replaces && (r.eventId || r.result)
            ? { ...x, replacedBy: r.requestId }
            : x
        )
    ])
  useEffect(() => {
    const r = receipts.find(active)
    if (!session || !r || busy) {
      return
    }
    let keep = true
    const timer = setTimeout(
      () => {
        void session.work.readReceipt(r).then((value) => {
          if (keep) {
            store(value)
          }
        })
      },
      r.unknown ? 9000 : 3000
    )
    return () => {
      keep = false
      clearTimeout(timer)
    }
  }, [receipts, session, busy])
  function load() {
    const first = rows[0]
    const client = connections.getAllClients().find((c) => c.hostId === first?.pairedHostId)?.client
    if (!first || !client) {
      setStatus('请先连接已配对、可用的电脑')
      return
    }
    const candidates = rows.filter((r) => r.pairedHostId === first.pairedHostId).slice(0, 5)
    ask(
      '读取近期工作',
      '只读取 ' +
        first.hostLabel +
        ' 上 ' +
        candidates.map((r) => r.bot.name).join('、') +
        ' 的主工作区事项摘要。排除协作、暂停和过期事项。本步不发给模型。',
      '允许读取',
      () => {
        if (call.current || writing.current || running) {
          return
        }
        invalidate()
        const token = generation.current
        prior.current = undefined
        setUpdating(true)
        setStatus('正在核对开放事项…')
        void Promise.all(
          candidates.map(async (row) => {
            const result = await readBotItems(client, row.bot.id, {
              closedOnly: false,
              chatIds: [row.bot.chatSessionId!]
            })
            if (result.kind !== 'read') {
              return []
            }
            return result.value.items
              .filter(
                (i) =>
                  i.owner.botId === row.bot.id &&
                  i.chat.id === row.bot.chatSessionId &&
                  availableWork(i)
              )
              .map((item) => ({
                item,
                bot: row.bot.name,
                model: row.bot.launch?.model ?? null,
                agent: row.bot.agent
              }))
          })
        )
          .then((lists) => {
            if (token !== generation.current) {
              return
            }
            const scope = lists
              .flat()
              .sort((a, b) => b.item.lastActivityAt - a.item.lastActivityAt)
              .slice(0, 5)
            const eligible = (t: Target) =>
              current.current.some(
                (r) =>
                  r.pairedHostId === first.pairedHostId &&
                  r.bot.id === t.item.owner.botId &&
                  (r.bot.launch?.model ?? null) === t.model &&
                  r.bot.agent === t.agent
              )
            const work = createDelegation(client, eligible)
            setSession({ client, scope, host: first.pairedHostId, work, eligible })
            setShowScope(true)
            setStatus(
              scope.length
                ? '请核对本次可用的标题，点一下可移除。'
                : '未找到近十四天可用的待办，或没有读取权限。'
            )
          })
          .catch(() => setStatus('读取失败，未调用模型'))
          .finally(() => setUpdating(false))
      }
    )
  }
  function checklist(p: Proposal) {
    if (!session || !p.target || running || writing.current || p !== latest.current) {
      return
    }
    const target = p.target
    const token = generation.current
    const current = () =>
      token === generation.current && p === latest.current && session.eligible(target)
    ask(
      '在配对电脑整理验收清单？',
      '只读取「' +
        target.item.title +
        '」当前版本的全部验收条件，去重、编号，生成临时文本文件并送回这里。不会改事项、唤起 Bot 或调用模型。',
      '确认生成',
      () => {
        if (writing.current || !current()) {
          return
        }
        writing.current = true
        setBusy(true)
        setStatus('本机工具正在读取验收条件并校验文件…')
        void fetchChecklist(session.client, p, true, current)
          .then((r) => {
            if (current()) {
              store(r)
              setStatus('已取回验收清单 · 文件校验通过 · 未调用额外模型')
            }
          })
          .catch((error: unknown) => {
            if (token === generation.current) {
              setStatus(
                /missing_criteria/.test(String(error))
                  ? '事项未设验收条件或条目过多，未生成文件。'
                  : /changed/.test(String(error))
                    ? '计划过期或事项已变化，请重新读取。'
                    : '未能核对文件，请检查电脑版本、权限和连接。可重试同一请求。'
              )
            }
          })
          .finally(() => {
            writing.current = false
            setBusy(false)
          })
      }
    )
  }
  function deliver(p: Proposal, replaces?: Receipt) {
    if (!session || !p.target || p !== latest.current || p.blocked || writing.current) {
      return
    }
    const token = generation.current
    ask(
      '确认发给 ' + p.target.bot + ' ？',
      '将写入事项并唤起该 Bot 一次。配置模型 ' +
        p.target.model +
        '。实际调用及费用未知，限已有订阅，不允许额外付费。\n\n' +
        messageFor(p, replaces?.requestId),
      '确认写入并委托',
      () => {
        if (writing.current || token !== generation.current || p !== latest.current) {
          return
        }
        writing.current = true
        setBusy(true)
        void session.work
          .submit(p, true, () => token === generation.current, replaces)
          .then(store)
          .catch(() => setStatus('无法确认投递，请查看原事项'))
          .finally(() => {
            writing.current = false
            setBusy(false)
          })
      }
    )
  }
  function change(r: Receipt, mode: 'waiting' | 'canceled') {
    if (!session) {
      return
    }
    const name = mode === 'waiting' ? '暂停' : '取消'
    ask(
      name + '整个事项？',
      '电脑会更新事项并通知 Bot。已执行的动作不可撤回，在途进程可能仍在运行。',
      '确认' + name,
      () => {
        if (writing.current) {
          return
        }
        writing.current = true
        setBusy(true)
        void session.work
          .control(r, mode, true)
          .then(store)
          .finally(() => {
            writing.current = false
            setBusy(false)
          })
      }
    )
  }
  function openItem(p: Proposal) {
    const row = rows.find(
      (r) => r.pairedHostId === session?.host && r.bot.id === p.target?.item.owner.botId
    )
    if (row && p.target) {
      call.current?.stop()
      open(row, row.bot, { item: p.target.item.number })
    } else {
      setStatus('请在原配对电脑核对事项')
    }
  }
  return {
    session,
    setSession,
    updating,
    receipts,
    busy,
    writing,
    running,
    live,
    load,
    deliver,
    checklist,
    change,
    openItem
  }
}

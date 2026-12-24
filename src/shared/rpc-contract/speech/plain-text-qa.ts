import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const PLAIN_TEXT_QA_MODE = 'plain-text-home-qa'
export const PLAIN_TEXT_QA_MAX_BOTS = 2
export const PLAIN_TEXT_QA_EVIDENCE_UID = 'plain-text:no-project'
export const PLAIN_TEXT_QA_EVIDENCE_TITLE = '仅本次授权纯文本（无项目、无附件、无记忆历史）'
export const PLAIN_TEXT_QA_RISK_DISCLOSURE =
  '公开普通文本常规 Home 问答：显式无项目、无附件、无记忆或历史、无项目数据或动作；使用各 Bot 现有常规 Home 会话与权限，可能消耗模型额度或产生费用，不提供沙箱、禁工具或额度上限证明。'

const personalOrPersonaPattern =
  /(个人助理|个人生活|生活事务|私人决策|个人价值观|独立决策分析|私下模拟|分身|面向朋友|聊天角色|不参与任何项目|不接收项目派工)/u

const plainTextProjectDependencyPattern =
  /(项目里|本项目|查项目|读项目|项目数据|项目权限|项目工作区|工作区|代码库|代码里|看代码|改代码|仓库|看仓库|文件里|读文件|改文件|附件|历史记录|聊天记录|记忆里|查事项|事项列表|pull\s*request|\bpr\b|\bcommit\b|\bgit\b|分支)/iu

const plainTextActionPattern =
  /(发送|外发|提交|推送|发布|上传|付款|付费|删除|改写|写入|执行命令|运行脚本|运行命令|转派|调工具|调用工具|新建付费|开通付费)/u

export function isPersonalOrPersonaBot(bot: {
  botName: string
  specialty: string | null
}): boolean {
  const text = `${bot.botName}\n${bot.specialty ?? ''}`
  return personalOrPersonaPattern.test(text)
}

export function plainTextSafetyRefusal(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed) {
    return '请输入本次要委托的纯文本问题。'
  }
  if (plainTextProjectDependencyPattern.test(trimmed)) {
    return '该请求涉及项目、文件、附件或历史记忆，普通文本问答不处理，也不会自动降级项目权限。'
  }
  if (plainTextActionPattern.test(trimmed)) {
    return '普通文本问答仅支持按本次文本回答，不支持工具执行、转派、写入、外发或新增付费服务。'
  }
  return null
}

export const PlainTextQaMessageId = lazyZodSchema(() => z.string().regex(/^msg_[0-9a-z]{6,64}$/))

export const PlainTextQaBotEntry = lazyZodSchema(() =>
  z.strictObject({
    botId: z.string().min(1).max(128),
    botName: z.string().min(1).max(128),
    agent: z.string().min(1).max(64),
    paused: z.boolean(),
    self: z.boolean(),
    ownerOnly: z.boolean(),
    hasHome: z.boolean(),
    model: z
      .string()
      .regex(/^[a-z\d./:_-]{1,128}$/i)
      .nullable(),
    specialty: z.string().max(400).nullable()
  })
)

export const PlainTextQaCatalogResult = lazyZodSchema(() =>
  z.strictObject({
    mode: z.literal(PLAIN_TEXT_QA_MODE),
    botsEnabled: z.boolean(),
    riskDisclosure: z.string().min(1).max(400),
    bots: z.array(PlainTextQaBotEntry).max(128)
  })
)

export const PlainTextQaCatalogRequest = lazyZodSchema(() =>
  z.strictObject({
    action: z.literal('catalog')
  })
)

export const PlainTextQaSubmitRequest = lazyZodSchema(() =>
  z.strictObject({
    action: z.literal('submit'),
    mode: z.literal(PLAIN_TEXT_QA_MODE),
    projectScope: z.literal('none'),
    attachments: z.tuple([]),
    includeMemory: z.literal(false),
    includeHistory: z.literal(false),
    allowActions: z.literal(false),
    graphId: z.string().regex(/^[a-zA-Z0-9_-]{8,96}$/),
    subtaskId: z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/),
    requestId: z.string().regex(/^[a-zA-Z0-9_-]{8,128}$/),
    botId: z.string().min(1).max(128),
    botName: z.string().min(1).max(128),
    question: z.string().trim().min(1).max(500)
  })
)

export const PlainTextQaReceiptRequest = lazyZodSchema(() =>
  z.strictObject({
    action: z.literal('receipt'),
    graphId: z.string().regex(/^[a-zA-Z0-9_-]{8,96}$/),
    subtaskId: z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/),
    requestId: z.string().regex(/^[a-zA-Z0-9_-]{8,128}$/)
  })
)

export const PlainTextQaRpcRequest = lazyZodSchema(() =>
  z.discriminatedUnion('action', [
    PlainTextQaCatalogRequest,
    PlainTextQaSubmitRequest,
    PlainTextQaReceiptRequest
  ])
)

export const PlainTextQaReceipt = lazyZodSchema(() =>
  z.discriminatedUnion('state', [
    z.strictObject({
      requestId: z.string().regex(/^[a-zA-Z0-9_-]{8,128}$/),
      state: z.enum(['unsubmitted', 'uncertain'])
    }),
    z.strictObject({
      requestId: z.string().regex(/^[a-zA-Z0-9_-]{8,128}$/),
      state: z.literal('sent'),
      messageId: PlainTextQaMessageId
    }),
    z.strictObject({
      requestId: z.string().regex(/^[a-zA-Z0-9_-]{8,128}$/),
      state: z.literal('answered'),
      messageId: PlainTextQaMessageId,
      replyId: PlainTextQaMessageId,
      answer: z.string().trim().min(1).max(8000)
    })
  ])
)

export type PlainTextQaBot = z.output<typeof PlainTextQaBotEntry>
export type PlainTextQaCatalog = z.output<typeof PlainTextQaCatalogResult>
export type PlainTextQaSubmitInput = z.output<typeof PlainTextQaSubmitRequest>
export type PlainTextQaReceiptInput = z.output<typeof PlainTextQaReceiptRequest>
export type PlainTextQaRpcInput = z.output<typeof PlainTextQaRpcRequest>
export type PlainTextQaReply = z.output<typeof PlainTextQaReceipt>

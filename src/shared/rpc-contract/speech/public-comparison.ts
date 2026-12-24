import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const PUBLIC_COMPARISON_SCOPE = 'public-commit-comparison-v1'
export const PUBLIC_COMPARISON_REPO_ID = 1508867964
export const PUBLIC_COMPARISON_REPO = 'm19352207221-creator/terry-orca-assistant'
export const HOME_COMPARISON_REQUEST_ID = 'assistant-home-20261224-01'
export const PUBLIC_COMPARISON_SHAS = [
  '55567597886957791ddf020642053fc1e440a682',
  'b255920ce05aa7bb4bcdd3632899ca459d47ae86'
] as const

export const PublicComparisonRequest = lazyZodSchema(() =>
  z
    .strictObject({
      requestId: z.uuid(),
      action: z.enum(['preview', 'confirm', 'status', 'pause', 'cancel']),
      confirmation: z.uuid().optional()
    })
    .refine(({ action, confirmation }) => (action === 'confirm') === !!confirmation)
)

const commitTitle = lazyZodSchema(() =>
  z.strictObject({ sha: z.string().regex(/^[0-9a-f]{40}$/), title: z.string().min(1).max(180) })
)

export const HomeComparisonRequest = lazyZodSchema(() =>
  z.strictObject({
    requestId: z.literal(HOME_COMPARISON_REQUEST_ID),
    action: z.enum(['submit', 'receipt'])
  })
)

export const PublicComparisonRpcRequest = lazyZodSchema(() =>
  z.union([PublicComparisonRequest, HomeComparisonRequest])
)

export const HomeComparisonMessageId = lazyZodSchema(() => z.string().regex(/^msg_[0-9a-z]{6,64}$/))

export const HomeComparisonAnswer = lazyZodSchema(() =>
  z
    .string()
    .max(800)
    .regex(
      /^差别：(?:[\p{Script=Han}、，。；：“”（）A-Za-z\d -]|(?<=\p{Script=Han})\/(?=\p{Script=Han}))+\n无法断定：(?:[\p{Script=Han}、，。；：“”（）A-Za-z\d -]|(?<=\p{Script=Han})\/(?=\p{Script=Han}))+$/u
    )
)

export const HomeComparisonResult = lazyZodSchema(() =>
  z.discriminatedUnion('state', [
    z.strictObject({
      requestId: z.literal(HOME_COMPARISON_REQUEST_ID),
      state: z.enum(['unsubmitted', 'uncertain'])
    }),
    z.strictObject({
      requestId: z.literal(HOME_COMPARISON_REQUEST_ID),
      state: z.literal('sent'),
      messageId: HomeComparisonMessageId
    }),
    z.strictObject({
      requestId: z.literal(HOME_COMPARISON_REQUEST_ID),
      state: z.literal('answered'),
      messageId: HomeComparisonMessageId,
      replyId: HomeComparisonMessageId,
      answer: HomeComparisonAnswer
    })
  ])
)

export type HomeComparisonInput = z.output<typeof HomeComparisonRequest>
export type HomeComparisonReply = z.output<typeof HomeComparisonResult>
export const PublicComparisonAnswer = lazyZodSchema(() =>
  z.strictObject({
    findings: z.tuple([
      z.string().trim().min(1).max(400),
      z.string().trim().min(1).max(400),
      z.string().trim().min(1).max(400)
    ])
  })
)
const resultBase = () => ({
  requestId: z.uuid(),
  scope: z.literal(PUBLIC_COMPARISON_SCOPE),
  budget: z.literal(0)
})
export const PublicComparisonResult = lazyZodSchema(() =>
  z.discriminatedUnion('state', [
    z.strictObject({
      ...resultBase(),
      state: z.literal('preview'),
      confirmation: z.uuid(),
      expiresAt: z.number().int(),
      repositoryId: z.literal(PUBLIC_COMPARISON_REPO_ID),
      commits: z.tuple([commitTitle, commitTitle])
    }),
    z.strictObject({
      ...resultBase(),
      state: z.enum(['running', 'unknown', 'failed', 'paused', 'canceled'])
    }),
    z.strictObject({
      ...resultBase(),
      state: z.literal('answered'),
      eventId: z.string().min(1).max(128),
      answer: PublicComparisonAnswer
    })
  ])
)
export type PublicComparisonInput = z.output<typeof PublicComparisonRequest>
export type PublicComparisonReply = z.output<typeof PublicComparisonResult>
export type PublicComparisonEvidence = Extract<
  PublicComparisonReply,
  { state: 'preview' }
>['commits']
export type PublicComparisonResponse = Extract<PublicComparisonReply, { state: 'answered' }>

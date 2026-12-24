import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const PUBLIC_COMPARISON_SCOPE = 'public-commit-comparison-v1'
export const PUBLIC_COMPARISON_REPO_ID = 1508867964
export const PUBLIC_COMPARISON_REPO = 'm19352207221-creator/terry-orca-assistant'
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

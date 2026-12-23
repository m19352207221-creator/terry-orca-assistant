import * as z from 'zod'

export function withinSubscription(value: unknown): boolean {
  const window = z.object({ usedPercent: z.number().min(0).lt(99) })
  return z
    .object({
      ordinaryUsageAllowed: z.literal(true),
      rateLimits: z.object({
        planType: z.enum([
          'plus',
          'pro',
          'team',
          'business',
          'enterprise',
          'edu',
          'prolite',
          'pro_lite'
        ]),
        primary: window,
        secondary: window,
        spendControlReached: z.literal(false).nullish(),
        rateLimitReachedType: z.null().optional()
      })
    })
    .safeParse(value).success
}

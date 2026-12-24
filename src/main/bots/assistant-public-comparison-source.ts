import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import * as z from 'zod'
import {
  PUBLIC_COMPARISON_REPO,
  PUBLIC_COMPARISON_REPO_ID,
  PUBLIC_COMPARISON_SHAS,
  type PublicComparisonEvidence
} from '../../shared/rpc-contract/speech/public-comparison'
import { ghExecFileAsync } from '../git/command-runner/hosted-cli/gh-exec-file'
import { resolveHiddenProbeCwdAsync } from '../lib/hidden-probe-cwd'

const endpoint = `repos/${PUBLIC_COMPARISON_REPO}`
const repository = lazyZodSchema(() =>
  z.object({
    id: z.literal(PUBLIC_COMPARISON_REPO_ID),
    full_name: z.literal(PUBLIC_COMPARISON_REPO),
    visibility: z.literal('public'),
    private: z.literal(false)
  })
)
const commit = lazyZodSchema(() =>
  z.object({ sha: z.string(), title: z.string().trim().min(1).max(180) })
)
type PublicSourceReader = (endpoint: string, projection: string) => Promise<unknown>

async function githubMetadata(path: string, projection: string): Promise<unknown> {
  try {
    const { stdout } = await ghExecFileAsync(['api', path, '--jq', projection], {
      host: 'github.com',
      cwd: await resolveHiddenProbeCwdAsync(),
      signal: AbortSignal.timeout(12_000),
      maxBuffer: 16_384
    })
    return JSON.parse(stdout)
  } catch {
    throw new Error('public_comparison_source_unavailable')
  }
}

async function readTitle(sha: string, read: PublicSourceReader) {
  const row = commit.parse(
    await read(`${endpoint}/git/commits/${sha}`, '{sha,title:(.message|split("\\n")[0])}')
  )
  if (row.sha !== sha || /[\p{Cc}\p{Cf}]/u.test(row.title)) {
    throw new Error('public_comparison_unverified_commit')
  }
  return row
}

export async function readPublicComparisonEvidence(
  read: PublicSourceReader = githubMetadata
): Promise<PublicComparisonEvidence> {
  repository.parse(await read(endpoint, '{id,full_name,visibility,private}'))
  const [first, second] = PUBLIC_COMPARISON_SHAS
  const evidence = await Promise.all([readTitle(first, read), readTitle(second, read)])
  repository.parse(await read(endpoint, '{id,full_name,visibility,private}'))
  return evidence
}

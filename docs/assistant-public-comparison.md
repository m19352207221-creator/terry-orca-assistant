# Isolated public commit comparison

This acceptance route is separate from Home task dispatch. It grants no project access and accepts
no user-provided prompt, URL, repository, SHA, model or evidence. The host uses its existing GitHub
CLI integration against github.com, with read-only API calls, and verifies the repository's numeric
ID, exact name and public visibility. It requests only the first lines of the two pinned Git commit
messages and requires the complete SHAs to match. The comparison contract permits sending only those
two records and a fixed comparison instruction.

## Owner grant

On an isolated host profile, an owner may create `assistant-public-comparison.json` in that profile's
data directory. This file is absent by default. Replace the placeholders with the real acceptance Bot
ID, the approved paired phone ID, and timestamps from that host's records. Keep the file off the repository.

```json
{
  "version": 2,
  "scope": "public-commit-comparison-v1",
  "repositoryId": 1508867964,
  "botId": "<host Bot ID>",
  "deviceId": "<approved paired phone ID>",
  "botUpdatedAt": 0,
  "agent": "dsh",
  "provider": "deepseek",
  "model": "<Bot's exact configured model>",
  "updatedAt": 0,
  "expiresAt": 0,
  "budget": 0
}
```

Times are Unix milliseconds and a grant lasts at most 24 hours. Admission checks that the live Bot
record has the granted ID and revision, an explicitly configured model and Ask mode, a native local
DSH Home, and no shares or extra members. The Home supplies structured identity and account metadata.
Its conversation, instructions and history are outside the comparison scope. The bound DSH account
directory must be inside the isolated profile and match the launch account. Version 1 Codex grants
are refused. Removing the grant revokes subsequent RPC access.

Confirmation additionally requires a DSH executor that enforces an empty tool set, a fresh session,
no delegation, and zero additional charges. The DSH registration currently provides no such
executor, so the host refuses before reserving a turn. Ask mode by itself provides no sandbox
guarantee. DeepSeek Harness documents a guard that denies tool execution, while its stock headless
profile mounts tool, persistence and session-upload plugins. Rejecting the outbound request unless a
provider-backed route enforces zero charges remains necessary. DeepSeek's balance API reports
available balances, and its pricing terms allow charges against the topped-up balance. A local
zero-budget entry provides no provider-side billing limit.

References for the [DSH headless profile](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/bundle/headless),
[tool guards](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cookbook/adding-a-tool.md),
[DeepSeek balance API](https://api-docs.deepseek.com/api/get-user-balance/) and
[pricing](https://api-docs.deepseek.com/quick_start/pricing/).

## Mobile execution and receipts

After a restricted executor is available, the phone flow uses a direct pairing to the isolated host.
It previews the two titles, requires explicit confirmation and checks the receipt using the same
request ID. An answered receipt includes the provider event ID and three findings. The SQLite slot
limits local admission to one request, including after restart. If the process stops with a reserved
slot, status reports unknown and the slot stays consumed. Pausing or canceling isolates late answers.
Keep the SQLite database when revoking or moving the profile to preserve that proof.

## Local verification without a terminal

Run the following from the checkout with the workspace dependencies available. On Windows, set
`ORCA_PUBLIC_COMPARISON_WINDOWS_SECURITY` to the absolute path of a trusted, architecture-matching
`windows-security.node` from an Orca runtime build. The preflight stages the addon in a temporary
bundle and refuses to pair if it cannot restrict its fresh profile directory.

```sh
node config/scripts/runtime-verification/assistant-public-comparison-preflight.mjs
node config/scripts/runtime-verification/assistant-public-comparison-preflight.mjs --inspect-local-target
```

The first command builds only the Node transport harness and child-process worker. It opens a fresh
SQLite profile and a loopback-only Fork RPC server without a PTY provider, pairs a temporary owner
phone using Orca's pairing registry, calls the actual mobile comparison service over the shared
encrypted Node transport, and checks the missing-grant refusal. It then runs the same public GitHub
reader that the comparison uses. The second command reads the active client's `bots.list` through
its normal local RPC and prints only filtered eligibility metadata. Neither operation adds a grant
or confirms a turn.

See the [sanitized acceptance report](assistant-public-comparison-acceptance.md) for the observed
blockers and verified results.

## One-time Home acceptance

The regular desktop and phone route keeps its restricted admission checks. The local preflight
launcher can also run the owner-authorized, fixed Home request `assistant-home-20261224-01`.
It accepts only this request ID and the local paired phone minted for the run. The real Home and
sending Dispatch are supplied locally as `ORCA_ASSISTANT_HOME_ACCEPTANCE_TARGET` and
`ORCA_ASSISTANT_HOME_ACCEPTANCE_DISPATCH`. The Fork verifies the registered DSH Bot and its Home,
checks the known carrier request, and writes a durable claim before invoking the installed Orca
orchestration command with the named Home and question type. Only the pinned public commit identifiers,
titles and comparison question enter the request body.

`--home-submit-once` explicitly consumes the authorization. `--home-receipt` only reads the original
request and its answer. The local SQLite ledger is outside the repository, under
`orca-fork-acceptance` in the app-data directory. A consumed claim survives restarts and uncertain
delivery. Retain that ledger. The read-only path correlates the host's original message ID and the
answer on the verified sender's Dispatch. The launcher prints the answer digest and mail IDs,
while the mobile service receives the full answer.

This path uses the Bot's regular DSH conversation and current permissions. It can consume provider
quota or incur charges. The prompt asks the Bot to limit its work to the public titles. It provides
no sandbox guarantee.

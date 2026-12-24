# DSH public comparison acceptance

## Observed on Windows

- The active Orca host returned one matching acceptance Bot via authenticated local `bots.list`.
  The agent was DSH. It was active and owner-only, with a Home. The host returned neither an explicit
  Bot launch model nor a Bot permission mode. The DeepSeek V4.1 Flash identification came from the
  coordinator's check. This probe did not independently resolve the effective model or account.
- The Fork preflight ran without launching Electron or the PTY. It used the real SQLite profile
  store, a loopback-only RPC server and its mobile pairing registry. The mobile comparison service
  reached that server through Orca's shared encrypted Node transport. Preview and status under the
  same request ID both returned `public_comparison_grant_unavailable`. The fresh profile had no
  owner grant for the current acceptance Bot.
- The Fork's GitHub reader independently confirmed public repository ID `1508867964`, both complete
  pinned commit SHAs, and these two titles:
  - `feat(assistant): enforce versioned cross-bot dispatch contract`
  - `fix(assistant): require host authority and commit dispatch receipts atomically`
- The initial direct Node import depended on a build-time environment value. The minimal bundle
  supplies Orca's existing build settings and packages its child-process worker. On Windows the
  run used Orca's real ACL addon, staged from the installed distribution into a temporary bundle.
  The launcher waits for the child to exit before deleting that bundle.

## Acceptance limits

The first live dispatch blocker is the missing owner grant in the isolated profile. The live Bot's
missing explicit launch fields also fail admission. Even with a valid grant and matching Bot
metadata, the installed DSH `0.3.0-rc.4` headless profile has tools, persistence and session upload
by default. There is no verified restricted DSH executor with a provider-backed zero-charge route
registered in the Fork. The run stopped before claim or provider submission, with zero Bot receipts,
answers, or model calls. The repeated request ID exercises the owner grant gate. Durable duplicate
claim handling and late-reply rejection are covered by the SQLite regression tests.

The focused public-comparison suite passed five tests. Node and mobile type checks passed.
The live probe and report contain no Bot credentials, private content, production permissions,
paired-device identifiers, or model answers. The existing desktop and Bot configuration remained
in use and unchanged.

## Owner-authorized regular Home trial

The later one-time request `assistant-home-20261224-01` used the existing DSH Home after the owner
authorized its normal account, permissions and possible charges. The Fork verified the registered
target and both public commit titles, accepted the request on its authenticated loopback mobile
RPC, and durably registered it before the installed Orca bridge sent one question to the specified
Home. The installed host reported a completed send.

The first readback treated the recipient as a direct session. The host had stored it against the
Home's coordinated Run and sent the reply to the worker's Dispatch. The read-only recovery verified
the Dispatch owner, the original message ID, the Home sender and the linked answer, then returned
the answer through the Fork's mobile service. The local ledger retains the original message and reply
IDs. This report omits those private IDs and the message body. The real send was issued once.
The answer digest from a subsequent read-only mobile receipt matched the original reply. The
target mailbox contained one message with the fixed request subject.
Concurrency, unknown delivery and repeated submit after restart were tested with an offline carrier.

This was a locally paired mobile service run. iPhone hardware, provider billing and execution
isolation were outside this trial.

## Automatic project routing

The new unnamed acceptance goal asked for mobile progress-page copy and independent reconnect
deduplication cases. The production mobile catalog reader ran over an in-process mobile client,
real loopback pairing and Fork RPC. The Fork refused at project admission because the host has no
authoritative public-project visibility. The installed host's read-only catalog exposed zero
active, owner-only project Bots with the necessary fields and zero advertised dispatch contracts.
The trial used no named candidate, granted no permissions, created no Bot mail and reused none of
the previous regular-Home authorization.

Reproduce the read-only probe from the checkout with the Windows ACL addon configuration described
in [the launch instructions](assistant-public-comparison.md#local-verification-without-a-terminal).

```sh
node config/scripts/runtime-verification/assistant-public-comparison-preflight.mjs --project-routing-preflight
```

Offline tests cover same-project ties, duty-based routing and task splitting, one-item aggregation,
explicit selection and cancellation, cross-project refusal, budget boundaries, partial delivery,
the request checkpoint and late-result isolation. The offline carrier verifies scheduling behavior.
Two real project Bot answers and their combined delivery remain pending authoritative project ACLs,
eligible Bot contracts and host-enforced tool-free delivery. iPhone hardware was outside this run.

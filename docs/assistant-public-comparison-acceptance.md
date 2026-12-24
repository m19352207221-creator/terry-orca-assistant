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

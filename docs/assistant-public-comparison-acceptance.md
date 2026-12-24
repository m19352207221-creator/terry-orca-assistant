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

## Plain-text dual-Bot Home acceptance

An explicit project-free plain-text Q&A path (`普通文本问答`, RPC `speech.assistant.plainTextQa`)
now connects Fork's paired mobile RPC to live specialist discovery (`bots.roster` / `orca bot list`
joined with owner-only `bots.list` Home bindings) and durable at-most-once regular Home delivery
without relaxing any project gate.

- **Project boundary preserved**: In the same loopback paired-mobile session, project routing still
  stopped at `宿主无法核验项目公开权限，已阻止派工。` (`planning: refused`, `0` project sends) and
  never downgraded a refused project request to plain-text mode.
- **Dynamic discovery and exclusions**: The Fork paired RPC read 9 live local Bots from the
  installed host and automatically excluded 4 personal/persona/life/private-decision roles
  (`个人助理`, `Terry Pro`, `Terry 分身`, `Terry 朋友版分身`). No recipient was hardcoded or
  pre-selected for the trial.
- **Automatic splitting and isolated dispatch (`ptqa-20261224-01`)**:
  The unnamed goal (`请为一款通用任务应用的手机进度页写按钮和四种状态的短文案，另列断网重连避免重复交付的可观察验收用例，汇总给我`)
  split into 2 independent parallel plain-text questions (`projectScope: none`, zero attachments,
  zero memory/history, zero project data or actions, explicit regular-Home risk disclosure):
  - `s1` -> `UI-Bot` (`antigravity`, configured model `gemini-4-hydrogen`), matched by `界面与交互文案`,
    received only the mobile progress-page copy question.
  - `s2` -> `验收-Bot` (`dsh`, launch model unstated by host — reported honestly without fabrication),
    matched by `验收与独立审查`, received only the reconnect deduplication acceptance-case question.
- **Live delivery outcome (truthful 1/2 answered, 1/2 in-flight)**:
  - Durable SQLite ledger (`orca-fork-acceptance/ptqa-20261224-01.sqlite`, kept outside the repo)
    recorded exactly 2 claims and 2 sends total (1 per Bot, 0 retries, 0 duplicates, 0 reuse of
    `assistant-home-20261224-01`). All private message IDs, Home UUIDs, and Dispatch IDs remain
    local only.
  - `s2` (`验收-Bot`) answered via its verified Home thread (`answerSha256`:
    `74a1a6880aa0a2612bfb16af3c1b96e301e7f8a65a3e782281ceccb1fd02c877`) with 8 observable
    reconnect-deduplication acceptance cases, recovered cleanly over Fork's paired mobile RPC.
  - `s1` (`UI-Bot`) remained queued (`handled: false`) in its Home mailbox even after the
    coordinator opened its Home and sent a wakeup notice (an older unrelated question in `UI-Bot`'s
    Home mailbox was also `handled: false` with `lastSaid: null`). Per ledger rules, the Fork did
    not resend, re-dispatch, or count any unrelated wakeup reply.
- **Read-only recovery without resending**:
  Once `UI-Bot`'s Home consumes the original queued question and replies to its thread, recover both
  answers onto the same mobile card snapshot without issuing any new send:

```sh
node config/scripts/runtime-verification/assistant-public-comparison-preflight.mjs --plain-text-receipt
```

- **Continuation readback and truthful 1/2 + 1/2 in-flight UI closure**:
  - A read-only continuation check (`orca orchestration request-show`, `orca orchestration inbox` on
    the target Home Run and original sender mailbox, `orca bot chats`, and read-only inspection of
    `orca-fork-acceptance/ptqa-20261224-01.sqlite`) confirmed the ledger still holds exactly `2`
    claims and `2` sends total (`0` resends, `0` new cross-Bot deliveries, `0` project dispatches).
  - `s1` (`UI-Bot`) remained unconsumed (`read: 0`, `handled: false`, `delivered_at: null`) along
    with the coordinator's wakeup notice (`read: 0`, `delivered_at: null`), and `UI-Bot`'s Home
    still showed `lastSaid: null` with no reply in the original sender mailbox. No new send or
    preflight script loading installed `windows-security.node` was executed during this readback.
  - Updated `TaskGraphCard` and mobile localization strings so active partially-answered graphs
    render `在途` on in-flight subtask badges (`已派工（在途）` / `执行中（在途）`) and display
    the `成果汇总` summary card immediately with `1/2 实答 + 1/2 在途` and explicit non-fabrication
    in-flight status (`在途（未收到原回复，不重发、不编造）`), rather than hiding `成果汇总` while
    one subtask stays in flight. `plain-text-home-acceptance.ts` mirrors this with `deliverySummary`
    and `inFlightDeliveries`.
- **Offline and verification coverage**:
  - Focused offline suites cover unnamed dual-Bot splitting, single-goal routing, temporary pinning,
    exclusion, restoring automatic routing, personal/persona/paused/self/shared/unrelated refusals,
    project vs. plain-text boundaries, at-most-once SQLite ledger concurrency/restart recovery,
    strict reply correlation (rejecting unrelated wakeup replies), partial failure, truthful
    `1/2 实答 + 1/2 在途` UI rendering on `TaskGraphCard`, and checkpoint late-reply recovery onto
    the same card.
  - Earlier baseline menu performance check (`mobile/src/session/native-chat/composer/menus/use-mobile-native-chat-mention-bots.performance.test.ts`
    and `MobileNativeChatComposerMenu.performance.test.tsx`): no threshold was widened and this
    change did not touch `mobile/src/bots/` or `mobile/src/session/`. In the initial run,
    `MobileNativeChatComposerMenu.performance.test.tsx` passed in 17 ms and case 1 of
    `use-mobile-native-chat-mention-bots.performance.test.ts` passed in 345–372 ms, while case 2
    hit the 5 s Vitest timeout on Windows due to pre-existing `flushMicrotasks()` timer scheduling
    overhead (~93 ms/RPC under Windows 15.6 ms timer granularity across two `n=50` scales). A later
    re-check shows the same signature: the composer menu suite passed in 18 ms and case 1 in 355 ms,
    with case 2 still hitting the pre-existing 5 s Vitest timeout; no regression from this change.
  - A read-only receipt run after the original submission re-verified both original Home messages
    against the live host (`orchestration.requestShow` receipts and original message IDs match the
    ledger). The `验收-Bot` answer digest was unchanged (`74a1a688…`) and `UI-Bot` remained
    in-flight with zero new sends, resends, or re-dispatch.
  - The changed-files gate (`check:changed --base=b73ed2f8`) passes 57 of 58 checks. The ledger test
    now feeds a fixed timestamp to the planner (a `test-no-wall-clock` finding the flaky-test-pattern
    ratchet caught was fixed), and all typechecks, oxlint, oxfmt, ratchets and localization checks
    pass. The only failing check is the unit-test entry point, which stops in
    `ensure-native-runtime.mjs` because the node-pty native rebuild needs the missing Visual Studio
    C++ toolchain; the focused assistant, ledger, and scheduler suites run and pass directly.
  - Full native unit preflight (`ensure-native-runtime.mjs` / `node-pty` rebuild) remains blocked
    on this Windows host because the Visual Studio C++ build toolchain is not installed. iPhone
    hardware, execution isolation, and real provider billing remain outside this acceptance run.

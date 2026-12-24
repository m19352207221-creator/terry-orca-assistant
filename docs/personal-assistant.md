# Native personal assistant calls

The Sparkles button in the connected mobile Feed opens /personal-assistant.
Both ends need this fork. The host uses the existing authenticated mobile RPC
connection. No new listener, relay, account, telemetry backend or payment API is required.
A plain text request and a spoken turn share the same planner and confirmation screen.

## Build and try

1. Use the repository's pinned Node and pnpm versions. From the root run
   `pnpm install --frozen-lockfile` and `pnpm run build:packages`. Use the regular
   development build in an isolated desktop profile. `pnpm dev` launches the desktop.
   This feature does not migrate an installed app.
2. On Windows x64 the planner requires the existing npm Codex Windows x64 binary,
   a ChatGPT login with a supported subscription and the exact model
   `gpt-6.3-astra`. It declines if the CLI or subscription checks are unavailable.
   Enable local dictation on this development desktop with a ready local model
   supporting the language in use. No model is downloaded automatically.
3. On macOS install Xcode and the signing identity for the test phone. In
   `mobile` use the repository workspace dependencies and run
   `pnpm exec expo run:ios --device`. The Swift audio module requires a new native
   build. A JavaScript refresh alone cannot supply voice playback.
4. Connect the test phone using Orca's normal paired device flow. In the connected
   Feed tap Sparkles, then 连接近期工作. Inspect the listed sources before permitting
   the read. Use a non-sensitive planned item in an owned active Bot's Home room,
   updated within fourteen days. Tap any title to exclude it.
5. Tap 开始通话 and review the disclosure. Say “先提一个建议，别执行” and pause.
   Check the transcript, rationale, dated source, model and request/event IDs.
   Tap 打断，继续说 during readback and say “改成今天十分钟能做的第一步”.
   Verify both versions, mute, then hang up and check the microphone indicator.
   On an unavailable reader the phone shows 文字回执已完成，语音回播未接入.
6. In an authorized test workspace, review the exact owner comment before confirming.
   Check its event in the original item. A correlated result appears inline. Open
   the item to inspect files. Try one confirmed revision while the item is still
   queued or working. Pause and cancel affect the entire item and send status mail.
   They cannot revoke side effects or guarantee process termination. Use a disposable
   test item for each. A refused or unsent request requires fresh confirmation.
7. Use 个人偏好 to explicitly save a style or remove it. Export the file and
   import it on another device. Verify the source, conflict refusal and that
   no transcript, temporary goal or work item appears in the export.

## Local acceptance checklist

A checklist proposal now offers 本机生成验收清单. Confirm once to use the
paired computer's local tool. This option never sends mail, changes the item,
wakes a Bot or invokes a second model. The separate Bot option still writes
an owner comment. The local tool is available to a directly paired owner phone,
with both endpoints built from this revision. It refuses shared or delegated
callers, missing criteria, stale plans and paused or changed items.

The host uses the approved item's complete acceptance criteria (doneMeans).
It splits lines and semicolon-delimited criteria, removes duplicates and numbers
the checks. For a bounded opening in seconds, the paired tool checks the requested
and proposed time limits and excludes conditions with later or unclear timing.
The confirmation shows the scope, and the file reports how many unique conditions
were omitted. Unsupported time ranges or no matching criteria produce no file.
The tool does not inspect video or decide whether any check passed.
The local item ID and version travel only over the paired link, outside the model
input. The host reads back the UTF-8 file, returns its bytes as text and a SHA-256
digest, then removes the temporary directory. Repeat confirmations share the same
generation for the current device and plan, up to five minutes. The mobile service
checks the request, host event, item, version and digest before accepting the result.
Use 保存清单文件 to save a copy from the native share sheet.

## Automatic routing and learning

Open the connected mobile Feed and tap Sparkles. Type a goal and choose 预览自动分工, or use
开始通话 to preview a spoken goal. The preview uses a fresh host directory and already accessible
project items. It ranks eligible Bots by owner-declared duties, approved item titles and valid
feedback scoped to the same item and task category. Stable Bot identity breaks ordinary ties
within a project. When project scope is unclear, the preview asks for a narrower scope.

Give one goal in ordinary language. Separate independent tasks with a phrase such as 再独立 or
同时. Use 然后 or 再 for an ordered handoff. The graph reuses an item when it covers a composite
goal and shows a combined result from the completed subtasks. To override automatic matching for
one request, use 指定本次 Bot or say 让某某 Bot 来拟文案. Use 排除某某 Bot to exclude it, or
取消指定 to return to automatic matching. An ambiguous, unavailable or unauthorized specified Bot
stops the preview. Temporary selections are separate from the revocable learning preferences.

The preview sends no mail. Confirm the graph once to authorize its read-only requests. The screen
shows route reasons, progress, verified child results and a combined delivery. A host queue receipt
keeps the child in progress until a matching answer arrives. Pausing, canceling or revising isolates
the old graph's results. A local device checkpoint records request IDs before submission. After
restart, the app observes old requests and cancels any tasks it had not attempted. It does not
retry an uncertain write. Checkpoints stay on the device and are excluded from preference exports.

## Host capability fields for multi-Bot graphs

The multi-Bot task graph reads the versioned `assistantDispatch` contract from the host's owner-view
`bots.list` records. It requires privacy scope, dispatch consent, budget limit and usage, project
allowlists, read-only and outbound flags, source and update time. Missing or unknown fields exclude
the Bot. The host repeats admission before each owner RPC comment. Live dispatch stays blocked until the host can verify a public
project ACL and enforce tool-free delivery. Ask mode provides no sandbox guarantee. The protocol, revocation rules and
acceptance fixture are in [mobile/docs/host-capability-protocol.md](../mobile/docs/host-capability-protocol.md)
and [docs/assistant-dispatch-manifest.md](assistant-dispatch-manifest.md).

See the [automatic scheduling acceptance record](assistant-public-comparison-acceptance.md#automatic-project-routing)
for the live scope refusal and the offline routing and recovery coverage.

## Project-free plain-text Home Q&A

Ordinary text delegation that does not depend on any project, repository, attachment, memory,
or history uses a separate explicit entry (`普通文本问答`, RPC method
`speech.assistant.plainTextQa`). It never weakens or bypasses project ACLs, dispatch contracts,
or budgets, and a refused project task graph is never automatically downgraded to plain-text
delegation.

The paired phone reads the live host's reachable specialist roster (`bots.roster` / `orca bot list`
joined with owner-only `bots.list` Home bindings). Paused, self, shared, unconfigured, personal,
persona/twin, life, and private-decision Bots are excluded automatically, and unrelated roles are
refused instead of guessed. Temporary pinning, exclusion, restoring automatic selection, and
per-task confirmation work on the same `TaskGraphCard`. Each recipient receives only its own
split question and explicit text-only constraints. Up to two eligible specialist Bots may receive
at most one question per graph, guarded by a durable SQLite ledger (`synchronous = FULL`) before
`orca orchestration send --type question` runs. Timeout or restart recovery reads the ledger and
host receipts without resending. Plain-text regular Home Q&A explicitly discloses that each Bot
runs under its regular Home session and permissions, may consume quota or incur charges, and
provides no sandbox or tool-free isolation proof.

See the [plain-text dual-Bot acceptance record](assistant-public-comparison-acceptance.md#plain-text-dual-bot-home-acceptance)
for the live paired-RPC verification and read-only receipt recovery command.

## Boundaries

- The phone requests scoped item summaries from up to five eligible local Home rooms
  on one computer after permission. Only up to five approved titles and dates,
  their per-request aliases, the current utterance, a short prior goal for revisions
  and a confirmed style from a fixed vocabulary are sent to the subscription model.
  No chat history, owner identifiers, audio, arbitrary memory fields or files are sent
  by the planner. Never approve private titles or dictate private material.
- Audio uses the existing mobile 16 kHz mono PCM bridge. Chunks are ordered and
  deduplicated per device. Each silence endpoint rotates the host dictation handle
  within one call. The host also checks the local recognizer and skips project
  dictionaries and AI cleanup. The phone discards audio during mute and readback.
  Tap to interrupt playback. This is half duplex. Backgrounding, audio interruption,
  disconnect timeout or hangup stop capture. The host retires abandoned streams.
  Pending audio is bounded to twelve seconds. A call lasts at most five minutes
  or four turns. Submitting to the model can consume quota even if the phone hangs up.
- Planning uses a private ephemeral Codex app-server thread with no tools or
  model fallback. It uses one turn at low reasoning effort per utterance and a
  45-second deadline. The user must authorize subscription use before sending.
  Unknown or exhausted subscription entitlement and usage-based plans are denied.
  Monetary cost per turn is unknown. The planner enforces one request at a time
  and eight attempts per process in ten minutes. The host accepts only a paired
  mobile workspace caller. Results are schema checked and tied to the host event,
  request and approved evidence. No generated command or tool call is run.
- A proposal alone never writes. The only execution adapter sends a bounded brief
  to the approved item's existing Codex Bot using bots.items.owner.comment.
  Only a summary or a checklist is allowed. The user approves each write. Bot
  identity, model configuration, item version, age and availability are rechecked.
  Version and pause checks run in the SQLite transaction after idempotent replay.
  A changed or hidden item must be reviewed again. A confirmed correction references
  its original request. A Bot can continue working after the phone disconnects.
  The Bot operates under its own existing host permissions and settings. The host
  cannot guarantee its actual model, spend, tool usage or completion from the comment.
  No extra paid use is authorized by the brief. Avoid delegating to a paid Bot.
- Only a real event ID is a queued receipt. Polling uses bots.items.owner.show.
  Item status is distinct from any worker or dispatch. Only a matching Bot comment
  starting with `[result REQUEST_ID]` and nonempty content counts as delivery.
  A `[failed REQUEST_ID]` reply, an unknown delivery or a missing result remains
  visible for review. Item files may predate a request. No dispatch or file URL
  is invented. Receipt history on the screen is per mount. Owner comments remain
  on the computer, and the original item is the durable record.
- The portable JSON is version 2. Only explicitly confirmed preferences and bounded,
  deduplicated routing_stats persist from this UI. temporary_instruction,
  project_context and feedback are empty on export. Conflicting imports, invalid
  sources and nonempty temporary context are rejected.

## Components and licensing

| Component                                                                                                                   | Integration and trade-off                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Orca](https://github.com/stablyai/orca) and @orca/expo-two-way-audio 0.0.1, MIT                                            | Used. Native iOS capture and existing paired RPC to desktop. No additional media server. A high-latency link can exhaust the PCM queue.                                                                                                                                  |
| [transcribe-cpp](https://github.com/handy-computer/transcribe.cpp) 0.6.0, MIT                                               | Used through Orca's local recognizer. Windows x64, local inference. Model weights have separate terms, including [SenseVoiceSmall](https://huggingface.co/FunAudioLLM/SenseVoiceSmall) and [Silero VAD](https://github.com/snakers4/silero-vad). No weights are bundled. |
| [AVSpeechSynthesizer](https://developer.apple.com/documentation/avfaudio/avspeechsynthesizer)                               | Used in Swift with an installed Mandarin voice. Apple SDK and system voice terms apply. No separate TTS service. Requires iOS device verification.                                                                                                                       |
| [react-native-webrtc](https://github.com/react-native-webrtc/react-native-webrtc), MIT                                      | Evaluated. Native iOS module with separate signaling and potentially TURN. React Native Windows is unsupported. Additional server and networking work for desktop reception.                                                                                             |
| [LiveKit server](https://github.com/livekit/livekit), Apache-2.0                                                            | Evaluated. SFU with iOS client support, Windows deployment possible. Self-hosting requires infrastructure. Hosted media can incur costs and leave the local devices.                                                                                                     |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) and [faster-whisper](https://github.com/SYSTRAN/faster-whisper), MIT | Evaluated. The former supports native Windows and iOS, the latter uses Python and CTranslate2 on desktop. Both require additional weights and runtime integration here.                                                                                                  |
| [Piper](https://github.com/OHF-Voice/piper1-gpl), GPL-3.0                                                                   | Evaluated. Local TTS would require a separate engine, voice assets and license review per voice.                                                                                                                                                                         |

## Offline verification and rollback

Run from the repository root after building workspace packages.

```sh
pnpm tc:node
pnpm --dir mobile typecheck
pnpm --dir mobile typecheck:tests
pnpm exec bun check -p src/assistant-tests/tsconfig.json
mobile/node_modules/.bin/vitest run mobile/src/personal-assistant src/main/speech/assistant-planner.test.ts src/assistant-tests src/main/runtime/speech --maxWorkers=2
```

The checklist test uses the actual paired RPC handlers for plan retention and file
generation, an isolated in-memory item store and a replay of the two synthetic
planning decisions. By default the recognizer is a fixture. To test offline
recognition, set ORCA_ASSISTANT_TEST_SYNTHETIC to a dedicated writable directory
with two synthetic mono 16 kHz PCM16 WAVs named assistant-synthetic-1.wav and
assistant-synthetic-2.wav. Use a first sentence ending in 不要执行 and a second
asking for a checklist of the 前三秒. Set ORCA_ASSISTANT_TEST_MODELS to the local
speech model root with SenseVoiceSmall Q8_0 and Silero VAD 6.2 installed. Run the
same test to save the received file and a diagnostic JSON beside the synthetic inputs.
Never supply private audio. No external model or real Bot runs in either mode.

The transport integration test connects Orca's Node shared-control client and
desktop E2EE v2 channel over a real WebSocket bound only to IPv4 loopback.
An ephemeral test principal authenticates. Generated PCM crosses that connection.
The test checks bad credentials, mute, hangup, reconnection, one submission and
a late reply. It uses a synthetic recognizer, planner and inbox. Separate tests
exercise an in-memory Orca item store with outbound mail disabled. They do not require
a phone, a subscription, real items or recorded audio. Validate the native audio
route and live Bot separately before distributing. To roll back, build both
clients from the parent commit or revert the feature commit on a new branch.
Previously sent item comments remain in the host item database. Keep the receipt table and legacy ledger when rolling back.

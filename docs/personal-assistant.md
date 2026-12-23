# Personal assistant mobile entry

This change adds a native Expo Router screen at /personal-assistant and a Sparkles entry on the
mobile Feed. It uses the currently connected Orca host and its existing Bot Home Chat. It does not
create a server, QR flow, public endpoint, model selector, or automatic task runner.

The screen reads item summaries through the existing owner list RPC. It passes at most five recent
non-snoozed open items as bounded evidence to Home Chat. Waiting, canceled, done, and snoozed items
are excluded from execution evidence. The prompt requests a strict JSON plan with goal, rationale,
references, candidate_bot, model, expected_calls, expected_cost, side_effects,
requires_confirmation, and a request_id.

assistant-response-bridge.ts subscribes through the authenticated nativeChat.subscribe protocol
using the Bot agent and Home Chat session. It keeps only a small stream window, matches the unique
request id, requires a strict JSON assistant row, preserves the row's model label and host event
id, and validates references against the allow-listed evidence. It emits waiting, plan,
parse-failed, failed, and timeout states. Text that is not strict JSON, a stale reference, an
unknown model, or a host error is visible and never converted into a plan.

assistant-service.ts binds the validated plan to Orca's existing owner RPCs commentOnBotItem,
setBotItemsStatus, and readBotItem. A successful comment keeps request id, item UID, revision,
model label, and host event id as a receipt. Observation maps host item status to queued, running,
paused, failed, succeeded, or canceled. Pause, cancel, retry, unknown delivery, paid cost, stale
evidence, and model mismatch remain explicit. A changed plan gets a new revision while previous
responses and receipts remain in the screen state.

The native screen shows model, evidence references, candidate Bot, call and cost markers, side
effects, confirmation, receipt event id and run status. It offers pause, cancel, retry and one
new plan request. It also has an explicit confirmed-preference editor plus validated portable JSON
import/export. The file separates confirmed_preferences, temporary_instruction, project_context,
and feedback, records its source, rejects unsupported sources and key conflicts, and never stores
goals or item history.

Run the normal mobile project with the repository's existing commands. Focused tests are

    mobile/node_modules/.bin/vitest.cmd run src/personal-assistant/native-assistant-policy.test.ts src/personal-assistant/assistant-service.test.ts src/personal-assistant/assistant-response-bridge.test.ts --reporter=dot

The TypeScript check is

    mobile/node_modules/.bin/tsc.cmd --noEmit --pretty false -p mobile/tsconfig.json

No personal item titles, chat history, credentials, source media, logs, or local state belong in
this repository. The user still sends the prepared draft through the normal Home Chat composer,
because this mobile API does not expose a safe auto-send callback. After the host sends the
response, this bridge receives only the matching bounded row. It does not claim an iPhone signed
package, autonomous learning, arbitrary computer control, background workers, or silent model
fallback.

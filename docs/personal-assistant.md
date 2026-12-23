# Personal assistant mobile entry

This change adds a native Expo Router screen at /personal-assistant and a Sparkles entry on the
mobile Feed. It uses the currently connected Orca host and its existing Bot Home Chat. It does not
create a server, QR flow, public endpoint, model selector, or automatic task runner.

The screen reads item summaries through the existing owner list RPC. It passes at most five recent
non-snoozed open items as bounded evidence to Home Chat. Waiting, canceled, done, and snoozed items
are excluded from execution evidence. A blank or advisory message is wrapped as a read-only
suggestion request. The prompt requests a strict JSON plan with goal, rationale, references,
candidate_bot, model, expected_calls, expected_cost, side_effects, and requires_confirmation.
The service adapter validates that response against the allow-listed evidence and refuses an
unconfirmed side effect or a model mismatch.

assistant-service.ts is the local service boundary for real Orca owner RPCs. Its production binding
calls commentOnBotItem, setBotItemsStatus, and readBotItem. A successful comment records the host
event id as a receipt and reports queued, running, paused, failed, succeeded, or canceled from the
item status. Pause, cancel, retry, unknown delivery, paid cost, stale evidence, and timeout-like
failures remain explicit. A changed plan gets a new revision while the previous receipt remains
unchanged. No arbitrary command, path, or tool is exposed.

The screen now has an explicit confirmed-preference editor and validated portable JSON import/export.
The schema separates confirmed_preferences, temporary_instruction, project_context, and feedback,
records the source label, rejects unsupported sources and key conflicts, and never writes a goal or
item history. Import and export are user-triggered. A temporary instruction is not copied into
confirmed_preferences.

Run the normal mobile project with the repository's existing commands. Focused tests are

    mobile/node_modules/.bin/vitest.cmd run src/personal-assistant/native-assistant-policy.test.ts src/personal-assistant/assistant-service.test.ts --reporter=dot

The TypeScript check is

    mobile/node_modules/.bin/tsc.cmd --noEmit --pretty false -p mobile/tsconfig.json

No personal item titles, chat history, credentials, source media, logs, or local state belong in
this repository. The current Orca mobile API has no callback that returns Home Chat's model
response into this screen, so the screen cannot claim the host model name or draw a fake task
completion. Home Chat remains the actual model and execution surface. The service adapter is ready
for a host response bridge, while this first slice explicitly reports that missing bridge instead of
pretending it exists. Autonomous learning, arbitrary computer control, background workers, and an
iPhone signed package remain out of scope.

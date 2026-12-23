# Personal assistant mobile entry

This change adds a native Expo Router screen at /personal-assistant and a Sparkles entry on the
mobile Feed. It uses the currently connected Orca host and its existing Bot Home Chat. It does not
create a server, QR flow, public endpoint, model selector, or automatic task runner.

The screen reads the connected Bot's item summaries through the existing owner read RPC. It passes
at most five open, non-snoozed items as evidence to the existing native chat. Waiting, canceled,
done, and snoozed items are excluded from execution evidence. A blank or advisory message is
wrapped as a read-only suggestion request. An explicit phrase such as "就这个" is preserved as
an approval signal in the prompt, but the existing Orca chat remains responsible for the final
model response and host-side authorization.

Run the normal mobile project with the repository's existing commands. The focused offline test is

    mobile/node_modules/.bin/vitest.cmd run src/personal-assistant/native-assistant-policy.test.ts --reporter=dot

The TypeScript check is

    mobile/node_modules/.bin/tsc.cmd --noEmit --pretty false -p mobile/tsconfig.json

No personal item titles, chat history, credentials, source media, logs, or local state belong in
this repository. The screen exposes no preference persistence yet. The next safe extension is an
explicit user-confirmed portable memory import/export surface using the validated PortableMemory
shape, with no automatic learning or hidden writes. Model name and execution receipt remain the
responsibility of the existing Orca host chat, so the screen says when that host is unavailable
instead of claiming a model or a completed task.

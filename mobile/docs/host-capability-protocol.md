# Host capability protocol for cross-Bot dispatch

The assistant hands a project subtask to a Bot only when the paired computer states, for that Bot,
whether its project is public, whether it accepts project dispatch, and what budget it may spend.
No host in this revision states any of these facts, so every Bot is excluded and the phone says
宿主未提供能力字段. Nothing is inferred, defaulted or guessed.

## Where the facts travel

A host states them on each bot record of its existing `bots.list` answer, under `assistantDispatch`.
The phone reads that record as it already does (`phoneBotSchema` is a loose object, so a host that
adds the key needs no phone change). No new RPC method, listener or account is involved.

| Field                    | Type                    | Meaning                                                                   |
| ------------------------ | ----------------------- | ------------------------------------------------------------------------- |
| `projectVisibility`      | `'public' \| 'private'` | Whether the Bot's project is one other people can see, or the owner's own |
| `acceptsProjectDispatch` | `boolean`               | Whether the owner lets this Bot take subtasks dispatched from a project   |
| `budgetLimit`            | `number` (≥ 0)          | The dispatch budget the host enforces for this Bot                        |
| `budgetUsed`             | `number` (≥ 0)          | What the host has already spent against that limit                        |

## How the phone reads them

`readHostBotCapabilityFacts` (`mobile/src/personal-assistant/host-capability-protocol.ts`) accepts a
field only with the exact type above. A field that is absent, null, or of another type is reported
as missing and never replaced by a default. `botCapabilityDirectory` turns the stated fields into the
capability entries the graph planner and the scheduler use, and reports the fields no listed Bot
stated.

A Bot stays out of every subtask while any of these holds:

- the host did not state `projectVisibility`, or stated `private`, or the record is a shared viewer copy;
- the host did not state `acceptsProjectDispatch`, or stated `false`;
- the host did not state both budget fields, or `budgetUsed + subtask budget` exceeds `budgetLimit`;
- the Bot's own permission mode is not `ask`, it is paused, closed or offline, or its items cannot be read.

Only `model`, `agent`, `paused`, `chatSessionId`, `permissionMode` and `shareViewer` come from the
record itself; they were already real host fields.

## What a host must add to enable dispatch

1. A real per-Bot owner decision for project dispatch and a real per-Bot project visibility. A
   number or flag the phone merely believes is not enough: the host must enforce it where the Bot's
   comment is admitted.
2. A real per-Bot dispatch budget the host enforces and reports, with the amount already spent.
3. The four fields above on every bot record it lists for the assistant.

Until then the phone keeps the compose button disabled, shows the missing field names, and the only
write path stays the existing single-item owner comment RPC with its own confirmation.

## Not verified

- No host in this revision sends `assistantDispatch`; the eligible path is exercised only by
  `assistant-capability-directory.test.ts` against real `bots.list` record shapes.
- No formal cross-Bot dispatch has been run against a real computer or a real Bot.

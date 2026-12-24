# Host capability protocol for cross-Bot dispatch

The paired host states an `assistantDispatch` block on each owner-view `bots.list` record. The
contract is version `2`. The phone reads exact types and excludes a Bot whenever a required field is
missing, malformed, or `unknown`. No value is inferred from a Bot name, online state, or chat text.

| Field                        | Type                            | Meaning                                        |
| ---------------------------- | ------------------------------- | ---------------------------------------------- |
| `version`                    | `2`                             | Contract version                               |
| `privacyScope`               | `public \| private \| unknown`  | Visibility of the Bot project                  |
| `acceptsProjectDispatch`     | `boolean \| unknown`            | Owner or administrator approval                |
| `budgetLimit` / `budgetUsed` | non-negative number             | Host-enforced budget and admitted spend        |
| `allowedProjectIds`          | string[]                        | Project IDs this Bot may receive               |
| `readOnly`                   | `boolean \| unknown`            | Whether the subtask is read-only               |
| `productionOutbound`         | `boolean \| unknown`            | Whether outward production actions are enabled |
| `source`                     | `owner-manifest \| host-config` | Real host fact source                          |
| `updatedAt`                  | positive number                 | Manifest/config update time                    |

The host emits this block only for its owner view. Shared teammate copies intentionally omit it.
The host checks the Bot's real `projectId` against `allowedProjectIds` and repeats the same gate in
`bots.items.owner.comment`. A read-only comment carries request ID, project scope, zero or declared
budget, and an owner-RPC event ID receipt. Attachments and skills are refused for this path.

The personal assistant directory uses these facts before creating a formal task graph. Graph
subtasks carry the project ID and fixed public read-only scope. Each subtask is dispatched through
the existing owner RPC, and pause, cancel, correction, timeout and late replies remain isolated by
request ID and graph revision.

Version 2 requires host-verified project visibility and tool-free delivery. Orca's current project
catalog and Home delivery path cannot verify both, so the host withholds the contract and the phone
refuses dispatch. Ask mode alone provides no sandbox guarantee. See the
[manifest and recovery notes](../../docs/assistant-dispatch-manifest.md).

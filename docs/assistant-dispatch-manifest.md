# Assistant dispatch manifest

Version 2 requires a host-owned `assistant-dispatch-manifest.json` in the canonical user-data directory.
Use the Bot ID and project ID from host records. An item number cannot identify a project.
Set `projectUpdatedAt` to the project's current host revision and `updatedAt` to the manifest
publication time, both in Unix milliseconds. The manifest expires after seven days. Future-dated
manifests, a changed project revision, shared callers or Bot ACLs, and unknown visibility are refused.

An optional `duties` field lists up to 16 short routing terms, such as `["status copy", "acceptance tests"]`.
It ranks Bots within the eligible project and grants no permission or budget.

The example is inert. It describes one acceptance Bot with a zero budget in a single project using
placeholder IDs and timestamps. Remove the manifest or its Bot entry to revoke future requests.

## Live acceptance is blocked

Orca's project catalog currently provides ID and revision but no authoritative public-project ACL.
The owner RPC checks the real host records, and refuses when it cannot verify public visibility.
A public repository does not establish that its Orca project or Home is public.

The regular Home owner-comment path cannot disable automatic tools, connectors, or subagents for a
single request. Ask mode is required, but offers no sandbox guarantee. The Fork refuses delivery
until that path can enforce tool-free execution. The mobile adapter checks the host contract before
opening the target item. The smoke entry takes the currently configured model, the acceptance Bot
ID and Home item UID, the real host project ID, a request ID and two public commit descriptions.
Do not substitute an orchestration message for the Fork smoke.

## Budget and receipts

The item database stores one receipt per request ID, including zero-budget requests. SQLite takes
a write lock before checking the committed spend and writes the receipt, the owner comment and its
mail outbox entry in one transaction. A matching retry returns the original event. A reused ID with
different content, destination or budget is refused. A failure to commit leaves no comment or charge.
Once the outbox commits, later mail failures retain the receipt and charge for retry. An event ID
acknowledges durable local queuing. It does not prove the Bot received the task or returned an answer.

A legacy JSON ledger, including an unreadable or incomplete one, blocks dispatch. Preserve it for
reconciliation. Removing it discards evidence of earlier requests and is not a budget reset procedure.

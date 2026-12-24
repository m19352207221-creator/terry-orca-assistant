# Assistant dispatch manifest

The host reads `assistant-dispatch-manifest.json` from its canonical user-data directory. The
manifest is an owner or administrator capability statement. A Bot is dispatchable only when every
version-1 field is present with the exact type and the Bot's bound `projectId` is in the allowlist.
Missing or `unknown` values reject dispatch.

`docs/assistant-dispatch-manifest.example.json` is an independent acceptance fixture. It names only
`验收-Bot`, permits public read-only work for project `367`, has a zero budget, and disables
production outbound actions. Copying the file is not a production enablement step because the Bot
ID and project ID must match the host's real records.

To revoke the capability, remove the Bot entry or remove the manifest file, then restart or refresh
the host. The host will reject new requests even when a phone still has a stale directory. Existing
owner comments cannot be recalled by revocation, so inspect the request and receipt before enabling
any manifest.

The manifest grants no private-chat access, file writes, skills, commands, payments, or delegation.
The low-risk smoke reads only public Fork commit metadata and the current test summary, and returns
three risks through the real owner RPC. Do not use a manifest with a positive budget or
`productionOutbound: true` for that smoke.

The coordinator's smoke entry point is
`mobile/src/personal-assistant/assistant-cross-bot-smoke.ts`. Build the normal paired RPC client,
construct the real `orca-owner-rpc` adapter, and call `runCrossBotSmoke` once with the acceptance
Bot ID, item UID, project ID `367`, and a fresh request ID. The function rejects synthetic adapters,
uses scope `public-project-readonly`, budget `0`, and returns the owner RPC receipt plus the matching
observation. Do not call it from CI or run it automatically.

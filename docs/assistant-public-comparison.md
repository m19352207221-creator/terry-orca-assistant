# Isolated public commit comparison

This acceptance route is separate from Home task dispatch. It grants no project access and accepts
no user-provided prompt, URL, repository, SHA, model or evidence. The host uses its existing GitHub
CLI integration against github.com, with read-only API calls, and verifies the repository's numeric
ID, exact name and public visibility. It requests only the first lines of the two pinned Git commit
messages and requires the complete SHAs to match. The provider receives only those two records and
a fixed comparison instruction.

## Owner grant

On an isolated host profile, an owner may create `assistant-public-comparison.json` in that profile's
data directory. This file is absent by default. Replace the placeholders with the real acceptance Bot
ID, the approved paired phone ID, and timestamps from that host's records. Keep the file off the repository.

```json
{
  "version": 1,
  "scope": "public-commit-comparison-v1",
  "repositoryId": 1508867964,
  "botId": "<host Bot ID>",
  "deviceId": "<approved paired phone ID>",
  "botUpdatedAt": 0,
  "agent": "codex",
  "provider": "openai",
  "model": "<Bot's exact configured model>",
  "updatedAt": 0,
  "expiresAt": 0,
  "budget": 0
}
```

Times are Unix milliseconds and a grant lasts at most 24 hours. The Bot must be in Ask mode, have a
native local Codex Home and match the verified account binding. The Home is used only to resolve
identity and the launch account. The comparison opens a separate fresh provider thread and gets no
Home messages, instructions, project files or history. The host refuses custom launches and
providers, shared or delegated callers, fast tier, and unknown subscription entitlement. It accepts
the vetted Codex 0.180.0 protocol and checks the server's returned model, provider, ephemeral status,
read-only policy and approval reviewer before the turn. The isolated process has no dynamic or
built-in tools, no environments, no approval requests and no delegation. The Codex account directory must already be bound to the Bot and be inside the isolated
host profile. Set up that account through Orca before running the comparison. Codex handles its
own native sign-in. This route does not read or copy the credentials. The host refuses usage unless
the provider explicitly reports included subscription quota and no add-on credit balance.

## Mobile execution and receipts

Pair the Fork phone client directly to the isolated Fork host and disconnect other hosts. Open the
personal assistant and preview the public commit comparison. Review the two titles and confirm.
Check the receipt using the same request ID. A reserved slot proves local at-most-once admission. An
answered receipt also includes the provider event ID and three findings. Retrying with the same ID
returns the saved receipt and cannot start a second provider turn, even after restart. If the process
stops with a reserved slot, status reports unknown and the slot stays consumed. Pausing or canceling
isolates late answers. Remove the grant to revoke access. Keep the SQLite database when revoking or
moving the profile because deleting it also deletes the one-shot receipt.

The public-source probe verified the real GitHub repository and both commit titles. The current
Windows checkout could not launch an isolated Fork Electron host because its patched node-pty
rebuild requires Visual Studio C++ build tools. Live phone-to-Bot delivery and its answer remain
unverified.

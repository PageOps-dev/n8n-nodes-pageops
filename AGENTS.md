# PageOps n8n agent notes

## Verification
- Run `npm test -- --runInBand`, `npm run lint`, and `npm run build`.
- Local ESLint does not include every rule used by the official community package scanner. Before treating a published version as verification-ready, run `npx -y @n8n/scan-community-package@beta n8n-nodes-pageops@<version>` in Linux (Docker works); verify both provenance and the final security-check result.
- The official scanner rejects `throw error` even after an `instanceof NodeOperationError` guard. Use explicit n8n error constructors and preserve the original message/description.
- Query the official npm registry explicitly when checking releases: `npm view n8n-nodes-pageops@<version> version dist.attestations --json --registry=https://registry.npmjs.org`. A configured npm mirror can return stale version metadata.

## Releases and identity
- Author and committer must remain `PageOps-dev <PageOps-dev@users.noreply.github.com>`. Supply per-command identity rather than changing git config.
- Publish via the existing tag-triggered GitHub Actions workflow with provenance; do not publish locally.
- Do not stage local `.vs/` artifacts.

## Demo verification
- A complete review video must include npm installation of the submitted version, a new workflow, new credentials with a successful credential test, common screenshot actions with real completed results, and a real AI Agent tool invocation. Use a continuous recording of at most five minutes.
- Trigger testing requires a publicly reachable HTTPS webhook URL. Keep signature verification enabled. Do not expose an instance publicly without user approval, and close temporary tunnels after testing/recording.
- Keep API keys out of source, command arguments, logs, screenshots, and recorded plaintext fields. Use runtime file loading and masked credential inputs.

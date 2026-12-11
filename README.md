# n8n-nodes-pageops

n8n community node for the **[Page-Ops](https://app.page-ops.com/) Screenshot API** — capture website, full-page and CSS-element screenshots directly inside your n8n workflows, without writing HTTP requests or custom code.

- [Installation](#installation)
- [Credentials](#credentials)
- [Operations](#operations)
- [Page-Ops Trigger (webhooks)](#page-ops-trigger-webhooks)
- [Parameter reference](#parameter-reference)
- [Output](#output)
- [Example workflows](#example-workflows)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [Publishing](#publishing)

## Installation

### Community Nodes (recommended)

1. Open your n8n instance → **Settings → Community Nodes**.
2. Choose **Install**, enter `n8n-nodes-pageops`, and confirm.
3. The **Page-Ops** node appears in the node palette.

### npm (self-hosted)

```bash
npm install n8n-nodes-pageops
```

Install it into your n8n custom extensions folder (usually `~/.n8n/custom`) and restart n8n.

### Local development install

```bash
cd n8n-nodes-pageops
npm install
npm run build
mkdir -p ~/.n8n/custom
cd ~/.n8n/custom
npm init -y          # if no package.json exists yet
npm install /path/to/n8n-nodes-pageops
```

Restart n8n. On Windows the custom folder is `%USERPROFILE%\.n8n\custom`.

## Credentials

The node uses a **Page-Ops API key** (workspace-scoped).

1. Sign in at [app.page-ops.com](https://app.page-ops.com/) and create an API key in your workspace console.
2. In n8n, create credentials of type **Page-Ops API**:
   - **API Key** — stored encrypted by n8n, never logged or included in node output.
   - **Base URL** — defaults to `https://api.page-ops.com`. Only change for a self-hosted deployment.

All API calls authenticate with `Authorization: Bearer <api key>`.

## Operations

| Operation | What it does |
|---|---|
| **Capture Website** | Creates a screenshot job and automatically polls until the screenshot is ready. Captures the visible viewport. |
| **Capture Full Page** | Same, but captures the entire scrollable page (`fullPage=true`). |
| **Capture CSS Element** | Same, but captures only the element matching the given CSS selector. |
| **Create Screenshot Job** | Creates an async job and returns immediately with `jobId` + `status`. Supports optional server-side *sync* mode. |
| **Get Job** | Returns the current status of a job, including `result.url` once completed. |
| **Wait for Job** | Polls an existing `jobId` until it reaches a terminal state or your timeout. |

The three *Capture* operations are the recommended simple path: they create the job asynchronously and poll internally, so a single node produces the finished screenshot URL.

### Polling options (Capture operations and Wait for Job)

| Option | Default | Description |
|---|---:|---|
| Poll Interval (Ms) | 2000 | Delay between status checks. |
| Max Wait Time (Ms) | 60000 | Give up after this long. The job keeps running server-side; fetch it later with **Get Job**. |

### Sync mode (Create Screenshot Job only)

The API honors `mode: "sync"` only when `timeoutMs` is between 1 and 9999 ms **and** `fullPage` is false; otherwise it silently falls back to async. The node validates the range for you.

## Page-Ops Trigger (webhooks)

The package also ships a **Page-Ops Trigger** node — use it instead of polling when you want a workflow to start as soon as a screenshot finishes.

How it works:

1. Add **Page-Ops Trigger** to a workflow, select the **Events** (`screenshot.created`, `screenshot.completed`, `screenshot.failed`), and attach your Page-Ops credential.
2. When the workflow is **activated**, the node registers the n8n webhook URL as an endpoint in your Page-Ops workspace via `POST /api/v1/webhook-endpoints` and stores the returned `whsec_` signing secret.
3. Incoming deliveries are verified against `X-PageOps-Signature` (HMAC-SHA256 with a 5-minute timestamp tolerance); unsigned or tampered requests are rejected with `401`.
4. When the workflow is **deactivated**, the endpoint is deleted again — no orphaned webhooks.

> **Requirement:** the n8n instance must be reachable from the internet over HTTPS (Page-Ops only delivers to public `https://` URLs). On a private/local instance the node works in *test* mode only via "Listen for test event" against a Page-Ops deployment that can reach you, or use **Wait for Job** polling instead.

Each event item contains the delivery envelope plus the delivery headers:

```json
{
	"id": "evt_...",
	"type": "screenshot.completed",
	"createdAt": "2026-01-01T00:00:00Z",
	"data": { "jobId": "...", "status": "completed", "result": { "url": "https://..." } },
	"headers": { "event": "screenshot.completed", "delivery": "..." }
}
```

The management API used by the trigger (`/api/v1/webhook-endpoints`: `POST`, `GET`, `GET /{id}`, `DELETE /{id}`) is part of the Page-Ops Screenshot API v1; the same endpoints can be called directly if you manage webhooks outside n8n.

## Parameter reference

Only parameters actually implemented by `POST /api/v1/screenshots` are exposed.

| Parameter | Type | Notes |
|---|---|---|
| `url` | string | **Required.** Must include `http://` or `https://`. |
| `fullPage` | boolean | Entire scrollable page. Always processed async. |
| `selector` | string | CSS selector; capture only that element. |
| `autoScroll` | boolean | Scroll through the page first to trigger lazy loading (full page only). Default on. |
| `waitUntil` | option | `domcontentloaded` (default), `load`, `networkidle`, `commit`. |
| `delayMs` | number | Extra delay after the Wait Until state is reached. |
| `viewportWidth` / `viewportHeight` | number | Custom viewport. Defaults to 1280×720. |
| `format` | option | `png` only — the API currently always returns PNG. |
| `device` | option | `desktop`, `iphone`, `ipad`, `pixel`. |
| `strictDevice` | boolean | Fail instead of falling back for unsupported devices. |
| `colorScheme` | option | `light`, `dark`, `no-preference`. |
| `locale` | string | e.g. `en-US`. Affects browser language and `Accept-Language`. |
| `timezoneId` | string | IANA timezone, e.g. `Europe/Berlin`. Invalid values are rejected by the API (HTTP 400). |
| `deviceScaleFactor` | number | 1–2. Overrides the device preset. |
| `isMobile` / `hasTouch` | boolean | Override device emulation flags. |
| `headers` | list | Extra HTTP request headers. |
| `cookies` | list | Cookies (name, value, domain, path) injected before capture. |
| `javascript` / `css` | string | Script / stylesheet injected before capture. |
| `proxy` | string | Proxy used to load the page. |
| `trace` / `har` / `returnDom` / `returnNetwork` | boolean | Extra capture artifacts, where supported by the worker. |
| `priority` | number | Queue priority. |

> `quality` is intentionally not exposed: the API accepts it but it has no effect while only PNG output is implemented.

All parameters accept n8n expressions, and every input item is processed independently — you can feed a list of URLs and get one screenshot per item.

## Output

Each item returns the API response:

```json
{
	"jobId": "123e4567-e89b-42d3-a456-426614174000",
	"status": "completed",
	"result": { "url": "https://...", "truncated": false },
	"errorMessage": null,
	"warning": { "code": "system_busy", "message": "...", "threshold": 50, "current": 40 }
}
```

- `status`: `pending` | `processing` | `completed` | `failed` | `expired`
- `result.url`: URL of the captured image (present when `completed`)
- `result.truncated` / `result.maxHeight`: present when a full-page capture was cut off by the plan's height limit
- `warning`: present when the Page-Ops queue is busy

## Example workflows

### Minimal workflow — copy & import

In n8n, open a workflow and press **Ctrl+V / Cmd+V** (or use **Import from clipboard**), then select your Page-Ops credential on the node:

```json
{
	"name": "Page-Ops — Website Screenshot",
	"nodes": [
		{
			"parameters": {},
			"id": "manual-trigger",
			"name": "When clicking 'Execute Workflow'",
			"type": "n8n-nodes-base.manualTrigger",
			"typeVersion": 1,
			"position": [240, 300]
		},
		{
			"parameters": {
				"operation": "captureWebsite",
				"url": "https://app.page-ops.com/",
				"options": {
					"waitUntil": "networkidle",
					"viewportWidth": 1440,
					"viewportHeight": 900
				},
				"polling": {
					"pollIntervalMs": 2000,
					"maxWaitMs": 60000
				}
			},
			"id": "pageops-capture",
			"name": "Page-Ops",
			"type": "n8n-nodes-pageops.pageOps",
			"typeVersion": 1,
			"position": [480, 300],
			"credentials": {
				"pageOpsApi": {
					"id": "",
					"name": "Page-Ops account"
				}
			}
		}
	],
	"connections": {
		"When clicking 'Execute Workflow'": {
			"main": [[{ "node": "Page-Ops", "type": "main", "index": 0 }]]
		}
	},
	"pinData": {}
}
```

### More examples

Importable JSON files live in [`examples/`](examples/):

1. **`website-screenshot.json`** — the minimal workflow above.
2. **`scheduled-monitoring.json`** — captures a full-page screenshot every 6 hours and normalizes the result for storage/alerting.
3. **`ai-agent-screenshot.json`** — exposes the node as a tool (`$fromAI`) to an n8n AI Agent. Requires an LLM credential (e.g. OpenAI) in addition to the Page-Ops credential.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| *Authentication failed* | Wrong or revoked API key. Recreate credentials from the Page-Ops console. |
| *quota exceeded* | Workspace screenshot quota used up for the current billing period. Upgrade at [app.page-ops.com](https://app.page-ops.com/). |
| *rate limited* | Too many requests. Reduce parallel items or add a Wait node. The node already retries 429s with backoff. |
| *queue is full* | The service is busy (HTTP 503 `queue_full`). Retried automatically; if it persists, add a Wait + retry loop. |
| *did not finish within … ms* | Screenshot took longer than **Max Wait Time**. Increase it, or use **Create Screenshot Job** + **Wait for Job** in a separate step. |
| *expired* | Jobs older than 7 days are deleted. Re-create the screenshot. |
| Empty/blank screenshot | Use `waitUntil: networkidle` and/or `delayMs` so the page finishes rendering. |
| Sync mode ignored | `timeoutMs` must be 1–9999 and `fullPage` must be off, otherwise the API falls back to async by design. |

## Development

```bash
npm install        # install dev dependencies
npm run build      # TypeScript compile + copy icons to dist/
npm run lint       # eslint (n8n community node rules)
npm test           # jest unit tests (mocked HTTP — no API key needed)
```

### Testing against the real API

Unit tests mock HTTP and need no credentials. To run the node against the live API:

1. Create a **dedicated test API key** in a test workspace — do not use production keys.
2. Install the node into a local n8n (`npm run build`, then `npm install <this folder>` inside `~/.n8n/custom`).
3. Import a workflow from `examples/`, select the test credential, and execute.

## Publishing

Releases are published by the GitHub Action in [`.github/workflows/release.yml`](.github/workflows/release.yml), triggered by pushing a `v*` tag:

```bash
npm version patch          # bumps version + creates git tag vX.Y.Z
git push --follow-tags     # pushing the tag starts the release workflow
```

The workflow runs lint + tests + build, then `npm publish --provenance --access public` using **npm Trusted Publishing (OIDC)** — no npm token is stored in repo secrets. Requirements on the npm side: the package's *Trusted Publisher* must be configured for `PageOps-dev/n8n-nodes-pageops` / `release.yml` on npmjs.com. Provenance attestation shows on the package page as "published via GitHub Actions".

Requirements already in place: `n8n-nodes-*` name, `n8n-community-node-package` keyword, `n8n` section in `package.json`, MIT license, `files: ["dist"]`.

For **n8n Verified Community Node** submission, see the n8n docs ("Submit your node for verification") — the package must be published on npm first, then submitted via the n8n creator portal.

## License

MIT © Page-Ops

# n8n-nodes-pageops

n8n community node for the **[PageOps Screenshot API](https://app.page-ops.com/?utm_source=n8n&utm_medium=readme)**.

Capture website screenshots, manage screenshot jobs, and trigger workflows on PageOps screenshot events.

Documentation: <https://app.page-ops.com/en-US/docs/n8n>

Capture the visible viewport, the full page, or a specific CSS element directly inside your n8n workflows — no custom HTTP requests or browser infrastructure to maintain.

Supports automatic polling, asynchronous jobs, and webhook triggers. Typical uses: website archiving, report generation, screenshot notifications, and feeding page images to vision-capable AI models.

## Why PageOps?

### 500 free screenshots per month

Start building automations on the free plan with **500 screenshot credits per month**.

Suitable for personal projects, proofs of concept, and lightweight automation. See the [PageOps console](https://app.page-ops.com/?utm_source=n8n&utm_medium=readme) for plan details and limits.

### No browser infrastructure to maintain

No Chromium to install, no Playwright workers to deploy, no browser runtime to patch.

Provide a URL and a few options, and the node creates the job, waits for the result, and hands the screenshot to the rest of your workflow.

### Fits workflows of different complexity

- **Simple capture**: one Capture node creates the job and polls internally, returning the screenshot URL when done.
- **Async processing**: get a `jobId` immediately, then query or wait for the result in later steps.
- **Event-driven**: use **PageOps Trigger** to start a workflow when a screenshot completes or fails, instead of polling.

### Flexible control over the capture

- Capture the **visible viewport, the full scrollable page, or a specific CSS element**.
- Emulate desktop and mobile devices, or set a custom viewport.
- Set light/dark color scheme, browser locale, and timezone.
- Handle lazy-loaded and dynamic pages with auto-scroll and wait options.
- Optionally set request headers and cookies, or inject JavaScript/CSS.

### Azure-hosted with signed webhooks

PageOps runs on **Azure** and executes captures in isolated **Playwright browser sessions**.

The API authenticates with workspace-scoped keys. PageOps Trigger verifies the **HMAC-SHA256 signature and timestamp** of every webhook delivery and rejects unsigned or tampered requests.

## Common use cases

| Scenario | Example workflow |
|---|---|
| Scheduled website archiving | Schedule trigger → Capture Full Page → store the screenshot URL or download the image |
| Automated reporting | Fetch page URL → capture a dashboard or chart element → feed into a reporting flow |
| Screenshot notifications | Capture → wait for completion → send the screenshot URL to a team chat channel |
| AI page analysis | Capture → pass the image to a vision-capable AI model → summarize or inspect the page |
| Bulk screenshots | Input a list of URLs → capture each → aggregate the results |

> PageOps provides the screenshot capability. Image download, storage, messaging, image diffing, and AI analysis are composed with other n8n nodes.

## Contents

- [Installation](#installation)
- [Credentials](#credentials)
- [Operations](#operations)
- [PageOps Trigger (webhooks)](#page-ops-trigger-webhooks)
- [Parameter reference](#parameter-reference)
- [Output](#output)
- [Example workflows](#example-workflows)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [Publishing](#publishing)
- [License](#license)

## Installation

### Community Nodes (recommended)

1. Open your n8n instance → **Settings → Community Nodes**.
2. Choose **Install**, enter `n8n-nodes-pageops`, and confirm.
3. **PageOps** and **PageOps Trigger** appear in the node palette.

### npm (self-hosted n8n)

Install into your n8n custom extensions folder:

```bash
npm install n8n-nodes-pageops
```

The custom extensions folder is usually `~/.n8n/custom`. Restart n8n afterwards.

### Local development install

From the node project directory:

```bash
npm install
npm run build
```

Then install the local package into the n8n custom extensions folder:

```bash
mkdir -p ~/.n8n/custom
cd ~/.n8n/custom
npm init -y
npm install /path/to/n8n-nodes-pageops
```

Skip `npm init -y` if the folder already has a `package.json`. Restart n8n afterwards.

On Windows the default custom extensions folder is:

```text
%USERPROFILE%\.n8n\custom
```

## Credentials

The node uses a **workspace-scoped PageOps API key**.

1. Sign in at the [PageOps console](https://app.page-ops.com/?utm_source=n8n&utm_medium=readme).
2. Create an API key in your workspace.
3. In n8n, create credentials of type **PageOps API**.

| Field | Notes |
|---|---|
| **API Key** | Workspace API key. Stored encrypted by n8n; never included in node output. |
| **Base URL** | Defaults to `https://api.page-ops.com`. Change only for a self-hosted deployment. |

All API calls authenticate with:

```http
Authorization: Bearer <api key>
```

Keep the key secret — do not paste it into workflows or screenshots you share.

## Operations

### Screenshot Actions

| Operation | Creates a job? | Waits? | Returns |
|---|---|---|---|
| **Capture Website** | Yes | Client polls until finished | Completed viewport job with `jobId`, `status`, `result.url`; throws on failure/expiry/timeout. |
| **Capture Full Page** | Yes | Client polls until finished | Completed full-page job, including truncation metadata when applicable; throws on failure/expiry/timeout. |
| **Capture CSS Element** | Yes | Client polls until finished | Completed CSS-selector job; throws on failure/expiry/timeout. |

### Job Actions

| Operation | Creates a job? | Waits? | Returns |
|---|---|---|---|
| **Create Screenshot Job** | Yes | Async: no. Sync: bounded server-side wait only | API response with `jobId` and `status`; `result.url` when completed. No client polling. |
| **Get Job** | No | One status query | Current job status; `result.url` when completed. |
| **Wait for Job** | No | Client polls existing job | Completed job; throws on failure/expiry/timeout. |

### Triggers

| Operation | Creates a job? | Waits? | Returns |
|---|---|---|---|
| **PageOps Trigger** | No (registers a webhook endpoint) | Listens for signed events | Event envelope and delivery headers; job ID is in `data.jobId`. |

### Which operation should I use?

**A single node that returns the finished screenshot:**

Use any of:

- Capture Website
- Capture Full Page
- Capture CSS Element

These create an async job internally and poll automatically.

**Separate job submission from result handling:**

1. Select **Job → Create Screenshot Job → Mode: Async (Recommended)** and enter the URL.
2. Store the returned `jobId` with your business record.
3. Connect **Get Job** for a single query or **Wait for Job** to wait for completion. Set Job ID to `={{$json.jobId}}`.
4. Alternatively, activate a separate **PageOps Trigger** workflow before submission and correlate its `data.jobId` with the stored ID. Triggers receive subscribed workspace events, not only jobs created by this workflow.

**Trigger a workflow when a screenshot finishes:**

Use **PageOps Trigger** to receive webhook events.

### Polling options

Applies to the Capture operations and **Wait for Job**.

| Option | Default | Description |
|---|---:|---|
| **Poll Interval (Ms)** | `2000` | Delay between status checks. |
| **Max Wait Time (Ms)** | `60000` | Maximum time the node waits for the result. |

Capture and Wait for Job timeouts **do not cancel the background job**. The timeout error includes the job ID. Use **Get Job** or **Wait for Job** with that ID later instead of creating a duplicate job.

### Sync mode

Applies to **Create Screenshot Job** only.

The API honors `mode: "sync"` only when **both** conditions hold:

- `timeoutMs` is between `1` and `9999` ms.
- `fullPage` is `false`.

Tutorial: select **Job → Create Screenshot Job → Mode: Sync**, turn **Full Page** off, and set **Sync Timeout (Ms)** to `8000`. The UI allows `1–9999` ms; expressions must also respect that range.

Otherwise the API falls back to async. Even with valid sync settings, the server may return `status: "processing"` when its wait expires. This is not cancellation or completion: connect **Get Job** or **Wait for Job** using the returned `jobId`. Create Screenshot Job does not poll after the API response.

Full-page captures are always processed asynchronously.

## PageOps Trigger (webhooks)

The package ships a **PageOps Trigger** node that starts a workflow when a screenshot event fires.

Useful for splitting "submit the job" and "handle the result" into two workflows.

### Supported events

| Event | Meaning |
|---|---|
| `screenshot.created` | A screenshot job was created. |
| `screenshot.completed` | A screenshot job completed. |
| `screenshot.failed` | A screenshot job failed. |

### How it works

1. Add the **PageOps Trigger** node.
2. Select the events to listen for and attach your PageOps credential.
3. When the workflow is **activated**, the node registers the n8n webhook URL as an endpoint in your PageOps workspace via `POST /api/v1/webhook-endpoints` and stores the returned `whsec_` signing secret.
4. On each delivery the node verifies `X-PageOps-Signature`:
   - HMAC-SHA256 signature verification.
   - 5-minute timestamp tolerance.
   - Unsigned or tampered requests are rejected with `401`.
5. When the workflow is **deactivated**, the node verifies the recorded endpoint's ownership and deletes it. Local ID/secret are cleared only after confirmed deletion or HTTP 404.

### Lifecycle recovery

- Activation checks callback URL, events, enabled state, and the locally stored signing secret. An unchanged endpoint is reused; a confirmed HTTP 404 clears stale local data and allows recreation.
- Network/authentication/query failures stop activation; they are **not** treated as a missing endpoint and never trigger replacement creation.
- Before changing events or the public callback URL, deactivate, change configuration, then reactivate. If activation detects drift, deactivate to clean up the recorded endpoint, then reactivate.
- If the local secret is missing, it cannot be recovered from GET. Deactivate and reactivate to obtain a fresh endpoint/secret. For older workflows without saved ownership metadata, cleanup may require an administrator to inspect and remove **only this Trigger's endpoint** in PageOps, then retry deactivation (404 confirms removal). Never copy another Trigger's endpoint ID.
- A failed DELETE retains local ownership data and stops cleanup. Correct connectivity/credentials and retry deactivation; a subsequent GET confirms whether an ambiguous deletion succeeded. Foreign callback URLs are never deleted automatically.
- An ambiguous creation failure may have created an endpoint even though n8n did not receive its ID/secret. Inspect PageOps endpoints before retrying; remove only the confirmed orphan belonging to this Trigger. Keep signature verification enabled throughout.

### Network requirements

The n8n instance must be reachable from the internet over public HTTPS. PageOps only delivers to public `https://` URLs.

For n8n instances on a local or private network, expose an HTTPS entry point that PageOps can reach — otherwise use **Wait for Job** polling instead.

"Listen for test event" likewise requires PageOps to reach the test webhook URL.

### Event output example

Each item contains the event envelope plus delivery headers:

```json
{
  "id": "evt_...",
  "type": "screenshot.completed",
  "createdAt": "2026-01-01T00:00:00Z",
  "data": {
    "jobId": "...",
    "status": "completed",
    "result": {
      "url": "https://..."
    }
  },
  "headers": {
    "event": "screenshot.completed",
    "delivery": "..."
  }
}
```

### Webhook management API

The trigger uses these PageOps API v1 endpoints:

```text
POST   /api/v1/webhook-endpoints
GET    /api/v1/webhook-endpoints
GET    /api/v1/webhook-endpoints/{id}
DELETE /api/v1/webhook-endpoints/{id}
```

You can call the same endpoints directly to manage webhooks outside n8n.

## Parameter reference

Only parameters actually implemented by `POST /api/v1/screenshots` are exposed.

The tables map each UI option to the field sent in the API request body.

### Capture scope and page loading

| UI option | API field | Type | Notes |
|---|---|---|---|
| **URL** | `url` | string | **Required.** Must include `http://` or `https://`. |
| **Full Page** | `fullPage` | boolean | Entire scrollable page. Always processed async. |
| **CSS Selector** | `selector` | string | CSS selector; capture only that element. |
| **Auto Scroll** | `autoScroll` | boolean | Scroll through the page first to trigger lazy loading (full page only). Default on. |
| **Wait Until** | `waitUntil` | option | `domcontentloaded` (default), `load`, `networkidle`, `commit`. |
| **Delay (Ms)** | `delayMs` | number | Extra delay after the wait state is reached. |

### Image and device emulation

| UI option | API field | Type | Notes |
|---|---|---|---|
| **Viewport Width** | `viewport.width` | number | Custom viewport width. Defaults to `1280`. |
| **Viewport Height** | `viewport.height` | number | Custom viewport height. Defaults to `720`. |
| **Format** | `format` | option | `png` only — the API currently always returns PNG. |
| **Device** | `device` | option | `desktop`, `iphone`, `ipad`, `pixel`. Sets UA, viewport and mobile/touch emulation together. Unknown values are rejected by the API (HTTP 400). |
| **Color Scheme** | `colorScheme` | option | `light`, `dark`, `no-preference`. |
| **Locale** | `locale` | string | Browser locale, e.g. `en-US`. Also affects `Accept-Language`. |
| **Timezone** | `timezoneId` | string | IANA timezone, e.g. `Europe/Berlin`. Invalid values are rejected by the API (HTTP 400). |
| **Device Scale Factor** | `deviceScaleFactor` | number | `1–2`. Overrides the device preset. |

### Request and page customization

| UI option | API field | Type | Notes |
|---|---|---|---|
| **Extra Headers** | `headers` | list → object | Name/value entries in the UI; sent as a flat `{"Name": "value"}` object. |
| **Cookies** | `cookies` | list | Cookies injected before capture; fields below. |
| **Custom JavaScript** | `javascript` | string | Script injected before capture. |
| **Custom CSS** | `css` | string | Stylesheet injected before capture. |

### Cookie fields

Available in **Options → Cookies** (Capture) and **Job Options → Cookies** (Create Screenshot Job).

| UI field | API field | Type | Values / meaning |
|---|---|---|---|
| **Name** | `name` | string | Cookie name. |
| **Value** | `value` | string | Cookie value (an empty value is allowed). |
| **Domain** | `domain` | string | Cookie domain, for example `.example.com`. |
| **Path** | `path` | string | Cookie path, usually `/`. |
| **Secure** | `secure` | boolean | Default `false`; restricts the cookie to HTTPS. |
| **HTTP Only** | `httpOnly` | boolean | Default `false`; prevents page JavaScript from reading the cookie. |
| **Same Site** | `sameSite` | option | UI choices Default / Lax / None / Strict. **Default** omits the field; the API accepts `strict`, `lax`, or `none` (case-insensitive). **None requires Secure=true** and HTTPS. |
| **Expires** | `expires` | number | Expiry as integer Unix **seconds**, not milliseconds; positive values specify an absolute timestamp. `0` (default) or omission creates a session cookie. |

For example, add a cookie with Domain `.example.com`, Path `/`, Secure on, HTTP Only on, Same Site `None`, and Expires `1893456000` (2030-01-01 UTC). The API body contains:

```json
{
  "cookies": [{
    "name": "session",
    "value": "your-test-session-value",
    "domain": ".example.com",
    "path": "/",
    "secure": true,
    "httpOnly": true,
    "sameSite": "none",
    "expires": 1893456000
  }]
}
```

Keep real cookie values private, just like API keys.

The node does not expose unsupported screenshot browser-routing or capture-artifact settings, and ignores stale unsupported fields in imported workflows. This does not change n8n's network proxy configuration for connecting to the PageOps API.

> `quality` is intentionally not exposed: the API accepts it but it has no effect while only PNG output is implemented.

All parameters accept n8n expressions, and every input item is processed independently — feed a list of URLs and get one screenshot per item.

## Output

Each item returns the corresponding API response:

```json
{
  "jobId": "123e4567-e89b-42d3-a456-426614174000",
  "status": "completed",
  "result": {
    "url": "https://...",
    "truncated": false
  },
  "errorMessage": null,
  "warning": {
    "code": "system_busy",
    "message": "...",
    "threshold": 50,
    "current": 40
  }
}
```

| Field | Notes |
|---|---|
| `jobId` | Screenshot job ID; use it for later queries. |
| `status` | `pending`, `processing`, `completed`, `failed`, or `expired`. |
| `result.url` | Screenshot URL, present when `completed`. |
| `result.truncated` / `result.maxHeight` | Present when a full-page capture was cut off by the plan's height limit. |
| `errorMessage` | Job error message. |
| `warning` | Optional warning, e.g. the service queue is busy. |

The result is a URL. If a later node needs the image binary, download `result.url` with an n8n HTTP Request node.

## Example workflows

### Minimal workflow — copy & import

In n8n, press **Ctrl+V / Cmd+V** on the canvas (or use **Import from clipboard**), then select your PageOps credential on the node:

```json
{
  "name": "PageOps — Website Screenshot",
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
      "name": "PageOps",
      "type": "n8n-nodes-pageops.pageOps",
      "typeVersion": 1,
      "position": [480, 300],
      "credentials": {
        "pageOpsApi": {
          "id": "",
          "name": "PageOps account"
        }
      }
    }
  ],
  "connections": {
    "When clicking 'Execute Workflow'": {
      "main": [
        [
          {
            "node": "PageOps",
            "type": "main",
            "index": 0
          }
        ]
      ]
    }
  },
  "pinData": {}
}
```

When executed, the PageOps node creates a screenshot job, waits automatically, and returns the screenshot URL on success.

### Scheduled screenshot archiving

```text
Schedule Trigger
  → PageOps: Capture Full Page
  → Store the screenshot URL or download the image
  → Storage / notification
```

Builds a visual record of a site over time. For change detection, add an image-diff or AI analysis step afterwards.

### Async screenshot with webhook

**Workflow A — submit the job:**

```text
Business trigger
  → PageOps: Create Screenshot Job
  → Store the jobId alongside the business record
```

**Workflow B — handle the result:**

```text
PageOps Trigger: screenshot.completed / screenshot.failed
  → Look up the business record by jobId
  → Store result / notify / error handling
```

### AI page analysis

```text
Input page URL
  → PageOps: Capture Website
  → Pass the image URL (or download the image) as required by the AI node
  → Vision-capable AI model
  → Summarize / inspect the page
```

### More importable examples

The `examples/` directory contains:

| File | Description |
|---|---|
| `website-screenshot.json` | The minimal screenshot workflow above. |
| `scheduled-monitoring.json` | Captures a full-page screenshot every 6 hours and normalizes the result for storage or notification. |
| `ai-agent-screenshot.json` | Exposes the node as a tool to an n8n AI Agent via `$fromAI`. Requires an LLM credential (e.g. OpenAI) in addition to the PageOps credential. |

## Troubleshooting

GET queries retry transient HTTP 408/429/500/502/503/504 and selected connection failures up to three times with bounded exponential backoff. POST creation and DELETE cleanup are never automatically retried. No server-side idempotency is promised. n8n workflow-level retries or manual re-execution can still create duplicates; reconcile uncertain creation results first.

| Symptom | Likely cause and fix |
|---|---|
| **Authentication failed** | Wrong or revoked API key. Recreate the key in the PageOps console and update the credential. |
| **quota exceeded** | Workspace screenshot quota used up for the current billing period. Check usage or upgrade at [app.page-ops.com](https://app.page-ops.com/?utm_source=n8n&utm_medium=readme). |
| **rate limited** | Reduce parallel items or add a Wait node. GET queries retry HTTP 429 with bounded backoff; creation requests are not automatically repeated. |
| **queue is full / service unavailable** | GET queries retry transient failures. Creation requests are not retried; inspect PageOps before deciding whether to submit again. |
| **request may already have been processed** | The POST result is uncertain (timeout, lost connection, or server error). Check jobs/endpoints in PageOps first. Do not blindly re-execute or enable n8n Retry On Fail for creation nodes. |
| **did not finish within … ms** | The screenshot took longer than **Max Wait Time**. Increase it, or query the existing job with **Get Job**. |
| **expired** | Jobs older than 7 days are deleted. Create a new screenshot job. |
| Empty/blank screenshot | Try `waitUntil: networkidle`, or add `delayMs`. |
| Sync mode ignored | `timeoutMs` must be `1–9999` and `fullPage` must be off; otherwise the API falls back to async by design. |
| Webhook does not fire | Check that the workflow is activated and the n8n webhook URL is reachable over public HTTPS. |

## Development

From the project directory:

```bash
npm install
npm run build
npm run lint
npm test
```

| Command | What it does |
|---|---|
| `npm install` | Install dev dependencies. |
| `npm run build` | Compile TypeScript and copy icons to `dist/`. |
| `npm run lint` | Run ESLint with the n8n community node rules. |
| `npm test` | Run Jest unit tests — HTTP is mocked, no API key needed. |

### Testing against the real API

1. Create a **dedicated test API key** in a test workspace — do not use a production key.
2. Run `npm run build`.
3. Install the project into your local n8n custom extensions folder.
4. Restart n8n.
5. Import a workflow from `examples/`.
6. Select the test credential and execute.

Real API tests create actual screenshot jobs and consume the test workspace's screenshot quota.

## Publishing

Releases are published by the GitHub Action in `.github/workflows/release.yml`, triggered by pushing a `v*` tag:

```bash
npm version patch
git push --follow-tags
```

The release workflow runs:

1. Lint.
2. Unit tests.
3. Build.
4. Publish to npm.

The publish command used is:

```bash
npm publish --provenance --access public
```

Publishing uses **npm Trusted Publishing (OIDC)** — no npm token is stored in repo secrets.

The npm package's Trusted Publisher must be configured for:

- Repository: `PageOps-dev/n8n-nodes-pageops`
- Workflow: `release.yml`

Provenance attestation lets you verify that the npm package matches the published source and build pipeline; it is not a security endorsement by npm or n8n.

## License

MIT © PageOps

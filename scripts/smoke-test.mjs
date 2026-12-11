#!/usr/bin/env node
/**
 * Page-Ops n8n node — live API smoke test.
 *
 * Usage:
 *   PAGEOPS_API_KEY=sk_... node scripts/smoke-test.mjs
 *   PAGEOPS_API_KEY=sk_... PAGEOPS_BASE_URL=https://app.page-ops.com node scripts/smoke-test.mjs
 *
 * Exercises the node exactly as n8n would (same execute() path) against the
 * real Page-Ops API. No key material is printed.
 */

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { PageOps } = require('../dist/nodes/PageOps/PageOps.node.js');

const API_KEY = process.env.PAGEOPS_API_KEY;
const BASE_URL = (process.env.PAGEOPS_BASE_URL || 'https://api.page-ops.com').replace(/\/+$/, '');

if (!API_KEY) {
	console.error('Set PAGEOPS_API_KEY first.');
	process.exit(2);
}

function makeContext(parameters, items = [{ json: {} }]) {
	return {
		getInputData: () => items,
		getNodeParameter: (name, _i, fallback) =>
			name in parameters ? parameters[name] : fallback,
		getCredentials: async () => ({ apiKey: API_KEY, baseUrl: BASE_URL }),
		getNode: () => ({ name: 'Page-Ops' }),
		continueOnFail: () => false,
		helpers: {
			httpRequestWithAuthentication: async (_cred, options) => {
				const res = await fetch(options.url, {
					method: options.method,
					headers: {
						Authorization: `Bearer ${API_KEY}`,
						'Content-Type': 'application/json',
					},
					body: options.body ? JSON.stringify(options.body) : undefined,
				});
				const text = await res.text();
				if (!res.ok) {
					const err = new Error(`HTTP ${res.status}`);
					err.statusCode = res.status;
					try { err.response = { body: JSON.parse(text) }; } catch { err.response = { body: text }; }
					throw err;
				}
				return text ? JSON.parse(text) : {};
			},
		},
	};
}

const node = new PageOps();
let failed = 0;

async function run(name, parameters, checks) {
	process.stdout.write(`\n=== ${name} ===\n`);
	try {
		const [out] = await node.execute.call(makeContext(parameters));
		const json = out[0].json;
		console.log('output:', JSON.stringify(json));
		for (const [label, ok] of checks(json)) {
			console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}`);
			if (!ok) failed++;
		}
		return json;
	} catch (err) {
		failed++;
		console.log(`  FAIL threw: ${err.message}`);
		return null;
	}
}

const polling = { pollIntervalMs: 2000, maxWaitMs: 90000 };

const website = await run('captureWebsite', {
	operation: 'captureWebsite',
	url: 'https://example.com',
	options: {},
	polling,
}, (j) => [
	['status completed', j.status === 'completed'],
	['has result url', typeof j.result?.url === 'string' && j.result.url.length > 0],
]);

await run('captureFullPage', {
	operation: 'captureFullPage',
	url: 'https://example.com',
	options: {},
	polling,
}, (j) => [
	['status completed', j.status === 'completed'],
	['has result url', !!j.result?.url],
]);

await run('captureElement', {
	operation: 'captureElement',
	url: 'https://example.com',
	// 'body' always exists, is unique and visible; an element like 'h1'
	// may be absent or match multiple nodes (Playwright strict mode).
	selector: 'body',
	options: {},
	polling,
}, (j) => [
	['status completed', j.status === 'completed'],
	['has result url', !!j.result?.url],
]);

const job = await run('createJob (async)', {
	operation: 'createJob',
	url: 'https://example.com',
	fullPage: false,
	selector: '',
	mode: 'async',
	jobOptions: {},
}, (j) => [
	['has jobId', typeof j.jobId === 'string'],
	['status pending/processing', ['pending', 'processing'].includes(j.status)],
]);

if (job?.jobId) {
	await run('getJob', { operation: 'getJob', jobId: job.jobId }, (j) => [
		['jobId matches', j.jobId === job.jobId],
		['has status', typeof j.status === 'string'],
	]);

	await run('waitForJob', {
		operation: 'waitForJob',
		jobId: job.jobId,
		polling,
	}, (j) => [
		['status completed', j.status === 'completed'],
		['has result url', !!j.result?.url],
	]);
}

// Webhook endpoint management API (used by PageOpsTrigger) — create/list/get/delete.
process.stdout.write('\n=== webhook-endpoints CRUD ===\n');
async function api(method, path, body) {
	const res = await fetch(`${BASE_URL}${path}`, {
		method,
		headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
		body: body ? JSON.stringify(body) : undefined,
	});
	const text = await res.text();
	let json = null;
	try { json = text ? JSON.parse(text) : null; } catch { /* ignore */ }
	return { status: res.status, json };
}

try {
	const created = await api('POST', '/api/v1/webhook-endpoints', {
		url: 'https://example.com/pageops-smoke',
		events: ['screenshot.completed'],
	});
	const endpointId = created.json?.id;
	console.log(`  ${created.status === 201 && endpointId ? 'PASS' : 'FAIL'} create endpoint (HTTP ${created.status})`);
	if (!(created.status === 201 && endpointId)) failed++;
	console.log(`  ${created.json?.secret?.startsWith('whsec_') ? 'PASS' : 'FAIL'} returned whsec_ secret`);
	if (!created.json?.secret?.startsWith('whsec_')) failed++;

	if (endpointId) {
		const list = await api('GET', '/api/v1/webhook-endpoints');
		const listed = list.json?.endpoints?.some((e) => e.id === endpointId);
		console.log(`  ${listed ? 'PASS' : 'FAIL'} endpoint appears in list`);
		if (!listed) failed++;

		const got = await api('GET', `/api/v1/webhook-endpoints/${endpointId}`);
		console.log(`  ${got.status === 200 && got.json?.id === endpointId ? 'PASS' : 'FAIL'} get endpoint by id`);
		if (!(got.status === 200 && got.json?.id === endpointId)) failed++;

		const del = await api('DELETE', `/api/v1/webhook-endpoints/${endpointId}`);
		const gone = await api('GET', `/api/v1/webhook-endpoints/${endpointId}`);
		const deletedOk = del.status === 204 && gone.status === 404;
		console.log(`  ${deletedOk ? 'PASS' : 'FAIL'} delete endpoint (DELETE ${del.status}, GET after ${gone.status})`);
		if (!deletedOk) failed++;
	}
} catch (err) {
	failed++;
	console.log(`  FAIL threw: ${err.message}`);
}

// Error-path check: invalid URL should produce a clear validation error.
process.stdout.write('\n=== invalid URL (expect clean error) ===\n');
try {
	await node.execute.call(makeContext({
		operation: 'captureWebsite',
		url: 'not-a-url',
		options: {},
		polling,
	}));
	failed++;
	console.log('  FAIL expected a validation error, got success');
} catch (err) {
	console.log(`  PASS threw cleanly: ${err.message}`);
}

console.log(failed === 0 ? '\nALL CHECKS PASSED' : `\n${failed} CHECK(S) FAILED`);
process.exit(failed ? 1 : 0);

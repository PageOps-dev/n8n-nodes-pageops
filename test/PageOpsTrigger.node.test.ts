import crypto from 'node:crypto';

import {
	IDataObject,
	IHookFunctions,
	IHttpRequestOptions,
	IWebhookFunctions,
} from 'n8n-workflow';
import { PageOpsTrigger } from '../nodes/PageOps/PageOpsTrigger.node';
import { verifyWebhookSignature } from '../nodes/PageOps/GenericFunctions';

const ENDPOINT_ID = '123e4567-e89b-42d3-a456-426614174000';
const SECRET = 'whsec_testsecret123';
const WEBHOOK_URL = 'https://n8n.example.com/webhook/abc/webhook';

interface HttpCall {
	options: IHttpRequestOptions;
}

function fakeHookContext(opts: {
	parameters: Record<string, unknown>;
	staticData: IDataObject;
	responses?: Array<IDataObject | (() => IDataObject | Promise<IDataObject>)>;
	calls?: HttpCall[];
}): IHookFunctions {
	const calls = opts.calls ?? [];
	const responses = [...(opts.responses ?? [])];
	const ctx = {
		getWorkflowStaticData: () => opts.staticData,
		getNodeWebhookUrl: () => WEBHOOK_URL,
		getNodeParameter: (name: string, fallback?: unknown) =>
			name in opts.parameters ? opts.parameters[name] : fallback,
		getCredentials: async () => ({
			apiKey: 'test-key',
			baseUrl: 'https://api.page-ops.com',
		}),
		getNode: () => ({ name: 'PageOps Trigger' }),
		helpers: {
			httpRequestWithAuthentication: async (
				_credType: string,
				options: IHttpRequestOptions,
			) => {
				calls.push({ options });
				const next = responses.shift();
				if (next === undefined) {
					throw new Error('Unexpected HTTP request');
				}
				if (typeof next === 'function') return next();
				return next;
			},
		},
	};
	return ctx as unknown as IHookFunctions;
}

function signBody(secret: string, body: string, timestamp: number): string {
	const hex = crypto
		.createHmac('sha256', Buffer.from(secret, 'utf8'))
		.update(`${timestamp}.`)
		.update(Buffer.from(body, 'utf8'))
		.digest('hex');
	return `t=${timestamp},v1=${hex}`;
}

function fakeWebhookContext(opts: {
	parameters: Record<string, unknown>;
	staticData: IDataObject;
	headers: Record<string, string>;
	body: IDataObject;
	rawBody?: Buffer;
	response?: { status: jest.Mock; json: jest.Mock };
}): IWebhookFunctions {
	const ctx = {
		getWorkflowStaticData: () => opts.staticData,
		getNodeParameter: (name: string, fallback?: unknown) =>
			name in opts.parameters ? opts.parameters[name] : fallback,
		getHeaderData: () => opts.headers,
		getBodyData: () => opts.body,
		getRequestObject: () => ({
			rawBody: opts.rawBody ?? Buffer.from(JSON.stringify(opts.body), 'utf8'),
			body: opts.body,
		}),
		getResponseObject: () => opts.response,
		getNode: () => ({ name: 'PageOps Trigger' }),
	};
	return ctx as unknown as IWebhookFunctions;
}

describe('PageOpsTrigger webhookMethods', () => {
	const node = new PageOpsTrigger();

	it('create registers the endpoint and stores id + secret', async () => {
		const calls: HttpCall[] = [];
		const staticData: IDataObject = {};
		const ctx = fakeHookContext({
			parameters: { events: ['screenshot.completed'] },
			staticData,
			calls,
			responses: [
				{ id: ENDPOINT_ID, url: WEBHOOK_URL, events: ['screenshot.completed'], enabled: true, secret: SECRET },
			],
		});

		const ok = await node.webhookMethods.default.create.call(ctx);
		expect(ok).toBe(true);
		expect(calls[0].options.method).toBe('POST');
		expect(calls[0].options.url).toBe('https://api.page-ops.com/api/v1/webhook-endpoints');
		expect((calls[0].options.body as IDataObject).url).toBe(WEBHOOK_URL);
		expect((calls[0].options.body as IDataObject).events).toEqual(['screenshot.completed']);
		expect(staticData.webhookId).toBe(ENDPOINT_ID);
		expect(staticData.webhookSecret).toBe(SECRET);
	});

	it('checkExists returns true when the endpoint exists, false otherwise', async () => {
		const staticData: IDataObject = { webhookId: ENDPOINT_ID, webhookSecret: SECRET };
		const ctx = fakeHookContext({
			parameters: { events: ['screenshot.completed'] },
			staticData,
			responses: [{ id: ENDPOINT_ID, url: WEBHOOK_URL, events: ['screenshot.completed'], enabled: true }],
		});
		expect(await node.webhookMethods.default.checkExists.call(ctx)).toBe(true);

		const ctx2 = fakeHookContext({
			parameters: {},
			staticData: {},
		});
		expect(await node.webhookMethods.default.checkExists.call(ctx2)).toBe(false);
	});

	it('delete removes the endpoint and clears static data', async () => {
		const calls: HttpCall[] = [];
		const staticData: IDataObject = { webhookId: ENDPOINT_ID, webhookSecret: SECRET };
		const ctx = fakeHookContext({
			parameters: {},
			staticData,
			calls,
			responses: [{ id: ENDPOINT_ID, url: WEBHOOK_URL }, {}],
		});

		const ok = await node.webhookMethods.default.delete.call(ctx);
		expect(ok).toBe(true);
		expect(calls[1].options.method).toBe('DELETE');
		expect(calls[1].options.url).toBe(
			`https://api.page-ops.com/api/v1/webhook-endpoints/${ENDPOINT_ID}`,
		);
		expect(staticData.webhookId).toBeUndefined();
		expect(staticData.webhookSecret).toBeUndefined();
	});
});

describe('Trigger lifecycle safety', () => {
	const node = new PageOpsTrigger();
	const endpoint = { id: ENDPOINT_ID, url: WEBHOOK_URL, events: ['screenshot.completed'], enabled: true };
	const failure = (statusCode: number) => () => Promise.reject(Object.assign(new Error(`HTTP ${statusCode}`), { statusCode }));

	it.each([401, 403, 500])('retains local data and rejects lookup failure %s', async (status) => {
		const staticData = { webhookId: ENDPOINT_ID, webhookSecret: SECRET };
		const calls: HttpCall[] = [];
		const ctx = fakeHookContext({ parameters: {}, staticData, calls, responses: [failure(status)] });
		await expect(node.webhookMethods.default.checkExists.call(ctx)).rejects.toThrow();
		expect(staticData.webhookId).toBe(ENDPOINT_ID);
		expect(calls).toHaveLength(1);
	});

	it.each([
		{ ...endpoint, url: 'https://other.example.com/webhook' },
		{ ...endpoint, events: ['screenshot.failed'] },
		{ ...endpoint, enabled: false },
	])('blocks activation on changed configuration %j', async (remote) => {
		const ctx = fakeHookContext({ parameters: { events: ['screenshot.completed'] },
			staticData: { webhookId: ENDPOINT_ID, webhookSecret: SECRET }, responses: [remote] });
		await expect(node.webhookMethods.default.checkExists.call(ctx)).rejects.toThrow('configuration changed');
	});

	it('blocks activation with a missing secret', async () => {
		const ctx = fakeHookContext({ parameters: { events: endpoint.events }, staticData: { webhookId: ENDPOINT_ID }, responses: [endpoint] });
		await expect(node.webhookMethods.default.checkExists.call(ctx)).rejects.toThrow('secret is missing');
	});

	it('clears confirmed missing endpoints and allows recreation', async () => {
		const staticData: IDataObject = { webhookId: ENDPOINT_ID, webhookSecret: SECRET };
		const ctx = fakeHookContext({ parameters: { events: endpoint.events }, staticData, responses: [failure(404), { ...endpoint, secret: SECRET }] });
		expect(await node.webhookMethods.default.checkExists.call(ctx)).toBe(false);
		expect(await node.webhookMethods.default.create.call(ctx)).toBe(true);
	});

	it('activates, deactivates and reactivates with a fresh secret', async () => {
		const staticData: IDataObject = {};
		const ctx = fakeHookContext({ parameters: { events: endpoint.events }, staticData,
			responses: [{ ...endpoint, secret: SECRET }, endpoint, endpoint, {}, { ...endpoint, secret: 'whsec_new' }] });
		await node.webhookMethods.default.create.call(ctx);
		expect(await node.webhookMethods.default.checkExists.call(ctx)).toBe(true);
		await node.webhookMethods.default.delete.call(ctx);
		expect(staticData.webhookId).toBeUndefined();
		await node.webhookMethods.default.create.call(ctx);
		expect(staticData.webhookSecret).toBe('whsec_new');
	});

	it('does not delete a foreign endpoint', async () => {
		const calls: HttpCall[] = [];
		const ctx = fakeHookContext({ parameters: {}, staticData: { webhookId: ENDPOINT_ID, webhookSecret: SECRET }, calls,
			responses: [{ ...endpoint, url: 'https://foreign.example.com/webhook' }] });
		await expect(node.webhookMethods.default.delete.call(ctx)).rejects.toThrow('ownership');
		expect(calls).toHaveLength(1);
	});

	it('retains ownership on failed deletion and confirms a later 404', async () => {
		const staticData: IDataObject = { webhookId: ENDPOINT_ID, webhookSecret: SECRET, webhookUrl: WEBHOOK_URL };
		const ctx = fakeHookContext({ parameters: {}, staticData, responses: [endpoint, failure(500), failure(404)] });
		await expect(node.webhookMethods.default.delete.call(ctx)).rejects.toThrow('deletion failed');
		expect(staticData.webhookId).toBe(ENDPOINT_ID);
		expect(await node.webhookMethods.default.delete.call(ctx)).toBe(true);
		expect(staticData.webhookId).toBeUndefined();
	});

	it('propagates network lookup failure without replacing or deleting anything', async () => {
		const staticData: IDataObject = { webhookId: ENDPOINT_ID, webhookSecret: SECRET };
		const calls: HttpCall[] = [];
		const ctx = fakeHookContext({ parameters: {}, staticData, calls,
			responses: [() => Promise.reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }))] });
		await expect(node.webhookMethods.default.delete.call(ctx)).rejects.toThrow('timeout');
		expect(staticData.webhookId).toBe(ENDPOINT_ID);
		expect(calls.map((call) => call.options.method)).toEqual(['GET']);
	});

	it('cleans up the recorded URL after callback change even if the secret is lost', async () => {
		const calls: HttpCall[] = [];
		const staticData: IDataObject = { webhookId: ENDPOINT_ID, webhookUrl: 'https://old.example.com/webhook' };
		const ctx = fakeHookContext({ parameters: {}, staticData, calls,
			responses: [{ ...endpoint, url: staticData.webhookUrl }, {}] });
		expect(await node.webhookMethods.default.delete.call(ctx)).toBe(true);
		expect(calls[1].options.method).toBe('DELETE');
	});

	it('blocks cleanup of legacy endpoint when both secret and ownership metadata are lost', async () => {
		const calls: HttpCall[] = [];
		const ctx = fakeHookContext({ parameters: {}, staticData: { webhookId: ENDPOINT_ID }, calls, responses: [endpoint] });
		await expect(node.webhookMethods.default.delete.call(ctx)).rejects.toThrow('ownership');
		expect(calls).toHaveLength(1);
	});

	it('retains a returned ID when creation omitted its secret', async () => {
		const staticData: IDataObject = {};
		const ctx = fakeHookContext({ parameters: { events: endpoint.events }, staticData, responses: [endpoint] });
		await expect(node.webhookMethods.default.create.call(ctx)).rejects.toThrow('may already have been processed');
		expect(staticData.webhookId).toBe(ENDPOINT_ID);
		expect(staticData.webhookUrl).toBe(WEBHOOK_URL);
	});

	it('refuses creation when cleanup is unresolved', async () => {
		const ctx = fakeHookContext({ parameters: {}, staticData: { webhookId: ENDPOINT_ID } });
		await expect(node.webhookMethods.default.create.call(ctx)).rejects.toThrow('already recorded');
	});

	it('never repeats ambiguous endpoint creation', async () => {
		const calls: HttpCall[] = [];
		const ctx = fakeHookContext({ parameters: { events: endpoint.events }, staticData: {}, calls, responses: [failure(504), { ...endpoint, secret: SECRET }] });
		await expect(node.webhookMethods.default.create.call(ctx)).rejects.toThrow('may already have been processed');
		expect(calls).toHaveLength(1);
	});
});

describe('PageOpsTrigger webhook handler', () => {
	const node = new PageOpsTrigger();
	const payload = { id: 'evt_1', type: 'screenshot.completed', data: { jobId: 'j1' } };

	it('accepts a correctly signed delivery and emits the payload', async () => {
		const body = JSON.stringify(payload);
		const ts = Math.floor(Date.now() / 1000);
		const ctx = fakeWebhookContext({
			parameters: { events: ['screenshot.completed'], verifySignature: true },
			staticData: { webhookId: ENDPOINT_ID, webhookSecret: SECRET },
			headers: {
				'x-pageops-event': 'screenshot.completed',
				'x-pageops-delivery': 'd1',
				'x-pageops-signature': signBody(SECRET, body, ts),
			},
			body: payload,
			rawBody: Buffer.from(body, 'utf8'),
		});

		const res = await node.webhook.call(ctx);
		expect(res.workflowData).toBeDefined();
		expect(res.workflowData![0][0].json.type).toBe('screenshot.completed');
		expect(res.workflowData![0][0].json.data).toEqual({ jobId: 'j1' });
		expect((res.workflowData![0][0].json.headers as IDataObject).delivery).toBe('d1');
	});

	it('rejects an invalid signature with HTTP 401', async () => {
		const response = { status: jest.fn().mockReturnThis(), json: jest.fn() };
		const ctx = fakeWebhookContext({
			parameters: { events: ['screenshot.completed'], verifySignature: true },
			staticData: { webhookId: ENDPOINT_ID, webhookSecret: SECRET },
			headers: { 'x-pageops-signature': 't=1,v1=deadbeef' },
			body: payload,
			response,
		});

		const res = await node.webhook.call(ctx);
		expect(response.status).toHaveBeenCalledWith(401);
		expect(response.json).toHaveBeenCalledWith({ error: 'invalid_signature' });
		expect(res.noWebhookResponse).toBe(true);
		expect(res.workflowData).toBeUndefined();
	});

	it('ignores events the node is not subscribed to', async () => {
		const ctx = fakeWebhookContext({
			parameters: { events: ['screenshot.completed'], verifySignature: false },
			staticData: {},
			headers: { 'x-pageops-event': 'screenshot.created' },
			body: payload,
		});

		const res = await node.webhook.call(ctx);
		expect(res.webhookResponse).toBe(200);
		expect(res.workflowData).toBeUndefined();
	});
});

describe('verifyWebhookSignature', () => {
	const body = '{"id":"evt_1"}';
	const ts = Math.floor(Date.now() / 1000);

	it('accepts a valid signature', () => {
		expect(verifyWebhookSignature(body, signBody(SECRET, body, ts), SECRET)).toBe(true);
	});

	it('rejects a wrong secret', () => {
		expect(verifyWebhookSignature(body, signBody('whsec_wrong', body, ts), SECRET)).toBe(false);
	});

	it('rejects a signature older than the tolerance', () => {
		const oldTs = ts - 400;
		expect(verifyWebhookSignature(body, signBody(SECRET, body, oldTs), SECRET)).toBe(false);
	});

	it('rejects malformed headers', () => {
		expect(verifyWebhookSignature(body, 'garbage', SECRET)).toBe(false);
		expect(verifyWebhookSignature(body, undefined, SECRET)).toBe(false);
	});
});

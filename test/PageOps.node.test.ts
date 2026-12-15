import {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	NodeOperationError,
} from 'n8n-workflow';
import { PageOps } from '../nodes/PageOps/PageOps.node';
import {
	assertValidGuid,
	assertValidUrl,
	buildScreenshotBody,
} from '../nodes/PageOps/GenericFunctions';

const GUID = '123e4567-e89b-42d3-a456-426614174000';

interface HttpCall {
	options: IHttpRequestOptions;
}

interface FakeContextOptions {
	parameters: Record<string, unknown>;
	items?: INodeExecutionData[];
	responses?: Array<IDataObject | (() => IDataObject | Promise<IDataObject>)>;
	continueOnFail?: boolean;
	calls?: HttpCall[];
}

function fakeContext(opts: FakeContextOptions): IExecuteFunctions {
	const calls = opts.calls ?? [];
	const responses = [...(opts.responses ?? [])];
	const ctx = {
		getInputData: () => opts.items ?? [{ json: {} }],
		getNodeParameter: (name: string, _index: number, fallback?: unknown) =>
			name in opts.parameters ? opts.parameters[name] : fallback,
		getCredentials: async () => ({
			apiKey: 'test-key',
			baseUrl: 'https://api.page-ops.com',
		}),
		getNode: () => ({ name: 'PageOps' }),
		continueOnFail: () => opts.continueOnFail ?? false,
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
	return ctx as unknown as IExecuteFunctions;
}

function makeHttpError(statusCode: number, body?: unknown): Error {
	const err = new Error(`HTTP ${statusCode}`) as Error & {
		statusCode: number;
		response: { body: unknown };
	};
	err.statusCode = statusCode;
	err.response = { body };
	return err;
}

describe('PageOps node', () => {
	const node = new PageOps();

	describe('captureWebsite', () => {
		it('creates a job and polls until completed', async () => {
			const calls: HttpCall[] = [];
			const ctx = fakeContext({
				parameters: {
					operation: 'captureWebsite',
					url: 'https://example.com',
					options: {},
					polling: { pollIntervalMs: 1, maxWaitMs: 5000 },
				},
				calls,
				responses: [
					{ jobId: GUID, status: 'pending' },
					{ jobId: GUID, status: 'processing' },
					{ jobId: GUID, status: 'completed', result: { url: 'https://cdn.page-ops.com/x.png' } },
				],
			});

			const [out] = await node.execute.call(ctx);
			expect(out).toHaveLength(1);
			expect(out[0].json.status).toBe('completed');
			expect(out[0].json.result).toEqual({ url: 'https://cdn.page-ops.com/x.png' });
			expect(calls[0].options.method).toBe('POST');
			expect(calls[0].options.url).toBe('https://api.page-ops.com/api/v1/screenshots');
			expect(calls[1].options.method).toBe('GET');
			expect(calls[1].options.url).toBe(
				`https://api.page-ops.com/api/v1/screenshots/${GUID}`,
			);
		});

		it('handles multiple input items', async () => {
			const ctx = fakeContext({
				parameters: {
					operation: 'captureWebsite',
					url: 'https://example.com',
					options: {},
					polling: { pollIntervalMs: 1, maxWaitMs: 5000 },
				},
				items: [{ json: {} }, { json: {} }],
				responses: [
					{ jobId: GUID, status: 'completed', result: { url: 'https://a/1.png' } },
					{ jobId: GUID, status: 'completed', result: { url: 'https://a/2.png' } },
				],
			});
			const [out] = await node.execute.call(ctx);
			expect(out).toHaveLength(2);
			expect(out[0].pairedItem).toEqual({ item: 0 });
			expect(out[1].pairedItem).toEqual({ item: 1 });
		});

		it('throws when the job fails', async () => {
			const ctx = fakeContext({
				parameters: {
					operation: 'captureWebsite',
					url: 'https://example.com',
					options: {},
					polling: { pollIntervalMs: 1, maxWaitMs: 5000 },
				},
				responses: [{ jobId: GUID, status: 'failed', errorMessage: 'navigation timeout' }],
			});
			await expect(node.execute.call(ctx)).rejects.toThrow('navigation timeout');
		});

		it('throws a polling timeout error mentioning the job id', async () => {
			const ctx = fakeContext({
				parameters: {
					operation: 'captureWebsite',
					url: 'https://example.com',
					options: {},
					polling: { pollIntervalMs: 1, maxWaitMs: 2 },
				},
				responses: [
					{ jobId: GUID, status: 'pending' },
					...Array.from({ length: 20 }, () => ({ jobId: GUID, status: 'processing' })),
				],
			});
			await expect(node.execute.call(ctx)).rejects.toThrow(/did not finish/);
		});
	});

	describe('captureElement', () => {
		it('sends the selector in the request body', async () => {
			const calls: HttpCall[] = [];
			const ctx = fakeContext({
				parameters: {
					operation: 'captureElement',
					url: 'https://example.com',
					selector: '#hero',
					options: {},
					polling: { pollIntervalMs: 1, maxWaitMs: 5000 },
				},
				calls,
				responses: [{ jobId: GUID, status: 'completed', result: { url: 'u' } }],
			});
			await node.execute.call(ctx);
			expect((calls[0].options.body as IDataObject).selector).toBe('#hero');
		});
	});

	describe('captureFullPage', () => {
		it('sets fullPage in the request body', async () => {
			const calls: HttpCall[] = [];
			const ctx = fakeContext({
				parameters: {
					operation: 'captureFullPage',
					url: 'https://example.com',
					options: { autoScroll: false },
					polling: { pollIntervalMs: 1, maxWaitMs: 5000 },
				},
				calls,
				responses: [{ jobId: GUID, status: 'completed', result: { url: 'u' } }],
			});
			await node.execute.call(ctx);
			const body = calls[0].options.body as IDataObject;
			expect(body.fullPage).toBe(true);
			expect(body.autoScroll).toBe(false);
		});
	});

	describe('createJob', () => {
		it('returns the created job without polling', async () => {
			const calls: HttpCall[] = [];
			const ctx = fakeContext({
				parameters: {
					operation: 'createJob',
					url: 'https://example.com',
					fullPage: false,
					selector: '',
					mode: 'async',
					jobOptions: {},
				},
				calls,
				responses: [{ jobId: GUID, status: 'pending' }],
			});
			const [out] = await node.execute.call(ctx);
			expect(out[0].json).toEqual({ jobId: GUID, status: 'pending' });
			expect(calls).toHaveLength(1);
		});

		it('sends sync mode parameters', async () => {
			const calls: HttpCall[] = [];
			const ctx = fakeContext({
				parameters: {
					operation: 'createJob',
					url: 'https://example.com',
					fullPage: false,
					selector: '',
					mode: 'sync',
					timeoutMs: 8000,
					jobOptions: {},
				},
				calls,
				responses: [{ jobId: GUID, status: 'completed', result: { url: 'u' } }],
			});
			const [out] = await node.execute.call(ctx);
			expect((calls[0].options.body as IDataObject).mode).toBe('sync');
			expect((calls[0].options.body as IDataObject).timeoutMs).toBe(8000);
			expect(out[0].json.status).toBe('completed');
		});
	});

	describe('getJob / waitForJob', () => {
		it('getJob returns the job status', async () => {
			const ctx = fakeContext({
				parameters: { operation: 'getJob', jobId: GUID },
				responses: [{ jobId: GUID, status: 'processing' }],
			});
			const [out] = await node.execute.call(ctx);
			expect(out[0].json.status).toBe('processing');
		});

		it('waitForJob polls until completed', async () => {
			const ctx = fakeContext({
				parameters: {
					operation: 'waitForJob',
					jobId: GUID,
					polling: { pollIntervalMs: 1, maxWaitMs: 5000 },
				},
				responses: [
					{ jobId: GUID, status: 'pending' },
					{ jobId: GUID, status: 'completed', result: { url: 'u' } },
				],
			});
			const [out] = await node.execute.call(ctx);
			expect(out[0].json.status).toBe('completed');
		});
	});

	describe('error handling', () => {
		it('preserves structured operation errors instead of wrapping them again', async () => {
			const ctx = fakeContext({
				parameters: { operation: 'getJob', jobId: GUID },
				responses: [() => Promise.reject(makeHttpError(400, { message: 'Invalid request field' }))],
			});
			await expect(node.execute.call(ctx)).rejects.toBeInstanceOf(NodeOperationError);
		});

		it('maps 401 to a friendly error without leaking the key', async () => {
			const ctx = fakeContext({
				parameters: { operation: 'getJob', jobId: GUID },
				responses: [() => Promise.reject(makeHttpError(401))],
			});
			await expect(node.execute.call(ctx)).rejects.toThrow('Authentication failed');
		});

		it('maps 429 and retries', async () => {
			const calls: HttpCall[] = [];
			const ctx = fakeContext({
				parameters: { operation: 'getJob', jobId: GUID },
				calls,
				responses: [
					() => Promise.reject(makeHttpError(429, { error: 'rate_limited' })),
					{ jobId: GUID, status: 'pending' },
				],
			});
			const [out] = await node.execute.call(ctx);
			expect(out[0].json.status).toBe('pending');
			expect(calls).toHaveLength(2);
		});

		it('maps 402 quota errors', async () => {
			const ctx = fakeContext({
				parameters: { operation: 'getJob', jobId: GUID },
				responses: [() => Promise.reject(makeHttpError(402, { error: 'quota_exceeded' }))],
			});
			await expect(node.execute.call(ctx)).rejects.toThrow('quota exceeded');
		});

		it('maps 503 queue_full errors', async () => {
			const ctx = fakeContext({
				parameters: { operation: 'getJob', jobId: GUID },
				responses: Array.from({ length: 4 }, () => () =>
					Promise.reject(makeHttpError(503, { error: 'queue_full' })),
				),
			});
			await expect(node.execute.call(ctx)).rejects.toThrow('queue is full');
		});

		it('continueOnFail returns error items instead of throwing', async () => {
			const ctx = fakeContext({
				parameters: { operation: 'getJob', jobId: GUID },
				continueOnFail: true,
				responses: [() => Promise.reject(makeHttpError(401))],
			});
			const [out] = await node.execute.call(ctx);
			expect(out[0].json.error).toMatch('Authentication failed');
		});
	});
});

describe('request safety and supported options', () => {
	it.each([408, 500, 502, 503, 504, 'ECONNRESET', 'ETIMEDOUT'])('does not repeat screenshot creation after %s', async (failure) => {
		const calls: HttpCall[] = [];
		const error = typeof failure === 'number' ? makeHttpError(failure)
			: Object.assign(new Error(failure), { code: failure });
		const ctx = fakeContext({
			parameters: { operation: 'createJob', url: 'https://example.com', mode: 'async', jobOptions: {} },
			calls,
			responses: [() => Promise.reject(error), { jobId: GUID, status: 'pending' }],
		});
		await expect(new PageOps().execute.call(ctx)).rejects.toThrow('may already have been processed');
		expect(calls).toHaveLength(1);
	});

	it.each(['ECONNRESET', 'ETIMEDOUT'])('retries safe GET queries after %s', async (code) => {
		const calls: HttpCall[] = [];
		const ctx = fakeContext({ parameters: { operation: 'getJob', jobId: GUID }, calls,
			responses: [() => Promise.reject(Object.assign(new Error(code), { code })), { jobId: GUID, status: 'completed' }] });
		await new PageOps().execute.call(ctx);
		expect(calls).toHaveLength(2);
	});

	it.each(['captureWebsite', 'createJob'])('maps cookies and ignores retired fields during %s execution', async (operation) => {
		const cookie = { name: 'sid', value: 'test', secure: true, httpOnly: true, sameSite: 'none', expires: 1893456000 };
		const options = { cookies: { cookie: [cookie] }, proxy: 'http://ignored.invalid', trace: true, har: true, returnDom: true, returnNetwork: true, priority: 10 };
		const calls: HttpCall[] = [];
		const ctx = fakeContext({ parameters: { operation, url: 'https://example.com', options, jobOptions: options, mode: 'async' }, calls,
			responses: [{ jobId: GUID, status: 'completed' }] });
		await new PageOps().execute.call(ctx);
		expect(calls[0].options.body).toEqual({ url: 'https://example.com', cookies: [cookie] });
	});

	it('does not cancel or recreate a job after Capture wait timeout', async () => {
		const calls: HttpCall[] = [];
		const ctx = fakeContext({ parameters: { operation: 'captureWebsite', url: 'https://example.com', polling: { pollIntervalMs: 100, maxWaitMs: 1 } }, calls,
			responses: [{ jobId: GUID, status: 'pending' }, { jobId: GUID, status: 'processing' }] });
		await expect(new PageOps().execute.call(ctx)).rejects.toThrow(GUID);
		expect(calls.map((call) => call.options.method)).toEqual(['POST', 'GET']);
	});

	it('drops retired options from old workflows', () => {
		const removed = { proxy: 'http://proxy.invalid', trace: true, har: true, returnDom: true, returnNetwork: true, priority: 9 };
		expect(buildScreenshotBody('https://example.com', false, undefined, removed)).toEqual({ url: 'https://example.com' });
		const properties = JSON.stringify(new PageOps().description.properties);
		for (const key of Object.keys(removed)) expect(properties).not.toContain(`"name":"${key}"`);
	});

	it('exposes cookie security and expiry fields for both creation paths', () => {
		const properties = new PageOps().description.properties;
		for (const name of ['options', 'jobOptions']) {
			const collection = properties.find((property) => property.name === name)!;
			const cookies = (collection.options as Array<{ name: string; options?: Array<{ values: Array<{ name: string }> }> }>).find((option) => option.name === 'cookies')!;
			expect(cookies.options![0].values.map((value) => value.name)).toEqual(['domain', 'expires', 'httpOnly', 'name', 'path', 'sameSite', 'secure', 'value']);
		}
		expect(properties.find((property) => property.name === 'mode')?.displayOptions?.show?.operation).toEqual(['createJob']);
	});

	it('maps all cookie fields preserving false, zero and empty cookie values', () => {
		const cookie = { name: 'sid', value: '', domain: '.example.com', path: '/', secure: true, httpOnly: false, sameSite: 'none', expires: 0 };
		expect(buildScreenshotBody('https://example.com', false, undefined, { cookies: { cookie: [cookie] } }).cookies).toEqual([cookie]);
		expect(() => buildScreenshotBody('https://example.com', false, undefined, { cookies: { cookie: [{ ...cookie, secure: false }] } })).toThrow('require Secure=true');
	});

	it('returns a sync processing response without client polling', async () => {
		const calls: HttpCall[] = [];
		const ctx = fakeContext({ parameters: { operation: 'createJob', url: 'https://example.com', mode: 'sync', timeoutMs: 8000 }, calls,
			responses: [{ jobId: GUID, status: 'processing' }] });
		const [out] = await new PageOps().execute.call(ctx);
		expect(out[0].json.status).toBe('processing');
		expect(calls).toHaveLength(1);
	});
});

describe('helpers', () => {
	it('buildScreenshotBody maps options to API fields', () => {
		const body = buildScreenshotBody('https://example.com', true, undefined, {
			waitUntil: 'networkidle',
			delayMs: 500,
			viewportWidth: 1440,
			viewportHeight: 900,
			locale: 'de-DE',
			headers: { header: [{ name: 'X-Test', value: '1' }] },
			cookies: { cookie: [{ name: 'sid', value: 'abc', domain: '.example.com' }] },
		});
		expect(body).toMatchObject({
			url: 'https://example.com',
			fullPage: true,
			waitUntil: 'networkidle',
			delayMs: 500,
			viewport: { width: 1440, height: 900 },
			locale: 'de-DE',
			headers: { 'X-Test': '1' },
			cookies: [{ name: 'sid', value: 'abc', domain: '.example.com' }],
		});
	});

	it('buildScreenshotBody omits empty values', () => {
		const body = buildScreenshotBody('https://example.com', false, undefined, {
			device: '',
			locale: '',
		});
		expect(body).not.toHaveProperty('device');
		expect(body).not.toHaveProperty('locale');
		expect(body).not.toHaveProperty('fullPage');
	});

	it('assertValidUrl rejects invalid and non-http URLs', () => {
		const ctx = { getNode: () => ({ name: 'x' }) } as unknown as IExecuteFunctions;
		expect(() => assertValidUrl(ctx, 'not a url')).toThrow('not a valid URL');
		expect(() => assertValidUrl(ctx, 'ftp://x.com')).toThrow('Only http://');
		expect(() => assertValidUrl(ctx, 'https://x.com')).not.toThrow();
	});

	it('assertValidGuid rejects malformed ids', () => {
		const ctx = { getNode: () => ({ name: 'x' }) } as unknown as IExecuteFunctions;
		expect(() => assertValidGuid(ctx, 'abc')).toThrow('not a valid');
		expect(() => assertValidGuid(ctx, GUID)).not.toThrow();
	});
});

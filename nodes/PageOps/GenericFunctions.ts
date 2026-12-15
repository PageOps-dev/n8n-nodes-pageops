import crypto from 'node:crypto';

import {
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	IDataObject,
	NodeOperationError,
	sleep,
} from 'n8n-workflow';

const RETRYABLE_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);

/**
 * Perform an authenticated request against the PageOps API.
 * Retries transient failures (408, 429, 5xx) with exponential backoff.
 */
export async function pageOpsApiRequest(
	this: IExecuteFunctions | IHookFunctions,
	method: IHttpRequestMethods,
	path: string,
	body?: IDataObject,
	retries = 3,
): Promise<IDataObject> {
	const credentials = (await this.getCredentials('pageOpsApi')) as {
		baseUrl?: string;
	};
	const baseUrl = (credentials.baseUrl || 'https://api.page-ops.com').replace(/\/+$/, '');

	const options: IHttpRequestOptions = {
		method,
		url: `${baseUrl}${path}`,
		body,
		json: true,
		timeout: 30000,
	};

	let lastError: unknown;
	for (let attempt = 0; attempt <= retries; attempt++) {
		try {
			const response = await this.helpers.httpRequestWithAuthentication.call(
				this,
				'pageOpsApi',
				options,
			);
			return response as IDataObject;
		} catch (error) {
			lastError = error;
			const statusCode = getHttpStatus(error);
			const transient = RETRYABLE_STATUS_CODES.has(statusCode)
				|| ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN'].includes((error as { code?: string }).code ?? '');
			const retryable = method === 'GET' && transient;
			if (!retryable || attempt === retries) {
				if (method === 'POST' && (!statusCode || statusCode === 408 || statusCode >= 500)) {
					throw new NodeOperationError(this.getNode(),
						'The request may already have been processed by the server. It was not automatically retried.', {
							description: `HTTP status: ${statusCode || 'unavailable'}. Check PageOps jobs or webhook endpoints before submitting again. Do not blindly retry this node; creation requests are not idempotent.`,
						});
				}
				throw toFriendlyError(this, error);
			}
			const retryAfter = getRetryAfterMs(error);
			await sleep(retryAfter ?? 500 * Math.pow(2, attempt));
		}
	}
	throw toFriendlyError(this, lastError);
}

export function getHttpStatus(error: unknown): number {
	const err = error as { statusCode?: number; httpCode?: string; response?: { status?: number; statusCode?: number } };
	return Number(err.statusCode ?? err.httpCode ?? err.response?.statusCode ?? err.response?.status) || 0;
}

function getRetryAfterMs(error: unknown): number | undefined {
	const headers = (error as { response?: { headers?: Record<string, string> } }).response?.headers;
	const value = headers?.['retry-after'] ?? headers?.['Retry-After'];
	if (!value) return undefined;
	const seconds = Number(value);
	return Number.isFinite(seconds) ? Math.min(seconds * 1000, 30000) : undefined;
}

function toFriendlyError(
	context: IExecuteFunctions | IHookFunctions,
	error: unknown,
): Error {
	const err = error as {
		statusCode?: number;
		message?: string;
		response?: { body?: unknown };
		cause?: { body?: unknown };
		description?: string;
	};

	const statusCode = getHttpStatus(error);
	const body = (err.response?.body ?? err.cause?.body) as
		| { error?: string; message?: string }
		| undefined;
	const apiError = body?.error;
	const apiMessage = body?.message;

	let message: string;
	switch (statusCode) {
		case 400:
			message = apiMessage
				? `Bad request: ${apiMessage}`
				: 'Bad request. Check that the URL and all parameters are valid.';
			break;
		case 401:
			message =
				'Authentication failed. Check that your PageOps API key is correct and has not been revoked.';
			break;
		case 402:
			message =
				'PageOps quota exceeded. Your workspace has used up its screenshot allowance for the current billing period.';
			break;
		case 404:
			message = 'Not found. The requested PageOps resource does not exist or belongs to a different workspace.';
			break;
		case 429:
			message =
				'PageOps rate limit reached. Slow down your workflow or reduce the number of parallel items.';
			break;
		case 503:
			message = apiError === 'queue_full'
				? 'PageOps queue is full. The system is busy — retry later.'
				: 'PageOps service is temporarily unavailable. Retry later.';
			break;
		default:
			message = apiMessage || err.message || `PageOps API request failed (HTTP ${statusCode ?? 'unknown'})`;
	}

	// Never leak the API key into error output.
	const safe = message.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]');
	return Object.assign(new NodeOperationError(context.getNode(), safe, {
		description: apiError ? `API error code: ${apiError}` : undefined,
	}), { statusCode });
}

export interface ScreenshotJobStatusResponse {
	jobId: string;
	status: 'pending' | 'processing' | 'completed' | 'failed' | 'expired' | string;
	result?: { url?: string; truncated?: boolean; maxHeight?: number };
	errorMessage?: string;
}

const TERMINAL_STATUSES = new Set(['completed', 'failed', 'expired']);

/**
 * Poll a screenshot job until it reaches a terminal status or the deadline hits.
 */
export async function waitForScreenshotJob(
	context: IExecuteFunctions,
	jobId: string,
	pollIntervalMs: number,
	maxWaitMs: number,
): Promise<ScreenshotJobStatusResponse> {
	const started = Date.now();
	for (;;) {
		const job = (await pageOpsApiRequest.call(
			context,
			'GET',
			`/api/v1/screenshots/${jobId}`,
		)) as unknown as ScreenshotJobStatusResponse;

		if (TERMINAL_STATUSES.has(job.status)) {
			return job;
		}

		if (Date.now() - started + pollIntervalMs > maxWaitMs) {
			throw new NodeOperationError(
				context.getNode(),
				`Screenshot job ${jobId} did not finish within ${maxWaitMs} ms ` +
					`(last status: "${job.status}"). The job is still running — you can poll it later with the "Get Job" operation.`,
			);
		}
		await sleep(pollIntervalMs);
	}
}

export function buildScreenshotBody(
	url: string,
	fullPage: boolean,
	selector: string | undefined,
	options: IDataObject,
): IDataObject {
	const body: IDataObject = { url };

	if (fullPage) body.fullPage = true;
	if (selector) body.selector = selector;

	if (options.mode === 'sync') {
		body.mode = 'sync';
		body.timeoutMs = options.timeoutMs as number;
	}

	if (options.viewportWidth || options.viewportHeight) {
		body.viewport = {
			width: (options.viewportWidth as number) || 1280,
			height: (options.viewportHeight as number) || 720,
		};
	}

	const passthroughKeys = [
		'format',
		'autoScroll',
		'waitUntil',
		'delayMs',
		'javascript',
		'css',
		'device',
		'colorScheme',
		'locale',
		'timezoneId',
		'deviceScaleFactor',
	] as const;

	for (const key of passthroughKeys) {
		const value = options[key];
		if (value !== undefined && value !== '' && value !== null) {
			body[key] = value;
		}
	}

	const headerEntries = (options.headers as IDataObject | undefined)?.header as
		| Array<{ name: string; value: string }>
		| undefined;
	if (headerEntries?.length) {
		const headers: IDataObject = {};
		for (const h of headerEntries) {
			if (h.name) headers[h.name] = h.value;
		}
		if (Object.keys(headers).length) body.headers = headers;
	}

	const cookieEntries = (options.cookies as IDataObject | undefined)?.cookie as
		| Array<IDataObject>
		| undefined;
	if (cookieEntries?.length) {
		body.cookies = cookieEntries.filter((c) => c.name).map((cookie) => {
			const mapped: IDataObject = {};
			for (const key of ['name', 'value', 'domain', 'path', 'secure', 'httpOnly', 'sameSite', 'expires']) {
				if (cookie[key] !== undefined && cookie[key] !== null && (cookie[key] !== '' || key === 'value')) mapped[key] = cookie[key];
			}
			if (String(mapped.sameSite).toLowerCase() === 'none' && mapped.secure !== true) {
				throw new Error('Cookies with SameSite=None require Secure=true.');
			}
			return mapped;
		});
	}

	return body;
}

export function assertValidUrl(context: IExecuteFunctions, url: string): void {
	if (!url || !url.trim()) {
		throw new NodeOperationError(context.getNode(), 'URL is required.');
	}
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new NodeOperationError(
			context.getNode(),
			`"${url}" is not a valid URL. Include the scheme, e.g. https://example.com.`,
		);
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		throw new NodeOperationError(
			context.getNode(),
			`Only http:// and https:// URLs are supported, got "${parsed.protocol}//".`,
		);
	}
}

const DEFAULT_SIGNATURE_TOLERANCE_SECONDS = 300;

/**
 * Verify the X-PageOps-Signature header of an incoming webhook delivery.
 * Header format: "t={unixSeconds},v1={hmacSha256Hex}", signature is
 * HMAC-SHA256 over "{t}.{rawBody}" keyed by the endpoint secret (whsec_...).
 */
export function verifyWebhookSignature(
	rawBody: Buffer | string,
	signatureHeader: string | undefined,
	secret: string | undefined,
	toleranceSeconds = DEFAULT_SIGNATURE_TOLERANCE_SECONDS,
): boolean {
	if (!rawBody || !signatureHeader || !secret) {
		return false;
	}

	let timestamp = NaN;
	let signature = '';
	for (const part of signatureHeader.split(',')) {
		const idx = part.indexOf('=');
		if (idx === -1) continue;
		const key = part.slice(0, idx);
		const value = part.slice(idx + 1);
		if (key === 't') timestamp = Number(value);
		else if (key === 'v1') signature = value;
	}

	if (!Number.isFinite(timestamp) || !timestamp || !signature) {
		return false;
	}

	const age = Math.abs(Math.floor(Date.now() / 1000) - timestamp);
	if (age > toleranceSeconds) {
		return false;
	}

	const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8');
	const expected = crypto
		.createHmac('sha256', Buffer.from(secret, 'utf8'))
		.update(`${timestamp}.`)
		.update(body)
		.digest();

	let actual: Buffer;
	try {
		actual = Buffer.from(signature, 'hex');
	} catch {
		return false;
	}

	return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export function assertValidGuid(context: IExecuteFunctions, jobId: string): void {
	if (!/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(jobId)) {
		throw new NodeOperationError(
			context.getNode(),
			`"${jobId}" is not a valid screenshot job ID (expected a GUID returned by a create/capture operation).`,
		);
	}
}

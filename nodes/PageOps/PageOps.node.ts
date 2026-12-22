import {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IDataObject,
	JsonObject,
	NodeApiError,
	NodeConnectionTypes,
	NodeOperationError,
} from 'n8n-workflow';

import {
	assertValidGuid,
	assertValidUrl,
	buildScreenshotBody,
	pageOpsApiRequest,
	waitForScreenshotJob,
} from './GenericFunctions';

const captureOperations = ['captureWebsite', 'captureFullPage', 'captureElement'];
const jobOperations = ['getJob', 'waitForJob'];

const captureNotice =
	'Creates a screenshot job and automatically polls until the screenshot is ready.';

const screenshotOptions: INodeTypeDescription['properties'] = [
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: { operation: captureOperations } },
		options: [
			{
				displayName: 'Auto Scroll',
				name: 'autoScroll',
				type: 'boolean',
				default: true,
				description:
					'Whether to scroll through the page before capturing (full page only). Triggers lazy-loaded content.',
			},
			{
				displayName: 'Color Scheme',
				name: 'colorScheme',
				type: 'options',
				options: [
					{ name: 'Default', value: '' },
					{ name: 'Dark', value: 'dark' },
					{ name: 'Light', value: 'light' },
					{ name: 'No Preference', value: 'no-preference' },
				],
				default: '',
				description: 'Emulated prefers-color-scheme of the browser',
			},
			{
				displayName: 'Cookies',
				name: 'cookies',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				default: {},
				placeholder: 'Add Cookie',
				options: [
					{
						name: 'cookie',
						displayName: 'Cookie',
						values: [
							{
								displayName: 'Domain', name: 'domain', type: 'string', default: '',
								description: 'Cookie domain, e.g. .example.com',
							},
							{
								displayName: 'Expires', name: 'expires', type: 'number', default: 0,
								typeOptions: { minValue: 0, numberPrecision: 0 },
								description: 'Expiry as Unix seconds (not milliseconds). 0 means a session cookie.',
							},
							{
								displayName: 'HTTP Only', name: 'httpOnly', type: 'boolean', default: false,
								description: 'Whether to prevent page JavaScript from reading this cookie',
							},
							{
								displayName: 'Name', name: 'name', type: 'string', default: '', required: true,
							},
							{
								displayName: 'Path', name: 'path', type: 'string', default: '',
							},
							{
								displayName: 'Same Site', name: 'sameSite', type: 'options', default: '',
								options: [
									{ name: 'Default', value: '' },
									{ name: 'Lax', value: 'lax' },
									{ name: 'None', value: 'none' },
									{ name: 'Strict', value: 'strict' },
								],
								description: 'Cross-site cookie policy. None requires Secure to be enabled.',
							},
							{
								displayName: 'Secure', name: 'secure', type: 'boolean', default: false,
								description: 'Whether to send this cookie only over HTTPS. Required for SameSite=None.',
							},
							{
								displayName: 'Value', name: 'value', type: 'string', default: '', required: true,
							},
						],
					},
				],
				description: 'Cookies to inject into the browser before capturing',
			},
			{
				displayName: 'Custom CSS',
				name: 'css',
				type: 'string',
				typeOptions: { rows: 3 },
				default: '',
				description: 'CSS code injected into the page before capturing',
			},
			{
				displayName: 'Custom JavaScript',
				name: 'javascript',
				type: 'string',
				typeOptions: { rows: 3 },
				default: '',
				description: 'JavaScript executed on the page before capturing',
			},
			{
				displayName: 'Delay (Ms)',
				name: 'delayMs',
				type: 'number',
				default: 0,
				description:
					'Extra delay in milliseconds after the page reaches the Wait Until state',
			},
			{
				displayName: 'Device',
				name: 'device',
				type: 'options',
				options: [
					{ name: 'Default', value: '' },
					{ name: 'Desktop', value: 'desktop' },
					{ name: 'iPad', value: 'ipad' },
					{ name: 'iPhone', value: 'iphone' },
					{ name: 'Pixel', value: 'pixel' },
				],
				default: '',
				description: 'Device preset used to emulate viewport, user agent and pixel density',
			},
			{
				displayName: 'Device Scale Factor',
				name: 'deviceScaleFactor',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 2 },
				default: 1,
				description:
					'Pixel density (1–2). 2 roughly quadruples the number of pixels. Overrides the device preset.',
			},
			{
				displayName: 'Extra Headers',
				name: 'headers',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				default: {},
				placeholder: 'Add Header',
				options: [
					{
						name: 'header',
						displayName: 'Header',
						values: [
							{
								displayName: 'Name',
								name: 'name',
								type: 'string',
								default: '',
								required: true,
							},
							{
								displayName: 'Value',
								name: 'value',
								type: 'string',
								default: '',
								required: true,
							},
						],
					},
				],
				description: 'Extra HTTP headers sent when loading the page',
			},
			{
				displayName: 'Format',
				name: 'format',
				type: 'options',
				options: [{ name: 'PNG', value: 'png' }],
				default: 'png',
				description: 'Image format. Currently only PNG is supported by the API.',
			},
			{
				displayName: 'Locale',
				name: 'locale',
				type: 'string',
				default: '',
				placeholder: 'en-US',
				description: 'Browser locale, e.g. en-US or de-DE',
			},
			{
				displayName: 'Timezone',
				name: 'timezoneId',
				type: 'string',
				default: '',
				placeholder: 'Europe/Berlin',
				description: 'IANA timezone ID emulated in the browser, e.g. Europe/Berlin',
			},
			{
				displayName: 'Viewport Height',
				name: 'viewportHeight',
				type: 'number',
				default: 720,
				description: 'Browser viewport height in pixels',
			},
			{
				displayName: 'Viewport Width',
				name: 'viewportWidth',
				type: 'number',
				default: 1280,
				description: 'Browser viewport width in pixels',
			},
			{
				displayName: 'Wait Until',
				name: 'waitUntil',
				type: 'options',
				options: [
					{ name: 'DOM Content Loaded', value: 'domcontentloaded' },
					{ name: 'Load', value: 'load' },
					{ name: 'Network Idle', value: 'networkidle' },
					{ name: 'Commit', value: 'commit' },
				],
				default: 'domcontentloaded',
				description: 'When the page is considered loaded before capturing',
			},
		],
	},
	{
		displayName: 'Polling',
		name: 'polling',
		type: 'collection',
		placeholder: 'Add Polling Option',
		default: {},
		displayOptions: {
			show: { operation: [...captureOperations, 'waitForJob'] },
		},
		options: [
			{
				displayName: 'Max Wait Time (Ms)',
				name: 'maxWaitMs',
				type: 'number',
				default: 60000,
				description:
					'Maximum time in milliseconds to wait for the screenshot. If exceeded, the job keeps running and can be fetched later with "Get Job".',
			},
			{
				displayName: 'Poll Interval (Ms)',
				name: 'pollIntervalMs',
				type: 'number',
				default: 2000,
				description: 'Interval in milliseconds between job status checks',
			},
		],
	},
];

export class PageOps implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PageOps',
		name: 'pageOps',
		icon: { light: 'file:pageops.png', dark: 'file:pageops.dark.png' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"]}}',
		description:
			'Capture website screenshots, manage screenshot jobs, and trigger workflows on PageOps screenshot events.',
		codex: {
			categories: ['Development'],
			subcategories: { Development: ['APIs'] },
			alias: [
				'screenshot',
				'screenshots',
				'website screenshot',
				'web screenshot',
				'webpage',
				'capture',
				'page capture',
				'snapshot',
				'url to image',
				'html to image',
				'puppeteer',
				'playwright',
				'headless',
				'headless browser',
				'chrome',
				'full page',
				'viewport',
			],
			resources: {
				primaryDocumentation: [
					{ url: 'https://app.page-ops.com/en-US/docs/n8n?utm_source=n8n&utm_medium=node' },
				],
				credentialDocumentation: [
					{ url: 'https://app.page-ops.com/en-US/docs/n8n?utm_source=n8n&utm_medium=credentials' },
				],
			},
		},
		usableAsTool: true,
		defaults: { name: 'PageOps' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'pageOpsApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Screenshot',
						value: 'screenshot',
					},
					{
						name: 'Job',
						value: 'job',
					},
				],
				default: 'screenshot',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['screenshot'] } },
				options: [
					{
						name: 'Capture CSS Element',
						value: 'captureElement',
						description: `${captureNotice} Captures only the element matching a CSS selector`,
						action: 'Capture a CSS element screenshot',
					},
					{
						name: 'Capture Full Page',
						value: 'captureFullPage',
						description: `${captureNotice} Captures the entire scrollable page`,
						action: 'Capture a full page screenshot',
					},
					{
						name: 'Capture Website',
						value: 'captureWebsite',
						description: `${captureNotice} Captures the visible viewport`,
						action: 'Capture a website screenshot',
					},
				],
				default: 'captureWebsite',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['job'] } },
				options: [
					{
						name: 'Create',
						value: 'createJob',
						description:
							'Create a screenshot job using API Async or Sync mode and return the API response without client polling',
						action: 'Create a screenshot job',
					},
					{
						name: 'Get',
						value: 'getJob',
						description:
							'Get the status of a screenshot job, including the screenshot URL once completed',
						action: 'Get a screenshot job',
					},
					{
						name: 'Wait',
						value: 'waitForJob',
						description:
							'Poll a screenshot job until it completes, fails, expires, or a timeout is reached',
						action: 'Wait for a screenshot job',
					},
				],
				default: 'createJob',
			},
			{
				displayName: 'URL',
				name: 'url',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'https://example.com',
				displayOptions: { show: { operation: captureOperations } },
				description: 'URL of the page to capture. Must include http:// or https://.',
			},
			{
				displayName: 'CSS Selector',
				name: 'selector',
				type: 'string',
				required: true,
				default: '',
				placeholder: '#main-content',
				displayOptions: { show: { operation: ['captureElement'] } },
				description: 'CSS selector of the element to capture, e.g. #main-content or .card',
			},
			{
				displayName: 'URL',
				name: 'url',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'https://example.com',
				displayOptions: { show: { operation: ['createJob'] } },
				description: 'URL of the page to capture. Must include http:// or https://.',
			},
			{
				displayName: 'Mode',
				name: 'mode',
				type: 'options',
				options: [
					{
						name: 'Async (Recommended)',
						value: 'async',
						description: 'Return the job ID immediately; fetch the result later with "Get Job" or "Wait for Job"',
					},
					{
						name: 'Sync',
						value: 'sync',
						description:
							'Wait server-side for the result. Only honored when Timeout is under 10 seconds and Full Page is off.',
					},
				],
				default: 'async',
				displayOptions: { show: { operation: ['createJob'] } },
			},
			{
				displayName: 'Job ID',
				name: 'jobId',
				type: 'string',
				required: true,
				default: '',
				placeholder: '={{$json["jobId"]}}',
				displayOptions: { show: { operation: jobOperations } },
				description: 'ID of the screenshot job, returned by a create or capture operation',
			},
			...screenshotOptions,
			{
				displayName: 'Job Options',
				name: 'jobOptions',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: { show: { operation: ['createJob'] } },
				options: [
					{
						displayName: 'Full Page',
						name: 'fullPage',
						type: 'boolean',
						default: false,
						description:
							'Whether to capture the entire scrollable page instead of only the viewport',
					},
					{
						displayName: 'CSS Selector',
						name: 'selector',
						type: 'string',
						default: '',
						placeholder: '#main-content',
						description: 'Optional CSS selector to capture only a specific element',
					},
					{
						displayName: 'Sync Timeout (Ms)',
						name: 'timeoutMs',
						type: 'number',
						default: 8000,
						typeOptions: { minValue: 1, maxValue: 9999 },
						description:
							'Maximum server-side wait in milliseconds. Only used in Sync mode; must be between 1 and 9999.',
					},
					...(screenshotOptions[0].options ?? []),
				],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const operation = this.getNodeParameter('operation', 0) as string;

		for (let i = 0; i < items.length; i++) {
			try {
				let result: IDataObject;

				if (operation === 'getJob' || operation === 'waitForJob') {
					const jobId = (this.getNodeParameter('jobId', i) as string).trim();
					assertValidGuid(this, jobId);

					if (operation === 'getJob') {
						result = (await pageOpsApiRequest.call(
							this,
							'GET',
							`/api/v1/screenshots/${jobId}`,
						)) as IDataObject;
					} else {
						const polling = this.getNodeParameter('polling', i, {}) as IDataObject;
						result = (await waitForScreenshotJob(
							this,
							jobId,
							(polling.pollIntervalMs as number) || 2000,
							(polling.maxWaitMs as number) || 60000,
						)) as unknown as IDataObject;
					}
				} else {
					const url = (this.getNodeParameter('url', i) as string).trim();
					assertValidUrl(this, url);

					let fullPage = false;
					let selector: string | undefined;
					let options: IDataObject;

					if (operation === 'createJob') {
						options = { ...(this.getNodeParameter('jobOptions', i, {}) as IDataObject) };
						fullPage = (options.fullPage as boolean) ?? false;
						selector = (options.selector as string) || undefined;
						delete options.fullPage;
						delete options.selector;
						options.mode = this.getNodeParameter('mode', i) as string;
					} else {
						fullPage = operation === 'captureFullPage';
						if (operation === 'captureElement') {
							selector = (this.getNodeParameter('selector', i) as string).trim();
							if (!selector) {
								throw new NodeOperationError(
									this.getNode(),
									'CSS Selector is required for the "Capture CSS Element" operation.',
								);
							}
						}
						options = this.getNodeParameter('options', i, {}) as IDataObject;
					}

					const body = buildScreenshotBody(url, fullPage, selector, options);
					const created = (await pageOpsApiRequest.call(
						this,
						'POST',
						'/api/v1/screenshots',
						body,
					)) as IDataObject;

					if (operation === 'createJob') {
						result = created;
					} else if (
						created.status === 'completed' ||
						created.status === 'failed' ||
						created.status === 'expired'
					) {
						result = created;
					} else {
						const polling = this.getNodeParameter('polling', i, {}) as IDataObject;
						const job = await waitForScreenshotJob(
							this,
							created.jobId as string,
							(polling.pollIntervalMs as number) || 2000,
							(polling.maxWaitMs as number) || 60000,
						);
						result = { ...job } as IDataObject;
						if (created.warning) result.warning = created.warning;
					}

				}

				if (operation === 'waitForJob' || captureOperations.includes(operation)) {
					if (result.status === 'failed') {
						throw new NodeOperationError(
							this.getNode(),
							`Screenshot job ${result.jobId} failed: ${result.errorMessage || 'unknown error'}`,
							{ itemIndex: i },
						);
					}
					if (result.status === 'expired') {
						throw new NodeOperationError(
							this.getNode(),
							`Screenshot job ${result.jobId} expired before it was processed.`,
							{ itemIndex: i },
						);
					}
				}

				returnData.push({ json: result, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				if (error instanceof NodeOperationError) {
					throw new NodeOperationError(this.getNode(), error, {
						itemIndex: i,
						description: error.description ?? undefined,
					});
				}
				throw new NodeApiError(this.getNode(), error as JsonObject, {
					itemIndex: i,
					message: error instanceof NodeApiError ? error.message : undefined,
				});
			}
		}

		return [returnData];
	}
}

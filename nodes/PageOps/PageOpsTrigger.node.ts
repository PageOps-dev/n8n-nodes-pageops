import {
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
	IDataObject,
	NodeConnectionTypes,
	NodeOperationError,
} from 'n8n-workflow';

import { getHttpStatus, pageOpsApiRequest, verifyWebhookSignature } from './GenericFunctions';

const WEBHOOK_EVENTS = [
	{ name: 'Screenshot Created', value: 'screenshot.created' },
	{ name: 'Screenshot Completed', value: 'screenshot.completed' },
	{ name: 'Screenshot Failed', value: 'screenshot.failed' },
];

interface IWebhookEndpointResponse {
	id: string;
	url: string;
	events: string[];
	enabled: boolean;
	secret?: string;
}

function sameEvents(actual: string[], expected: string[]): boolean {
	return Array.isArray(actual) && actual.length === expected.length
		&& [...actual].sort().every((event, index) => event === [...expected].sort()[index]);
}

function clearEndpoint(data: IDataObject): void {
	for (const key of ['webhookId', 'webhookSecret', 'webhookUrl', 'webhookEvents']) delete data[key];
}

async function getEndpoint(context: IHookFunctions, id: string): Promise<IWebhookEndpointResponse | undefined> {
	try {
		return await pageOpsApiRequest.call(context, 'GET', `/api/v1/webhook-endpoints/${id}`, undefined, 0) as unknown as IWebhookEndpointResponse;
	} catch (error) {
		if (getHttpStatus(error) === 404) return undefined;
		throw new NodeOperationError(context.getNode(), error as Error, {
			description: 'Endpoint lookup failed, not confirmed missing. No replacement was created and local data was retained. Check connectivity and credentials before retrying.',
		});
	}
}

export class PageOpsTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PageOps Trigger',
		name: 'pageOpsTrigger',
		icon: { light: 'file:pageops.png', dark: 'file:pageops.dark.png' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description:
			'Capture website screenshots, manage screenshot jobs, and trigger workflows on PageOps screenshot events.',
		codex: {
			categories: ['Development'],
			subcategories: { Development: ['APIs'] },
			alias: [
				'screenshot',
				'screenshots',
				'webhook',
				'event',
				'notification',
				'screenshot completed',
				'screenshot failed',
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
		defaults: { name: 'PageOps Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'pageOpsApi', required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName:
					'This n8n instance must be reachable from the internet over HTTPS. When the workflow is activated, a webhook endpoint is registered automatically in your PageOps workspace; it is removed again when the workflow is deactivated.',
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				default: ['screenshot.completed'],
				options: WEBHOOK_EVENTS,
				description: 'The PageOps screenshot events to subscribe to',
			},
			{
				displayName: 'Verify Signature',
				name: 'verifySignature',
				type: 'boolean',
				required: true,
				default: true,
				description:
					'Whether to verify the X-PageOps-Signature header of incoming requests. Keep enabled.',
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const staticData = this.getWorkflowStaticData('node');
				const webhookId = staticData.webhookId as string | undefined;
				if (!webhookId) {
					return false;
				}
				const endpoint = await getEndpoint(this, webhookId);
				if (!endpoint) {
					clearEndpoint(staticData);
					return false;
				}
				const events = this.getNodeParameter('events') as string[];
				if (endpoint.id !== webhookId || endpoint.url !== this.getNodeWebhookUrl('default') || !sameEvents(endpoint.events, events)
					|| !endpoint.enabled || !staticData.webhookSecret) {
					throw new NodeOperationError(this.getNode(),
						'PageOps endpoint configuration changed, is disabled, or the local signing secret is missing.', {
							description: 'Deactivate this Trigger to remove its recorded endpoint, then reactivate. If ownership cannot be verified, an administrator must inspect and remove only this Trigger\'s endpoint in PageOps before reactivation. Keep signature verification enabled.',
						});
				}
				return true;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const staticData = this.getWorkflowStaticData('node');
				if (staticData.webhookId) {
					throw new NodeOperationError(this.getNode(), 'A PageOps endpoint is already recorded. Deactivate and resolve its cleanup before creating another endpoint.');
				}
				const webhookUrl = this.getNodeWebhookUrl('default');
				const events = this.getNodeParameter('events') as string[];

				const response = (await pageOpsApiRequest.call(this, 'POST', '/api/v1/webhook-endpoints', {
					url: webhookUrl,
					events,
				})) as unknown as IWebhookEndpointResponse;

				if (response?.id) {
					staticData.webhookId = response.id;
					staticData.webhookUrl = webhookUrl;
					staticData.webhookEvents = events;
				}
				if (!response?.id || !response.secret) {
					throw new NodeOperationError(this.getNode(), 'PageOps did not return a webhook endpoint ID and secret. The request may already have been processed by the server.', {
						description: 'Inspect PageOps endpoints before retrying. If an ID was returned it remains recorded for controlled cleanup. Keep signature verification enabled.',
					});
				}

				staticData.webhookId = response.id;
				staticData.webhookSecret = response.secret;
				staticData.webhookUrl = webhookUrl;
				staticData.webhookEvents = events;
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const staticData = this.getWorkflowStaticData('node');
				const webhookId = staticData.webhookId as string | undefined;

				if (webhookId) {
					const endpoint = await getEndpoint(this, webhookId);
					if (endpoint) {
						const ownedUrl = staticData.webhookUrl ?? this.getNodeWebhookUrl('default');
						if (endpoint.id !== webhookId || endpoint.url !== ownedUrl
							|| (!staticData.webhookUrl && !staticData.webhookSecret)) {
							throw new NodeOperationError(this.getNode(), 'Endpoint ownership could not be verified. No endpoint was deleted. Have an administrator inspect the recorded endpoint in PageOps; do not delete endpoints belonging to other Triggers.');
						}
						try {
							await pageOpsApiRequest.call(this, 'DELETE', `/api/v1/webhook-endpoints/${webhookId}`, undefined, 0);
						} catch (error) {
							if (getHttpStatus(error) !== 404) {
								throw new NodeOperationError(this.getNode(), 'PageOps endpoint deletion failed. Local endpoint data was retained.', {
									description: 'Check connectivity and credentials, then retry deactivation. If deletion may have succeeded, the next lookup will confirm it before cleanup.',
								});
							}
						}
					}
				}

				clearEndpoint(staticData);
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const headers = this.getHeaderData();
		const eventType = headers['x-pageops-event'] as string | undefined;
		const signatureHeader = headers['x-pageops-signature'] as string | undefined;

		const request = this.getRequestObject();
		const rawBody: Buffer = request.rawBody ?? Buffer.from(JSON.stringify(request.body), 'utf8');

		const verifySignature = this.getNodeParameter('verifySignature', true) as boolean;
		if (verifySignature) {
			const staticData = this.getWorkflowStaticData('node');
			const secret = staticData.webhookSecret as string | undefined;

			if (!verifyWebhookSignature(rawBody, signatureHeader, secret)) {
				const res = this.getResponseObject();
				res.status(401).json({ error: 'invalid_signature' });
				return { noWebhookResponse: true };
			}
		}

		const subscribedEvents = this.getNodeParameter('events') as string[];
		if (eventType && !subscribedEvents.includes(eventType)) {
			return { webhookResponse: 200 };
		}

		const body = this.getBodyData() as IDataObject;
		return {
			workflowData: [
				[
					{
						json: {
							...body,
							headers: {
								event: eventType,
								delivery: headers['x-pageops-delivery'],
							},
						},
					},
				],
			],
		};
	}
}

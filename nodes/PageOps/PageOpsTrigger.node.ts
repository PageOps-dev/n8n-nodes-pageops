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

import { pageOpsApiRequest, verifyWebhookSignature } from './GenericFunctions';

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

export class PageOpsTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PageOps Trigger',
		name: 'pageOpsTrigger',
		icon: 'file:pageops.svg',
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description:
			'Starts the workflow when a PageOps screenshot event is delivered to a webhook endpoint.',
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
				try {
					await pageOpsApiRequest.call(
						this,
						'GET',
						`/api/v1/webhook-endpoints/${webhookId}`,
						undefined,
						0,
					);
					return true;
				} catch (error) {
					this.logger.error('PageOps webhook endpoint check failed', { error });
					return false;
				}
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const webhookUrl = this.getNodeWebhookUrl('default');
				const events = this.getNodeParameter('events') as string[];

				const response = (await pageOpsApiRequest.call(this, 'POST', '/api/v1/webhook-endpoints', {
					url: webhookUrl,
					events,
				})) as unknown as IWebhookEndpointResponse;

				if (!response?.id || !response.secret) {
					throw new NodeOperationError(
					this.getNode(),
					'PageOps did not return a webhook endpoint ID and secret.',
				);
				}

				const staticData = this.getWorkflowStaticData('node');
				staticData.webhookId = response.id;
				staticData.webhookSecret = response.secret;
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const staticData = this.getWorkflowStaticData('node');
				const webhookId = staticData.webhookId as string | undefined;

				if (webhookId) {
					try {
						await pageOpsApiRequest.call(
							this,
							'DELETE',
							`/api/v1/webhook-endpoints/${webhookId}`,
							undefined,
							0,
						);
					} catch (error) {
						this.logger.error('PageOps webhook endpoint delete failed', { error });
						return false;
					}
				}

				delete staticData.webhookId;
				delete staticData.webhookSecret;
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

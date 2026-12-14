import {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class PageOpsApi implements ICredentialType {
	name = 'pageOpsApi';
	displayName = 'PageOps API';
	documentationUrl = 'https://app.page-ops.com/';
	icon = 'file:pageops.svg' as const;
	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'Your PageOps workspace API key. Create one in the PageOps console at https://app.page-ops.com.',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://api.page-ops.com',
			required: true,
			description:
				'Base URL of the PageOps application. Only change this if you run a self-hosted deployment.',
		},
	];
	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};
	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl}}',
			url: '/api/v1/webhook-endpoints',
			method: 'GET',
		},
	};
}

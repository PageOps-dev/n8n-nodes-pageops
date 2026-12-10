module.exports = {
	root: true,
	env: {
		node: true,
		es2020: true,
	},
	parser: '@typescript-eslint/parser',
	parserOptions: {
		ecmaVersion: 2020,
		sourceType: 'module',
	},
	plugins: ['n8n-nodes-base'],
	extends: ['plugin:n8n-nodes-base/community', 'plugin:n8n-nodes-base/credentials'],
	rules: {
		'n8n-nodes-base/node-execute-block-missing-continue-on-fail': 'off',
	},
	ignorePatterns: ['dist/**', 'node_modules/**', 'gulpfile.js'],
};

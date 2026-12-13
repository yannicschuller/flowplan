import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { NodeApiError, NodeOperationError } = require('n8n-workflow');
const { Flowplan } = require('../dist/nodes/Flowplan/Flowplan.node.js');
const { FlowplanTrigger } = require('../dist/nodes/FlowplanTrigger/FlowplanTrigger.node.js');

const node = new Flowplan();
const trigger = new FlowplanTrigger();
const hooks = trigger.webhookMethods.default;
const url = 'https://receiver.example/webhook';
const workspace = { id: 'w', name: 'Work', role: 'owner', guest: 0 };
const page = { id: 'db', kind: 'database', title: 'Tasks', space_id: 's', parent_id: null, deleted_at: null };
const fields = [{ id: 'n', name: 'Count', type: 'number' }, { id: 'c', name: 'Check', type: 'checklist' }];
const row = { id: 'r', version: 3, cells: { n: 2, c: [{ done: false }] } };
const database = { page, database: { fields }, rows: [row] };

function execution(items, replies, keepGoing = false) {
	const requests = [];
	const context = {
		getInputData: () => items.map(() => ({ json: {} })),
		getNodeParameter: (key, i, fallback) => items[i][key] ?? fallback,
		getNode: () => ({ name: 'Flowplan', type: 'flowplan' }),
		getCredentials: () => ({ url: 'https://flowplan.example///' }),
		continueOnFail: () => keepGoing,
		helpers: {
			httpRequestWithAuthentication(credentials, options) {
				assert.equal(credentials, 'flowplanApi');
				requests.push(options);
				assert.ok(replies.length, 'Unexpected request');
				const reply = replies.shift();
				if (reply instanceof Error) throw reply;
				return reply;
			},
		},
	};
	return { context, requests, run: () => node.execute.call(context) };
}

await test('page creation omits absent fields and moves imported content under its parent', async () => {
	const input = { resource: 'page', operation: 'create', kind: 'document', workspaceId: 'w', spaceId: 's', title: 'Title' };
	const parent = { ...input, additionalFields: { parentId: 'p', content: 'Text' } };
	const { run, requests } = execution([input, parent], [
		{ id: 'a/b' }, { page: { id: 'a/b' } }, { id: 'b' }, { ok: true }, { page: { id: 'b' }, html: '' },
	]);
	assert.deepEqual(await run(), [[
		{ json: { id: 'a/b' }, pairedItem: { item: 0 } },
		{ json: { id: 'b', html: '' }, pairedItem: { item: 1 } },
	]]);
	assert.deepEqual(requests[0].body, { action: 'page.create', kind: 'document', workspaceId: 'w', spaceId: 's', title: 'Title' });
	assert.equal(requests[1].url, 'https://flowplan.example/api/pages/a%2Fb');
	assert.deepEqual(requests[2].body, { action: 'page.import', workspaceId: 'w', spaceId: 's', title: 'Title', content: 'Text', format: 'markdown' });
	assert.deepEqual(requests[3].body, { action: 'page.move', pageId: 'b', parentId: 'p', placement: 'inside' });
});

await test('bootstrap filters pages, rejects fallback workspaces and keeps item pairing', async () => {
	const data = { workspace, workspaces: [workspace], pages: [page, { ...page, deleted_at: 'yesterday' }], spaces: [] };
	const input = { resource: 'page', operation: 'getAll', filters: { spaceId: 's' } };
	const { run } = execution([{ ...input, workspaceId: 'other' }, { ...input, workspaceId: 'w' }], [data, data], true);
	assert.deepEqual(await run(), [[
		{ json: { error: 'Workspace other not found or not accessible with this API token.' }, pairedItem: { item: 0 } },
		{ json: page, pairedItem: { item: 1 } },
	]]);
});

await test('page reads preserve raw data and simplify database fields, lock and empty HTML', async () => {
	const input = { resource: 'page', operation: 'get', pageId: 'db' };
	const raw = { ...database, locked: { journalId: 'j' }, html: '', custom: ['extra'] };
	const { run } = execution([{ ...input, simplify: false }, input], [raw, raw]);
	const [[first, second]] = await run();
	assert.deepEqual(first.json, raw);
	assert.deepEqual(second.json, {
		...page, role: null, locked: true, html: '', recordCount: 1,
		properties: fields.map((field) => ({ ...field, options: null })),
	});
});

await test('record updates use the fetched version and preserve values from JSON and expressions', async () => {
	const update = { resource: 'record', operation: 'update', databaseId: 'db', recordId: 'r', propertiesMode: 'json' };
	const inputs = [
		{ ...update, propertiesJson: { Count: 0, Check: [{ done: true }] } },
		{ ...update, propertiesJson: '{"Count":"2,5"}', recordOptions: { byName: false } },
		{ ...update, propertiesMode: 'fields', 'properties.property': [{ name: 'Count', value: '2,5' }, { name: 'Check', value: row.cells.c }] },
	];
	const { run, requests } = execution(inputs, inputs.flatMap(() => [database, { ok: true }, database]));
	const [[first, second]] = await run();
	assert.deepEqual(first.json.properties, { Count: 2, Check: row.cells.c });
	assert.deepEqual(second.json.properties, row.cells);
	assert.deepEqual(requests[1].body, { action: 'row.update', pageId: 'db', rowId: 'r', version: 3, cells: { n: 0, c: [{ done: true }] } });
	assert.deepEqual(requests[4].body.cells, { n: '2,5' });
	assert.deepEqual(requests[7].body.cells, { n: 2.5, c: row.cells.c });
});

await test('field input parses checklist JSON and rejects malformed properties before writing', async () => {
	const input = { resource: 'record', operation: 'update', databaseId: 'db', recordId: 'r', propertiesMode: 'fields' };
	const { run, requests } = execution([
		{ ...input, 'properties.property': [{ name: 'Check', value: '[{"done":false}]' }] },
		{ ...input, 'properties.property': [null] },
		{ ...input, 'properties.property': [{ name: 42, value: 'bad' }] },
		{ ...input, recordOptions: [] },
	], [database, { ok: true }, database, database, database], true);
	const [[updated, invalidPair, invalidName, invalidOptions]] = await run();
	assert.deepEqual(updated.json.properties.Check, row.cells.c);
	assert.deepEqual(requests[1].body.cells, { c: row.cells.c });
	assert.match(invalidPair.json.error, /Invalid record properties/);
	assert.match(invalidName.json.error, /Invalid property name/);
	assert.match(invalidOptions.json.error, /Invalid record options/);
	assert.deepEqual(requests.map((request) => request.method), ['GET', 'POST', 'GET', 'GET', 'GET']);
});

await test('invalid bootstrap values fail validation and preserve the input item index', async () => {
	const input = { resource: 'workspace', operation: 'getAll' };
	const data = { workspace, workspaces: [workspace], pages: [], spaces: [] };
	for (const invalid of [{ id: 7 }, { id: Object('w') }, { id: { [Symbol.toStringTag]: 'String' } }, { guest: '0' }]) {
		await assert.rejects(execution([input, input], [data, { ...data, workspace: { ...workspace, ...invalid } }]).run(),
			(cause) => cause instanceof NodeOperationError && cause.context.itemIndex === 1 && /Invalid Flowplan bootstrap/.test(cause.message));
	}
});

await test('invalid row versions and JSON arrays never reach the command endpoint', async () => {
	const input = { resource: 'record', operation: 'update', databaseId: 'db', recordId: 'r', propertiesMode: 'json', propertiesJson: '{}' };
	const { run, requests } = execution([input, { ...input, propertiesJson: '[]' }], [
		{ ...database, rows: [{ ...row, version: undefined }] }, database,
	], true);
	const [[first, second]] = await run();
	assert.match(first.json.error, /database records/);
	assert.match(second.json.error, /JSON object/);
	assert.deepEqual(requests.map((request) => request.method), ['GET', 'GET']);
});

await test('record inputs accept dictionaries without a prototype and reject non-record objects', async () => {
	const input = { resource: 'record', operation: 'update', databaseId: 'db', recordId: 'r', propertiesMode: 'json' };
	const values = [Object.assign(Object.create(null), { Count: 3 }), new Map(), { Count: 4n }, { Count: Symbol('invalid') }];
	const { run, requests } = execution(values.map((propertiesJson) => ({ ...input, propertiesJson })),
		[database, { ok: true }, database, database, database, database], true);
	const [[, ...failures]] = await run();
	assert.equal(failures.length, 3);
	for (const item of failures) assert.match(item.json.error, /JSON object/);
	assert.deepEqual(requests.filter((request) => request.method === 'POST').map((request) => request.body.cells), [{ n: 3 }]);
});

await test('malformed database fields report the failing item without issuing a write', async () => {
	const input = { resource: 'record', operation: 'getAll', databaseId: 'db' };
	const invalid = { ...database, database: { fields: [{ ...fields[0], options: [42] }] } };
	const { run, requests } = execution([input, { ...input, operation: 'create' }], [database, invalid]);
	await assert.rejects(run(), (cause) =>
		cause instanceof NodeOperationError && cause.context.itemIndex === 1 && /Invalid Flowplan database field/.test(cause.message));
	assert.deepEqual(requests.map((request) => request.method), ['GET', 'GET']);
});

await test('search limits and cleans snippets while preserving result metadata', async () => {
	const input = { resource: 'search', operation: 'search', workspaceId: 'w', query: 'Hit', limit: 1 };
	const { run, requests } = execution([input], [[{ snippet: '\u0002Hit\u0003', id: 'p' }, { id: 'q' }]]);
	assert.deepEqual(await run(), [[{ json: { snippet: 'Hit', id: 'p' }, pairedItem: { item: 0 } }]]);
	assert.deepEqual(requests[0].qs, { workspace: 'w', q: 'Hit', kind: 'all' });
});

await test('API errors retain status, message and item index, and continue-on-fail uses the original message', async () => {
	const input = { resource: 'page', operation: 'get', pageId: 'p' };
	const error = Object.assign(new Error('Request failed'), { response: { status: 409, body: { error: 'Version conflict' } } });
	await assert.rejects(execution([input, input], [{ page }, error]).run(), (cause) =>
		cause instanceof NodeApiError && cause.httpCode === '409' && cause.message === 'Version conflict' && cause.context.itemIndex === 1);
	const data = { message: 'Quota exceeded', limits: { remaining: 0 } };
	const quota = Object.assign(new Error('Request failed'), { response: { status: 429, data } });
	await assert.rejects(execution([input], [quota]).run(), (cause) => {
		assert.ok(cause instanceof NodeApiError);
		assert.equal(cause.description, data.message);
		assert.deepEqual(cause.context.data, data);
		return true;
	});
	const wrapped = new NodeApiError({ name: 'Flowplan' }, { message: 'Already wrapped' });
	await assert.rejects(execution([input], [wrapped]).run(), (cause) => cause === wrapped);
	await assert.rejects(execution([input], [new Error('Local failure')]).run(), NodeOperationError);
	assert.deepEqual(await execution([input], [error], true).run(), [[{ json: { error: 'Request failed' }, pairedItem: { item: 0 } }]]);
});

await test('incomplete registration leaves static data unchanged', async () => {
	const staticData = {};
	const { context } = execution([], [{ id: 'bad' }]);
	const hook = {
		...context, getWorkflowStaticData: () => staticData, getNodeWebhookUrl: () => url,
		getNodeParameter: (key) => ({ workspaceId: 'w', databaseId: '', events: ['row.updated'] })[key],
	};
	await assert.rejects(hooks.create.call(hook), /Invalid Flowplan webhook response/);
	assert.deepEqual(staticData, {});
});

await test('registration retains state after failed deletion without logging private values', async () => {
	const staticData = {};
	const warnings = [];
	const { context, requests } = execution([], [
		{ id: 'hook', secret: 'private' }, { webhooks: [{ id: 'hook', url }] },
		new Error('Bearer private'), { ok: true },
	]);
	const hook = {
		...context, getWorkflowStaticData: () => staticData, getNodeWebhookUrl: () => url,
		getNodeParameter: (key) => ({ workspaceId: 'w', databaseId: ' db ', events: ['row.updated'] })[key],
		logger: { warn: (...args) => warnings.push(args) },
	};
	assert.equal(await hooks.create.call(hook), true);
	assert.deepEqual(requests[0].body, { workspaceId: 'w', url, events: ['row.updated'], pageId: 'db' });
	assert.equal(await hooks.checkExists.call(hook), true);
	assert.equal(await hooks.delete.call(hook), false);
	assert.deepEqual(staticData, { webhookId: 'hook', secret: 'private', workspaceId: 'w' });
	assert.deepEqual(warnings, [['Flowplan webhook could not be removed.']]);
	assert.equal(await hooks.delete.call(hook), true);
	assert.deepEqual(staticData, {});
});

await test('signature verification uses raw bytes and rejects missing or invalid secrets', async () => {
	const rawBody = Buffer.from('{ "event": "page.created" }');
	const body = JSON.parse(rawBody.toString());
	const signature = 'sha256=' + createHmac('sha256', 'secret').update(rawBody).digest('hex');
	const rejected = [];
	const context = {
		getNodeParameter: () => true,
		getWorkflowStaticData: () => ({ secret: 'secret' }),
		getRequestObject: () => ({ rawBody, body, headers: { 'x-flowplan-signature': [signature] } }),
		getResponseObject: () => ({ status: (code) => ({ json: (data) => rejected.push({ code, data }) }) }),
		helpers: { returnJsonArray: (json) => [{ json }] },
	};
	assert.deepEqual(await trigger.webhook.call(context), { workflowData: [[{ json: body }]] });
	for (const secret of [undefined, {}, 'wrong']) {
		assert.deepEqual(await trigger.webhook.call({ ...context, getWorkflowStaticData: () => ({ secret }) }), { noWebhookResponse: true });
	}
	assert.deepEqual(rejected, Array(3).fill({ code: 401, data: { error: 'Invalid signature' } }));
});

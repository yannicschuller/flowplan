import type {
	GenericValue,
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IN8nHttpResponse,
	IWebhookFunctions,
	JsonValue,
} from 'n8n-workflow';

type Context = IExecuteFunctions | ILoadOptionsFunctions | IHookFunctions | IWebhookFunctions;

function isObject(value: GenericValue): value is object {
	return Object(value) === value;
}

export function isText(value: GenericValue): value is string {
	return !isObject(value) && Object.prototype.toString.call(value) === '[object String]';
}

export function isDataObject(value: GenericValue): value is IDataObject {
	if (!isObject(value) || Array.isArray(value) || Symbol.toStringTag in value) return false;
	if (Object.prototype.toString.call(value) !== '[object Object]') return false;
	return Object.values(value).every((entry) =>
		entry === undefined || entry === null || entry === true || entry === false ||
		isText(entry) || Number.isFinite(entry) || isObject(entry),
	);
}

export function errorDetails(cause: unknown) {
	if (cause === null || cause === undefined) return undefined;
	const details = cause instanceof Error ? { ...cause } : cause;
	return isDataObject(details) ? details : undefined;
}

export function isDataList(value: GenericValue): value is IDataObject[] {
	return Array.isArray(value) && value.every(isDataObject);
}

export function isJsonValue(value: GenericValue, parents = new Set<GenericValue>()): value is JsonValue {
	if (value === null || value === true || value === false || Number.isFinite(value) || isText(value)) return true;
	if (parents.has(value) || !(Array.isArray(value) || isDataObject(value))) return false;
	parents.add(value);
	const valid = Object.values(value).every((child) => isJsonValue(child, parents));
	parents.delete(value);
	return valid;
}

export function requiredText(value: GenericValue, name: string) {
	if (!isText(value) || !value) throw new Error(`Missing or invalid ${name}.`);
	return value;
}

export async function flowplanRequest(
	this: Context,
	method: IHttpRequestMethods,
	path: string,
	body?: IDataObject,
	qs?: IDataObject,
) {
	const credentials = await this.getCredentials('flowplanApi');
	const base = String(credentials.url || '').replace(/\/+$/, '');
	const options: IHttpRequestOptions = {
		method,
		url: `${base}${path}`,
		json: true,
		headers: { Accept: 'application/json' },
	};
	if (body) options.body = body;
	if (qs) options.qs = qs;
	const response: IN8nHttpResponse = await this.helpers.httpRequestWithAuthentication.call(this, 'flowplanApi', options);
	if (isDataObject(response) || isDataList(response)) return response;
	throw new Error('Invalid Flowplan response.');
}

export async function flowplanCommand(this: Context, body: IDataObject) {
	const response = await flowplanRequest.call(this, 'POST', '/api/command', body);
	if (Array.isArray(response)) throw new Error('Invalid Flowplan command response.');
	return response;
}

export interface Workspace {
	id: string;
	name: string;
	icon?: string | null;
	role: 'owner' | 'editor' | 'viewer';
	guest?: number | boolean;
}
export interface PageSummary extends IDataObject {
	id: string;
	title: string;
	kind: string;
	icon?: string | null;
	space_id?: string;
	parent_id?: string | null;
	workspace_id?: string;
	deleted_at?: string | null;
}
export interface Bootstrap {
	workspaces: Workspace[];
	workspace: Workspace;
	pages: PageSummary[];
	spaces: { id: string; name: string; deleted_at?: string | null }[];
}

function isWorkspace(value: GenericValue): value is Workspace {
	return isDataObject(value) && isText(value.id) && isText(value.name) &&
		(value.role === 'owner' || value.role === 'editor' || value.role === 'viewer') &&
		(value.icon == null || isText(value.icon)) &&
		(value.guest === undefined || value.guest === true || value.guest === false || Number.isFinite(value.guest));
}

function isPageSummary(page: IDataObject): page is PageSummary {
	return isText(page.id) && isText(page.title) && isText(page.kind) &&
		(page.icon == null || isText(page.icon)) && (page.space_id === undefined || isText(page.space_id)) &&
		(page.parent_id == null || isText(page.parent_id)) && (page.workspace_id === undefined || isText(page.workspace_id)) &&
		(page.deleted_at == null || isText(page.deleted_at));
}

function isBootstrap(data: IDataObject): data is IDataObject & Bootstrap {
	const { workspace, workspaces, pages, spaces } = data;
	return isWorkspace(workspace) && Array.isArray(workspaces) && workspaces.every(isWorkspace) &&
		isDataList(pages) && pages.every(isPageSummary) && isDataList(spaces) &&
		spaces.every(({ id, name, deleted_at }) => isText(id) && isText(name) && (deleted_at == null || isText(deleted_at)));
}

export async function bootstrap(this: Context, workspaceId?: string): Promise<Bootstrap> {
	const data = await flowplanRequest.call(
		this,
		'GET',
		'/api/bootstrap',
		undefined,
		workspaceId ? { workspace: workspaceId } : undefined,
	);
	if (Array.isArray(data)) throw new Error('Invalid Flowplan bootstrap response.');
	if (workspaceId && (!isDataObject(data.workspace) || data.workspace.id !== workspaceId))
		throw new Error(`Workspace ${workspaceId} not found or not accessible with this API token.`);
	if (!isBootstrap(data)) throw new Error('Invalid Flowplan bootstrap response.');
	return data;
}

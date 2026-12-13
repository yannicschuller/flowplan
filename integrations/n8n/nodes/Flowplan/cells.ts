import type { GenericValue, IDataObject } from 'n8n-workflow';
import { isJsonValue, isText } from './GenericFunctions';

export interface FlowplanField {
	id: string;
	name: string;
	type: string;
	options?: string[];
}

export const COMPUTED_TYPES = [
	'formula',
	'rollup',
	'created_at',
	'updated_at',
	'created_by',
	'updated_by',
	'id',
	'progress',
	'time',
];

export const writableFields = (fields: FlowplanField[]) =>
	fields.filter((f) => !COMPUTED_TYPES.includes(f.type));

export function findField(fields: FlowplanField[], key: string): FlowplanField | undefined {
	return (
		fields.find((f) => f.id === key) ||
		fields.find((f) => f.name.trim().toLowerCase() === key.trim().toLowerCase())
	);
}

const truthy = (value: string) => ['true', '1', 'yes', 'ja', 'x', 'on'].includes(value.trim().toLowerCase());
const list = (value: string) =>
	value
		.split(',')
		.map((v) => v.trim())
		.filter(Boolean);

export function coerceValue(field: FlowplanField, value: GenericValue): GenericValue {
	if (!isText(value)) return value;
	switch (field.type) {
		case 'number':
			return value.trim() === '' ? null : Number(value.replace(',', '.'));
		case 'checkbox':
			return truthy(value);
		case 'multiselect':
		case 'relation':
			return list(value);
		case 'checklist':
		case 'files': {
			if (value.trim() === '') return field.type === 'files' ? '' : [];
			const parsed: GenericValue = JSON.parse(value);
			if (!isJsonValue(parsed)) throw new Error('Invalid JSON property value.');
			return parsed;
		}
		default:
			return value;
	}
}

export function cellsToIds(
	fields: FlowplanField[],
	input: IDataObject,
	coerce = false,
) {
	return Object.fromEntries(Object.entries(input).map(([key, value]): [string, GenericValue] => {
		const field = findField(fields, key);
		if (!field) throw new Error(`Unknown property "${key}". Known: ${fields.map((f) => f.name).join(', ')}`);
		if (COMPUTED_TYPES.includes(field.type))
			throw new Error(`The property "${field.name}" is computed by Flowplan and cannot be set.`);
		return [field.id, coerce ? coerceValue(field, value) : value];
	}));
}

export function cellsToNames(fields: FlowplanField[], cells: IDataObject) {
	return Object.fromEntries(Object.entries(cells || {}).map(([id, value]): [string, GenericValue] => {
		const field = fields.find((f) => f.id === id);
		return [field ? field.name : id, value];
	}));
}

export const plainSnippet = (text: string) =>
	(text || '').split(String.fromCharCode(2)).join('').split(String.fromCharCode(3)).join('');

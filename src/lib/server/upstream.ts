import 'server-only';

import { cookies, headers as requestHeaders } from 'next/headers';
import { ZodError, type z } from 'zod';

import { boundedJson, hasJsonContent } from './bounded-json';
import { environment } from './environment';
import { resolveManagerOrigin } from './manager-origin';
import { RequestError } from './request';

const MAXIMUM_ERROR_BYTES = 8 * 1024;
const MAXIMUM_RESPONSE_BYTES = 64 * 1024;
const MAXIMUM_PDF_BYTES = 32 * 1024 * 1024;
const READ_TIMEOUT_MS = 30_000;
const COMMAND_TIMEOUT_MS = 45_000;
const PDF_TIMEOUT_MS = 90_000;
type OwnerUpstreamPath = `/owner/${string}` | `/owner-enrollment/${string}`;
interface OwnerRequestInit {
	readonly method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
	readonly body?: unknown;
	readonly csrfToken?: string;
	readonly ifMatch?: string;
	readonly idempotencyKey?: string;
	readonly origin?: string;
}
const ALLOWED_COOKIE_NAMES = new Set([
	'nexcode-owner-session',
	'nexcode-owner-csrf',
	'__Host-nexcode-owner-session',
	'__Host-nexcode-owner-csrf',
]);

export async function upstreamJson<T>(
	path: OwnerUpstreamPath,
	init: OwnerRequestInit,
	schema: z.ZodType<T>,
): Promise<{ readonly data: T; readonly response: Response }> {
	const response = await requestOwnerUpstream(path, init, 'application/json');
	if (response.status !== 204 && !hasJsonContent(response.headers)) {
		await response.body?.cancel();
		throw new UpstreamError(502, 'The service returned an incompatible response.');
	}
	let value: unknown;
	if (response.status !== 204) {
		try {
			value = await boundedJson(response, MAXIMUM_RESPONSE_BYTES);
		} catch {
			throw new UpstreamError(502, 'The service returned an incompatible response.');
		}
	}
	return { data: schema.parse(value), response };
}

/** Only server adapters request PDFs; browser headers and destinations never pass through. */
export async function upstreamPdf(path: OwnerUpstreamPath): Promise<Uint8Array<ArrayBuffer>> {
	const response = await requestOwnerUpstream(path, {}, 'application/pdf');
	if (
		response.status !== 200 ||
		response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/pdf'
	) {
		await response.body?.cancel();
		throw new UpstreamError(502, 'The service returned an incompatible response.');
	}
	const bytes = await boundedBytes(response.body, MAXIMUM_PDF_BYTES);
	if (bytes.length < 5 || new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') {
		throw new UpstreamError(502, 'The service returned an incompatible response.');
	}
	return bytes;
}

async function requestOwnerUpstream(
	path: OwnerUpstreamPath,
	init: OwnerRequestInit,
	accept: 'application/json' | 'application/pdf',
): Promise<Response> {
	const cookieStore = await cookies();
	const cookieHeader = cookieStore
		.getAll()
		.filter(({ name }) => ALLOWED_COOKIE_NAMES.has(name))
		.map(({ name, value }) => `${name}=${value}`)
		.join('; ');
	const origin =
		init.origin ??
		environment.MANAGER_ORIGIN ??
		resolveManagerOrigin(await requestHeaders(), false);
	const headers = new Headers({ Accept: accept, Origin: origin });
	if (cookieHeader !== '') headers.set('Cookie', cookieHeader);
	if (init.body !== undefined) headers.set('Content-Type', 'application/json');
	if (init.csrfToken !== undefined) headers.set('x-owner-csrf-token', init.csrfToken);
	if (init.ifMatch !== undefined) headers.set('If-Match', init.ifMatch);
	if (init.idempotencyKey !== undefined) {
		headers.set('Idempotency-Key', init.idempotencyKey);
	}
	let response: Response;
	try {
		const timeoutMs =
			accept === 'application/pdf'
				? PDF_TIMEOUT_MS
				: (init.method ?? 'GET') === 'GET'
					? READ_TIMEOUT_MS
					: COMMAND_TIMEOUT_MS;
		response = await fetch(`${environment.GYM_API_BASE_URL}/api/v1${path}`, {
			method: init.method ?? 'GET',
			headers,
			body: init.body === undefined ? undefined : JSON.stringify(init.body),
			cache: 'no-store',
			redirect: 'error',
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch {
		throw new UpstreamError(503, 'The service is temporarily unavailable.');
	}
	if (!response.ok) {
		const message = await upstreamErrorMessage(response);
		const reference = response.headers.get('x-request-id');
		const suffix =
			reference && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(reference)
				? ` Reference: ${reference}`
				: '';
		if (response.status === 403 && message === 'Sign in again to verify this action.')
			throw new UpstreamError(428, message);
		throw new UpstreamError(response.status, message + suffix);
	}
	return response;
}

export class UpstreamError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
	}
}

export function copyOwnerCookies(source: Response, target: Headers): void {
	const values = source.headers.getSetCookie();
	for (const value of values) {
		const name = value.slice(0, value.indexOf('='));
		if (ALLOWED_COOKIE_NAMES.has(name)) target.append('Set-Cookie', value);
	}
}

export function errorResponse(error: unknown): Response {
	if (error instanceof RequestError) {
		return Response.json(
			{ message: error.message },
			{ status: error.status, headers: { 'Cache-Control': 'no-store' } },
		);
	}
	const status =
		error instanceof ZodError
			? 400
			: error instanceof UpstreamError && error.status < 500
				? error.status
				: 503;
	const message =
		error instanceof ZodError
			? 'The request or service response was invalid.'
			: error instanceof UpstreamError
				? error.message
				: 'The service is temporarily unavailable.';
	return Response.json({ message }, { status, headers: { 'Cache-Control': 'no-store' } });
}

function safeMessage(status: number): string {
	if (status === 400) return 'Review the request details and try again.';
	if (status === 401) return 'The credentials or invitation could not be verified.';
	if (status === 403) return 'This request is not allowed.';
	if (status === 404) return 'The requested record is no longer available.';
	if (status === 409) return 'This request conflicts with the current record.';
	if (status === 412) return 'This membership changed elsewhere. Reload it and try again.';
	if (status === 413) return 'Reduce the request size or choose a shorter date range.';
	if (status === 429) return 'Too many attempts. Wait before trying again.';
	return 'The service is temporarily unavailable.';
}

const conflictMessages = new Map([
	[
		'MEMBER_UNIQUE_CONFLICT',
		'A member with this name or phone already exists. Check the member list.',
	],
	['MEMBERSHIP_PLAN_NAME_CONFLICT', 'Choose a different membership plan name.'],
	['PAYMENT_EXCEEDS_BALANCE', 'Check the remaining balance before recording this payment.'],
	['PAYMENT_IDEMPOTENCY_CONFLICT', 'Check the original payment before changing its details.'],
	['PAYMENT_MEMBER_PERIOD_OVERLAP', 'Choose dates outside the existing membership period.'],
]);

async function upstreamErrorMessage(response: Response): Promise<string> {
	const fallback = safeMessage(response.status);
	if (![403, 409].includes(response.status) || !hasJsonContent(response.headers)) {
		void response.body?.cancel().catch(() => undefined);
		return fallback;
	}
	try {
		const body = await boundedJson(response, MAXIMUM_ERROR_BYTES);
		if (typeof body !== 'object' || !body || !('error' in body)) return fallback;
		const error = body.error;
		if (typeof error !== 'object' || !error || !('code' in error)) return fallback;
		if (response.status === 403)
			return error.code === 'OWNER_RECENT_MFA_REQUIRED'
				? 'Sign in again to verify this action.'
				: fallback;
		return typeof error.code === 'string'
			? (conflictMessages.get(error.code) ?? fallback)
			: fallback;
	} catch {
		return fallback;
	}
}

async function boundedBytes(
	body: ReadableStream<Uint8Array> | null,
	maximumBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
	if (body === null) throw new UpstreamError(502, 'The service returned an incompatible response.');
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > maximumBytes) {
				await reader.cancel();
				throw new UpstreamError(502, 'The service returned an incompatible response.');
			}
			chunks.push(value);
		}
		const result = new Uint8Array(size);
		let offset = 0;
		for (const chunk of chunks) {
			result.set(chunk, offset);
			offset += chunk.byteLength;
		}
		return result;
	} catch (error: unknown) {
		if (error instanceof UpstreamError) throw error;
		throw new UpstreamError(502, 'The service returned an incompatible response.');
	} finally {
		reader.releaseLock();
	}
}

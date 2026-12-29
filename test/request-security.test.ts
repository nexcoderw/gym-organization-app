import { afterEach, describe, expect, it, vi } from 'vitest';

import { POST } from '@/app/api/auth/login/route';
import { readJson } from '@/lib/server/request';

const origin = 'https://manager.test';
const encoder = new TextEncoder();

function streamed(chunks: Uint8Array[], cancel = vi.fn(), length?: string) {
	const headers = new Headers({
		Origin: origin,
		'Content-Type': 'application/json; charset=utf-8',
	});
	if (length) headers.set('Content-Length', length);
	const init = {
		method: 'POST',
		headers,
		duplex: 'half',
		body: new ReadableStream<Uint8Array>({
			start(controller) {
				for (const chunk of chunks) controller.enqueue(chunk);
			},
			cancel,
		}),
	};
	return new Request(origin, init);
}

afterEach(() => vi.unstubAllGlobals());

describe('manager mutation security', () => {
	it.each([undefined, '1', '16385'])('cancels oversized streams with length %s', async (length) => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		const cancel = vi.fn();
		const response = await POST(
			streamed([encoder.encode('é'.repeat(8192)), encoder.encode('x')], cancel, length),
		);
		expect(response.status).toBe(413);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(cancel).toHaveBeenCalledOnce();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('accepts exactly 16 KiB with a multibyte character split between chunks', async () => {
		const bytes = encoder.encode(JSON.stringify('é'.repeat(8191)));
		const body = new ReadableStream({
			start(controller) {
				controller.enqueue(bytes.slice(0, 2));
				controller.enqueue(bytes.slice(2));
				controller.close();
			},
		});
		const init = {
			method: 'POST',
			duplex: 'half',
			headers: { 'Content-Type': 'Application/JSON' },
			body,
		};
		await expect(readJson(new Request(origin, init))).resolves.toBe('é'.repeat(8191));
	});

	it('rejects bad media types, invalid UTF-8 and foreign origins without caching', async () => {
		for (const [type, source, expected] of [
			['text/plain', origin, 415],
			['', origin, 415],
			['application/json', origin, 400],
			['text/plain', 'https://foreign.test', 403],
		] as const) {
			const response = await POST(
				new Request(origin, {
					method: 'POST',
					headers: { Origin: source, 'Content-Type': type },
					body: new Uint8Array([34, 255, 34]),
				}),
			);
			expect(response.status).toBe(expected);
			expect(response.headers.get('cache-control')).toBe('no-store');
		}
	});
});

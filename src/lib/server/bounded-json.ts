import 'server-only';

export class BodyLimitError extends Error {}

export function hasJsonContent(headers: Headers): boolean {
	return headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() === 'application/json';
}

/** Count bytes as they arrive, including chunked bodies and inaccurate length hints. */
export async function boundedJson(source: Request | Response, limit: number): Promise<unknown> {
	if (!source.body) throw new Error('Missing JSON body.');
	const reader = source.body.getReader();
	const decoder = new TextDecoder('utf-8', { fatal: true });
	let text = '';
	let size = 0;
	try {
		if (Number(source.headers.get('content-length')) > limit) throw new BodyLimitError();
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > limit) throw new BodyLimitError();
			text += decoder.decode(value, { stream: true });
		}
		return JSON.parse(text + decoder.decode()) as unknown;
	} catch (error: unknown) {
		void reader.cancel().catch(() => undefined);
		throw error;
	} finally {
		reader.releaseLock();
	}
}

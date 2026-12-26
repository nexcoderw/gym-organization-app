import 'server-only';

import { BodyLimitError, boundedJson, hasJsonContent } from './bounded-json';
import { ManagerOriginError, resolveManagerOrigin } from './manager-origin';

const MAXIMUM_BODY_BYTES = 16 * 1024;

export function requireSameOrigin(request: Request): string {
	try {
		return resolveManagerOrigin(request.headers, true);
	} catch (error: unknown) {
		if (!(error instanceof ManagerOriginError)) throw error;
		throw new RequestError(403, 'This request is not allowed.');
	}
}

export async function readJson(request: Request): Promise<unknown> {
	if (!hasJsonContent(request.headers)) {
		void request.body?.cancel().catch(() => undefined);
		throw new RequestError(415, 'Send an application/json request.');
	}
	try {
		return await boundedJson(request, MAXIMUM_BODY_BYTES);
	} catch (error: unknown) {
		if (error instanceof BodyLimitError) throw new RequestError(413, 'The request is too large.');
		throw new RequestError(400, 'The request is invalid.');
	}
}

export class RequestError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
	}
}

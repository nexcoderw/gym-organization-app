import 'server-only';

import { ZodError } from 'zod';

import { paymentAttemptResultSchema } from '@/lib/contracts';
import { UpstreamError, upstreamJson } from '@/lib/server/upstream';

export async function checkRegistration(idempotencyKey: string, csrfToken: string, origin: string) {
	try {
		const result = await upstreamJson(
			'/owner/payments/registrations/status',
			{ method: 'POST', body: { idempotencyKey }, csrfToken, origin },
			paymentAttemptResultSchema,
		);
		if (result.response.status !== 200) {
			throw new UpstreamError(502, 'The payment status could not be verified.');
		}
		return result.data;
	} catch (error: unknown) {
		if (error instanceof ZodError) {
			throw new UpstreamError(502, 'The payment status could not be verified.');
		}
		throw error;
	}
}

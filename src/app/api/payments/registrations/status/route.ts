import { paymentAttemptSchema } from '@/lib/contracts';
import { checkRegistration } from '@/lib/server/endpoints/payments/check-registration';
import { requireOwnerCsrfToken } from '@/lib/server/owner-csrf';
import { readJson, RequestError, requireSameOrigin } from '@/lib/server/request';
import { errorResponse } from '@/lib/server/upstream';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<Response> {
	const headers = { 'Cache-Control': 'no-store' };
	try {
		const origin = requireSameOrigin(request);
		const csrf = await requireOwnerCsrfToken();
		const input = paymentAttemptSchema.safeParse(await readJson(request));
		if (!input.success) throw new RequestError(400, 'Invalid payment reference.');
		return Response.json(await checkRegistration(input.data.idempotencyKey, csrf, origin), {
			headers,
		});
	} catch (error: unknown) {
		return errorResponse(error);
	}
}

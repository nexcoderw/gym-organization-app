import { z } from 'zod';

import { mfaProofSchema, mfaResultSchema } from '@/lib/contracts';
import { readJson, requireSameOrigin } from '@/lib/server/request';
import { errorResponse, upstreamJson } from '@/lib/server/upstream';

const resultSchema = z.discriminatedUnion('status', [
	mfaResultSchema.options[0],
	mfaResultSchema.options[1].extend({ csrfToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/u) }),
]);

function validatedCookies(source: Response, csrf: string, expiresAt: string): string[] {
	const secure = process.env.NODE_ENV === 'production';
	const prefix = secure ? '__Host-nexcode-owner-' : 'nexcode-owner-';
	const values = source.headers.getSetCookie();
	const expected = new Set([prefix + 'session', prefix + 'csrf']);
	for (const value of values) {
		const [pair = '', ...attributes] = value.split(/;\s*/u);
		const [name = '', token] = pair.split('=');
		if (
			!expected.delete(name) ||
			!token ||
			!/^[A-Za-z0-9_-]{43}$/u.test(token) ||
			pair !== name + '=' + token
		)
			throw new Error('Invalid cookie');
		const session = name === prefix + 'session';
		const required = [
			'Path=/',
			'SameSite=Strict',
			'Expires=' + new Date(expiresAt).toUTCString(),
			...(secure ? ['Secure'] : []),
			...(session ? ['HttpOnly'] : []),
		];
		if (
			attributes.length !== required.length ||
			!required.every((item) => attributes.includes(item)) ||
			(!session && token !== csrf)
		)
			throw new Error('Invalid cookie');
	}
	if (expected.size || Date.parse(expiresAt) <= Date.now()) throw new Error('Missing session');
	return values;
}

export async function POST(request: Request): Promise<Response> {
	try {
		const origin = requireSameOrigin(request);
		const body = mfaProofSchema.parse(await readJson(request));
		const { response, data } = await upstreamJson(
			'/owner/auth/mfa/verify',
			{ method: 'POST', origin, body },
			resultSchema,
		);
		const headers = new Headers({ 'Cache-Control': 'no-store' });
		if (data.status === 'mfa_required') return Response.json(data, { headers });
		for (const value of validatedCookies(response, data.csrfToken, data.expiresAt))
			headers.append('Set-Cookie', value);
		return Response.json(
			{ status: data.status, expiresAt: data.expiresAt, recoveryCodes: data.recoveryCodes },
			{ headers },
		);
	} catch (error: unknown) {
		return errorResponse(error);
	}
}

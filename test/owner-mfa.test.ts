import { afterEach, describe, expect, it, vi } from 'vitest';

import { POST as login } from '@/app/api/auth/login/route';
import { POST as verify } from '@/app/api/auth/mfa/verify/route';

vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [] }) }));
const origin = 'https://manager.test';
const challengeToken = 'q'.repeat(43);
const csrfToken = 'b'.repeat(43);
const expiresAt = new Date(Date.now() + 300000).toISOString();
const proof = { challengeToken, code: '012345' };
const challenge = { status: 'mfa_required', challengeToken, expiresAt };
const authenticated = { status: 'authenticated', expiresAt, csrfToken };

function post(body: unknown, source = origin) {
	return new Request(origin, {
		method: 'POST',
		headers: { Origin: source, 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
	});
}
function upstream(body: unknown, extra = '') {
	const response = Response.json(body);
	const attributes = '; Path=/; SameSite=Strict; Expires=' + new Date(expiresAt).toUTCString();
	response.headers.append(
		'Set-Cookie',
		'nexcode-owner-session=' + 'a'.repeat(43) + attributes + '; HttpOnly' + extra,
	);
	response.headers.append('Set-Cookie', 'nexcode-owner-csrf=' + csrfToken + attributes);
	vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
}
afterEach(() => vi.unstubAllGlobals());
describe('owner MFA boundary', () => {
	it('discards cookies during login and recovery', async () => {
		upstream(challenge);
		const response = await login(
			post({ email: 'owner@example.com', password: 'fictional-password' }),
		);
		expect(response.status).toBe(200);
		expect(response.headers.has('set-cookie')).toBe(false);
		upstream({ ...challenge, setupKey: 'F'.repeat(32) });
		const replacement = await verify(post({ ...proof, code: 'a'.repeat(32) }));
		expect(replacement.status).toBe(200);
		expect(replacement.headers.has('set-cookie')).toBe(false);
	});
	it('rejects malformed codes and foreign origins before transport', async () => {
		const transport = vi.fn();
		vi.stubGlobal('fetch', transport);
		expect((await verify(post({ ...proof, code: '123' }))).status).toBe(400);
		expect((await verify(post(proof, 'https://foreign.test'))).status).toBe(403);
		expect(transport).not.toHaveBeenCalled();
	});
	it('only forwards a complete host-only cookie pair after verification', async () => {
		upstream(authenticated, '; Domain=manager.test');
		const denied = await verify(post(proof));
		expect(denied.status).toBe(503);
		expect(denied.headers.has('set-cookie')).toBe(false);
		upstream(authenticated);
		const response = await verify(post(proof));
		expect(response.headers.getSetCookie()).toHaveLength(2);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(await response.json()).toEqual({ status: 'authenticated', expiresAt });
	});
});

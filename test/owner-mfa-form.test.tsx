// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { OwnerMfaForm } from '@/components/auth/owner-mfa-form';

const challenge = {
	status: 'mfa_required' as const,
	challengeToken: 'q'.repeat(43),
	expiresAt: new Date(Date.now() + 300000).toISOString(),
};
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

it('requires replacement verification and recovery code acknowledgement', async () => {
	const complete = vi.fn();
	const transport = vi
		.fn<typeof fetch>()
		.mockResolvedValueOnce(
			Response.json({ ...challenge, challengeToken: 'w'.repeat(43), setupKey: 'A'.repeat(32) }),
		)
		.mockResolvedValueOnce(
			Response.json({
				status: 'authenticated',
				expiresAt: challenge.expiresAt,
				recoveryCodes: Array.from({ length: 8 }, (_, i) => String(i).repeat(32)),
			}),
		);
	vi.stubGlobal('fetch', transport);
	render(<OwnerMfaForm initial={challenge} complete={complete} restart={vi.fn()} />);
	fireEvent.click(screen.getByRole('button', { name: 'Use a recovery code' }));
	fireEvent.change(screen.getByLabelText('Recovery code'), { target: { value: 'f'.repeat(32) } });
	fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));
	const input = await screen.findByLabelText('Authenticator code');
	expect(complete).not.toHaveBeenCalled();
	fireEvent.change(input, { target: { value: '001234' } });
	fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));
	const done = await screen.findByRole('button', { name: /saved my codes/u });
	expect(transport.mock.calls[1]?.[1]?.body).toBe(
		JSON.stringify({ code: '001234', challengeToken: 'w'.repeat(43) }),
	);
	expect(complete).not.toHaveBeenCalled();
	fireEvent.click(done);
	expect(complete).toHaveBeenCalledOnce();
});

it('discards the expired proof and requires a restart', async () => {
	const restart = vi.fn();
	render(
		<OwnerMfaForm
			initial={{ ...challenge, expiresAt: new Date(0).toISOString() }}
			complete={vi.fn()}
			restart={restart}
		/>,
	);
	await screen.findByRole('alert');
	expect(screen.queryByLabelText('Authenticator code')).toBeNull();
	fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
	expect(restart).toHaveBeenCalledOnce();
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const plan = {
	id: '11111111-1111-4111-8111-111111111111',
	name: 'Monthly',
	price: 30_000,
	currency: 'RWF' as const,
	description: null,
	status: 'ACTIVE' as const,
	createdAt: '2030-01-01T00:00:00.000Z',
	updatedAt: '2030-01-01T00:00:00.000Z',
	archivedAt: null,
};

vi.mock('@/components/members/member-plan-select', () => ({
	MemberPlanSelect: ({
		value,
		onChange,
		error,
	}: {
		value: string;
		onChange: (value: string, selected: typeof plan) => void;
		error?: string;
	}) => (
		<>
			<label htmlFor="test-payment-plan">Membership plan</label>
			<select
				id="test-payment-plan"
				value={value}
				onChange={(event) => onChange(event.target.value, plan)}
			>
				<option value="">Choose plan</option>
				<option value={plan.id}>Monthly</option>
			</select>
			{error ? <p>{error}</p> : null}
		</>
	),
}));

import { GET } from '@/app/api/members/route';
import { PaymentForm } from '@/components/payments/payment-form';
import type { Member } from '@/lib/contracts';
import * as upstream from '@/lib/server/upstream';

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe('payment wizard', () => {
	it('retries the same member cursor and submits the selected existing member once', async () => {
		const first: Member = {
			id: '22222222-2222-4222-8222-222222222222',
			name: 'First Member',
			phoneNumber: '+250700000002',
			gender: null,
			joinedOn: null,
			email: null,
			status: 'ACTIVE',
			createdAt: '2030-01-01T00:00:00.000Z',
			updatedAt: '2030-01-01T00:00:00.000Z',
			archivedAt: null,
		};
		const second = {
			...first,
			id: '33333333-3333-4333-8333-333333333333',
			name: 'Second Member',
			phoneNumber: '+250700000003',
		};
		const requests = vi
			.spyOn(upstream, 'upstreamJson')
			.mockResolvedValueOnce({
				data: { items: [first], nextCursor: first.id },
				response: new Response(),
			})
			.mockRejectedValueOnce(new upstream.UpstreamError(503, 'Temporarily unavailable'))
			.mockResolvedValueOnce({
				data: { items: [second], nextCursor: null },
				response: new Response(),
			});
		// Exercise both the route parser and the member adapter with the wizard's actual query.
		vi.stubGlobal('fetch', (path: string) => {
			const url = new URL(path, 'https://manager.test');
			if (url.pathname !== '/api/members') return new Response(null, { status: 404 });
			return GET(new Request(url));
		});
		const submit = vi.fn().mockResolvedValue(undefined);
		render(
			<PaymentForm pending={false} submissionError={null} onCancel={vi.fn()} onSubmit={submit} />,
		);

		fireEvent.change(screen.getByLabelText('Member type'), { target: { value: 'EXISTING' } });
		fireEvent.click(await screen.findByRole('button', { name: 'Load more members' }));
		fireEvent.click(await screen.findByRole('button', { name: 'Retry members' }));
		expect(await screen.findByRole('option', { name: /Second Member/ })).toBeTruthy();
		expect(screen.getByRole('option', { name: /First Member/ })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Load more members' })).toBeNull();

		const queries = requests.mock.calls.map(([path]) =>
			Object.fromEntries(new URL(path, 'https://api.manager.test').searchParams),
		);
		const filters = { status: 'ACTIVE', order: 'NEWEST', limit: '20' };
		const next = { ...filters, cursor: first.id };
		expect(queries).toEqual([filters, next, next]);

		fireEvent.change(screen.getByLabelText('Member'), { target: { value: second.id } });
		fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
		fireEvent.change(screen.getByLabelText('Membership plan'), { target: { value: plan.id } });
		fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2030-01-01' } });
		fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
		fireEvent.click(screen.getByRole('button', { name: 'Register and record payment' }));

		await waitFor(() => expect(submit).toHaveBeenCalledOnce());
		expect(submit.mock.calls[0]?.[0]).toMatchObject({ memberId: second.id, method: 'CASH' });
		expect(submit.mock.calls[0]?.[0]).not.toHaveProperty('member');
	});

	it('validates each step and submits a normalized optional email', async () => {
		const submit = vi.fn().mockResolvedValue(undefined);
		render(
			<PaymentForm pending={false} submissionError={null} onCancel={vi.fn()} onSubmit={submit} />,
		);

		expect(screen.getByRole('heading', { name: 'Member details' })).toBeTruthy();
		expect(screen.queryByLabelText('Membership plan')).toBeNull();
		fireEvent.change(screen.getByLabelText('Full name'), {
			target: { value: 'Example Member' },
		});
		fireEvent.change(screen.getByLabelText('Phone number'), {
			target: { value: '+250700000001' },
		});
		fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

		expect(await screen.findByRole('heading', { name: 'Membership details' })).toBeTruthy();
		fireEvent.change(screen.getByLabelText('Membership plan'), {
			target: { value: plan.id },
		});
		fireEvent.change(screen.getByLabelText('Start date'), {
			target: { value: '2030-01-01' },
		});
		fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

		expect(await screen.findByRole('heading', { name: 'Payment details' })).toBeTruthy();
		expect(screen.getByText('30,000 RWF')).toBeTruthy();
		fireEvent.click(screen.getByRole('button', { name: 'Register and record payment' }));

		await waitFor(() => expect(submit).toHaveBeenCalledOnce());
		expect(submit.mock.calls[0]?.[0]).toMatchObject({
			member: {
				name: 'Example Member',
				phoneNumber: '+250700000001',
				email: null,
			},
			subscription: {
				membershipPlanId: plan.id,
				startDate: '2030-01-01',
				periodUnit: 'MONTHS',
				periodCount: 1,
			},
			method: 'CASH',
		});
	});
});

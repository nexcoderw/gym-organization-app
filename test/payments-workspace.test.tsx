// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PaymentsWorkspace } from '@/components/payments/payments-workspace';
import type { MembershipPlan, Payment } from '@/lib/contracts';

const payment: Payment = {
	id: '11111111-1111-4111-8111-111111111111',
	receiptNumber: 'PAY-20300101-11111111',
	memberId: '22222222-2222-4222-8222-222222222222',
	memberName: 'Example Member',
	amount: 30_000,
	currency: 'RWF',
	method: 'CASH',
	status: 'CONFIRMED',
	providerReference: null,
	note: null,
	occurredAt: '2030-01-01T08:00:00.000Z',
	confirmedAt: '2030-01-01T08:00:00.000Z',
	voidedAt: null,
	voidReason: null,
	createdAt: '2030-01-01T08:00:00.000Z',
	allocations: [
		{
			subscriptionId: '33333333-3333-4333-8333-333333333333',
			planName: 'Monthly',
			amount: 30_000,
			startDate: '2030-01-01',
			endDate: '2030-01-31',
		},
	],
	refunds: [],
};

const fetchMock = vi.fn<typeof fetch>();
const membershipPlans: MembershipPlan[] = [
	{
		id: '44444444-4444-4444-8444-444444444444',
		name: 'Basic Plan',
		price: 20_000,
		currency: 'RWF',
		description: null,
		status: 'ACTIVE',
		createdAt: '2030-01-01T00:00:00.000Z',
		updatedAt: '2030-01-01T00:00:00.000Z',
		archivedAt: null,
	},
	{
		id: '55555555-5555-4555-8555-555555555555',
		name: 'Legacy Plan',
		price: 15_000,
		currency: 'RWF',
		description: null,
		status: 'ARCHIVED',
		createdAt: '2029-01-01T00:00:00.000Z',
		updatedAt: '2030-01-01T00:00:00.000Z',
		archivedAt: '2030-01-01T00:00:00.000Z',
	},
];
const showModalDescriptor = Object.getOwnPropertyDescriptor(
	HTMLDialogElement.prototype,
	'showModal',
);
const closeDescriptor = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
	Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
		configurable: true,
		value(this: HTMLDialogElement) {
			this.open = true;
		},
	});
	Object.defineProperty(HTMLDialogElement.prototype, 'close', {
		configurable: true,
		value(this: HTMLDialogElement) {
			this.open = false;
		},
	});
});

afterEach(() => {
	cleanup();
	sessionStorage.removeItem('payment-attempt:fixture');
	vi.useRealTimers();
	vi.unstubAllGlobals();
	if (showModalDescriptor)
		Object.defineProperty(HTMLDialogElement.prototype, 'showModal', showModalDescriptor);
	else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
	if (closeDescriptor) Object.defineProperty(HTMLDialogElement.prototype, 'close', closeDescriptor);
	else Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

describe('payment recovery', () => {
	const workspace = (
		<PaymentsWorkspace
			recoveryScope="fixture"
			initialItems={[]}
			initialNextCursor={null}
			initialErrorStatus={null}
			initialToday="2030-01-01"
		/>
	);

	async function submitRegistration(button: string) {
		await waitFor(() =>
			expect(screen.getByRole('button', { name: button }).hasAttribute('disabled')).toBe(false),
		);
		fireEvent.click(screen.getByRole('button', { name: button }));
		fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Example Member' } });
		fireEvent.change(screen.getByLabelText('Phone number'), {
			target: { value: '+250700000001' },
		});
		fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
		await screen.findByRole('option', { name: /Basic Plan/ });
		fireEvent.change(screen.getByLabelText('Membership plan'), {
			target: { value: membershipPlans[0]?.id },
		});
		fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2030-01-01' } });
		fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
		fireEvent.click(screen.getByRole('button', { name: 'Register and record payment' }));
	}

	it('recovers the receipt after a lost response and reload without a second submission', async () => {
		fetchMock
			.mockResolvedValueOnce(Response.json({ items: membershipPlans, nextCursor: null }))
			.mockImplementationOnce(async () => {
				expect(sessionStorage.getItem('payment-attempt:fixture')).toBeTruthy();
				throw new TypeError('Lost response');
			})
			.mockResolvedValueOnce(Response.json({ payment }))
			.mockResolvedValueOnce(Response.json({ items: [payment], nextCursor: null }));
		const first = render(workspace);
		await submitRegistration('New payment');
		await screen.findByRole('button', { name: 'Check payment status' });
		const reference = sessionStorage.getItem('payment-attempt:fixture');
		expect(reference).toMatch(
			/^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
		);
		expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toMatchObject({
			idempotencyKey: reference,
		});
		first.unmount();
		render(workspace);
		fireEvent.click(await screen.findByRole('button', { name: 'Check payment status' }));
		expect(await screen.findByRole('dialog', { name: payment.receiptNumber })).toBeTruthy();
		expect(fetchMock.mock.calls[2]?.[0]).toBe('/api/payments/registrations/status');
		expect(fetchMock.mock.calls[2]?.[1]?.body).toBe(JSON.stringify({ idempotencyKey: reference }));
		const submissions = fetchMock.mock.calls.filter(([url]) => url === '/api/payments/registrations');
		expect(submissions).toHaveLength(1);
		expect(sessionStorage.getItem('payment-attempt:fixture')).toBeNull();
	});

	it('keeps the original key and timestamp after a failed lookup and a still-missing receipt', async () => {
		const plans = { items: membershipPlans, nextCursor: null };
		fetchMock
			.mockResolvedValueOnce(Response.json(plans))
			.mockRejectedValueOnce(new TypeError('Lost response'))
			.mockResolvedValueOnce(Response.json({}, { status: 503 }))
			.mockResolvedValueOnce(Response.json({ payment: null }))
			.mockResolvedValueOnce(Response.json(plans))
			.mockResolvedValueOnce(Response.json(payment, { status: 201 }))
			.mockResolvedValueOnce(Response.json({ items: [payment], nextCursor: null }));
		const first = render(workspace);
		await submitRegistration('New payment');
		await screen.findByRole('button', { name: 'Check payment status' });
		first.unmount();
		render(workspace);
		fireEvent.click(await screen.findByRole('button', { name: 'Check payment status' }));
		await screen.findByText(/Payments are temporarily unavailable/);
		expect(screen.queryByRole('button', { name: 'New payment' })).toBeNull();
		fireEvent.click(screen.getByRole('button', { name: 'Check payment status' }));
		await submitRegistration('Retry payment');
		await waitFor(() => expect(sessionStorage.getItem('payment-attempt:fixture')).toBeNull());
		expect(fetchMock.mock.calls[5]?.[1]?.body).toBe(fetchMock.mock.calls[1]?.[1]?.body);
	});
});

describe('payment status', () => {
	it.each([
		['CONFIRMED', 'Confirmed', 'counts toward gross payments'],
		['PENDING', 'Pending', 'does not prove payment'],
		['FAILED', 'Failed', 'payment failed'],
		['VOIDED', 'Voided', 'payment was voided'],
		['PARTIALLY_REFUNDED', 'Partially refunded', 'unrefunded balance'],
		['REFUNDED', 'Refunded', 'fully refunded'],
	] as const)('shows %s in the amount cell and receipt', async (status, label, explanation) => {
		const refunded = status === 'REFUNDED' || status === 'PARTIALLY_REFUNDED';
		const record: Payment = {
			...payment,
			status,
			method: status === 'PENDING' || status === 'FAILED' ? 'MOBILE_MONEY' : 'CASH',
			confirmedAt: status === 'CONFIRMED' || refunded ? payment.confirmedAt : null,
			voidedAt: status === 'VOIDED' ? payment.createdAt : null,
			refunds: refunded
				? [
						{
							id: '66666666-6666-4666-8666-666666666666',
							amount: status === 'REFUNDED' ? 30_000 : 5_000,
							status: 'CONFIRMED',
							reason: 'Plan cancellation',
							providerReference: null,
							createdAt: '2030-02-01T09:00:00.000Z',
						},
					]
				: [],
		};
		fetchMock.mockResolvedValueOnce(Response.json(record));
		render(
			<PaymentsWorkspace
				recoveryScope="fixture"
				initialItems={[record]}
				initialNextCursor={null}
				initialErrorStatus={null}
				initialToday="2030-02-02"
			/>,
		);

		const amount = screen.getByRole('cell', { name: /30,000 RWF/ });
		expect(within(amount).getByText(label)).toBeTruthy();
		fireEvent.click(screen.getByRole('button', { name: `View receipt ${record.receiptNumber}` }));
		const receipt = await screen.findByRole('dialog', { name: record.receiptNumber });
		expect(within(receipt).getByText(label)).toBeTruthy();
		expect(receipt.textContent).toContain(explanation);
		expect(within(receipt).getByText('Recorded (Kigali)')).toBeTruthy();
		if (refunded) {
			const refund = within(receipt).getByText('Confirmed refund').nextElementSibling;
			expect(refund?.textContent).toContain(status === 'REFUNDED' ? '30,000 RWF' : '5,000 RWF');
			expect(refund?.querySelector('time')?.dateTime).toBe('2030-02-01T09:00:00.000Z');
		}
	});
});

describe('payments ledger search', () => {
	it('searches payments through the backend after three characters', async () => {
		vi.useFakeTimers();
		fetchMock.mockResolvedValueOnce(Response.json({ items: [], nextCursor: null }));
		fetchMock.mockResolvedValueOnce(Response.json({ items: [payment], nextCursor: null }));
		render(
			<PaymentsWorkspace
				recoveryScope="fixture"
				initialItems={[payment]}
				initialNextCursor={null}
				initialErrorStatus={null}
				initialToday="2030-01-21"
			/>,
		);

		fireEvent.click(screen.getByRole('button', { name: 'Search payments' }));
		fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'un' } });
		expect(fetchMock).not.toHaveBeenCalled();
		fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'unknown' } });
		await act(async () => {
			await vi.advanceTimersByTimeAsync(250);
		});
		expect(screen.getByRole('heading', { name: 'No matching payments' })).toBeTruthy();
		expect(String(fetchMock.mock.calls[0]?.[0])).toContain('search=unknown');

		fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'example member' } });
		await act(async () => {
			await vi.advanceTimersByTimeAsync(250);
		});
		expect(
			screen.getByRole('button', { name: `View receipt ${payment.receiptNumber}` }),
		).toBeTruthy();
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(String(fetchMock.mock.calls[1]?.[0])).toContain('search=example+member');
	});

	it('discards closed drafts and applies payment filters in one request', async () => {
		fetchMock.mockResolvedValue(Response.json({ items: [payment], nextCursor: null }));
		render(
			<PaymentsWorkspace
				recoveryScope="fixture"
				initialItems={[payment]}
				initialNextCursor={null}
				initialErrorStatus={null}
				initialToday="2030-01-21"
			/>,
		);

		fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
		let sheet = screen.getByRole('dialog');
		expect(within(sheet).getByRole('button', { name: 'Apply' }).hasAttribute('disabled')).toBe(
			true,
		);
		fireEvent.change(within(sheet).getByLabelText('Status'), { target: { value: 'CONFIRMED' } });
		fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
		expect(fetchMock).not.toHaveBeenCalled();

		fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
		sheet = screen.getByRole('dialog');
		expect((within(sheet).getByLabelText('Status') as HTMLSelectElement).value).toBe('ALL');
		fireEvent.change(within(sheet).getByLabelText('Status'), { target: { value: 'CONFIRMED' } });
		fireEvent.change(within(sheet).getByLabelText('Order'), { target: { value: 'AMOUNT_HIGH' } });
		fireEvent.change(within(sheet).getByLabelText('Payments through'), {
			target: { value: '2030-01-01' },
		});
		fireEvent.change(within(sheet).getByLabelText('Payments from'), {
			target: { value: '2030-02-01' },
		});
		expect(within(sheet).getByRole('button', { name: 'Apply' }).hasAttribute('disabled')).toBe(
			true,
		);
		fireEvent.change(within(sheet).getByLabelText('Payments from'), {
			target: { value: '2030-01-01' },
		});
		fireEvent.click(within(sheet).getByRole('button', { name: 'Apply' }));

		await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
		const request = fetchMock.mock.calls[0]?.[0];
		expect(String(request)).toContain('status=CONFIRMED');
		expect(String(request)).toContain('order=AMOUNT_HIGH');
		expect(String(request)).toContain('fromDate=2030-01-01');
		expect(String(request)).toContain('toDate=2030-01-01');
	});

	it('filters by multiple plans in one request and includes archived plan choices', async () => {
		fetchMock.mockResolvedValue(Response.json({ items: [], nextCursor: null }));
		render(
			<PaymentsWorkspace
				recoveryScope="fixture"
				initialItems={[payment]}
				initialNextCursor={null}
				initialErrorStatus={null}
				initialToday="2030-01-21"
				initialPlans={membershipPlans}
			/>,
		);

		fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
		const sheet = screen.getByRole('dialog');
		const planSelect = within(sheet).getByLabelText('Membership plans') as HTMLSelectElement;
		const selectedPlanIds = new Set(membershipPlans.map((plan) => plan.id));
		for (const option of Array.from(planSelect.options)) {
			option.selected = selectedPlanIds.has(option.value);
		}
		fireEvent.change(planSelect);
		fireEvent.click(within(sheet).getByRole('button', { name: 'Apply' }));

		await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
		const requestUrl = new URL(String(fetchMock.mock.calls[0]?.[0]), 'https://manager.test');
		expect(requestUrl.searchParams.get('membershipPlanIds')).toBe(
			membershipPlans.map((plan) => plan.id).join(','),
		);
	});

	it('shows subscription days and places the receipt action last', () => {
		render(
			<PaymentsWorkspace
				recoveryScope="fixture"
				initialItems={[payment]}
				initialNextCursor={null}
				initialErrorStatus={null}
				initialToday="2030-01-21"
			/>,
		);

		const table = screen.getByRole('table', { name: 'Payments for the current gym' });
		const headers = within(table).getAllByRole('columnheader');
		expect(headers.map((header) => header.textContent)).toEqual([
			'Member',
			'Plan',
			'Start date',
			'Days left',
			'Recorded on',
			'Method',
			'Amount',
			'Receipt action',
		]);
		const remaining = table.querySelector('[data-tone="soon"]');
		expect(remaining?.textContent).toContain('10 days left');
		expect(
			within(table).getByRole('button', { name: `View receipt ${payment.receiptNumber}` }),
		).toBeTruthy();
	});
});

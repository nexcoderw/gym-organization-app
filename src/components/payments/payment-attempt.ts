import { z } from 'zod';

// UUIDv7 carries the original millisecond timestamp alongside 74 random bits.
// Only this reference survives reload. The server still chooses the ledger time.
export function newPaymentReference(): string {
	const time = Date.now().toString(16).padStart(12, '0');
	return `${time.slice(0, 8)}-${time.slice(8)}-7${crypto.randomUUID().slice(15)}`;
}

export function attemptTime(reference: string): string {
	const uuid = z.uuidv7().parse(reference);
	return new Date(Number.parseInt(uuid.slice(0, 13).replace('-', ''), 16)).toISOString();
}

export function readPaymentReference(scope: string): string | null {
	const value = sessionStorage.getItem(`payment-attempt:${scope}`);
	return value === null ? null : z.uuidv7().parse(value);
}

export function savePaymentReference(scope: string, reference: string): void {
	const previous = readPaymentReference(scope);
	if (previous !== null && previous !== reference) throw new Error('Unresolved payment.');
	sessionStorage.setItem(`payment-attempt:${scope}`, reference);
}

export function clearPaymentReference(scope: string, reference: string): void {
	if (readPaymentReference(scope) === reference) {
		sessionStorage.removeItem(`payment-attempt:${scope}`);
	}
}

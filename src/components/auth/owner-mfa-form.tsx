'use client';

import { LockPasswordIcon, ShieldKeyIcon, RefreshIcon } from '@hugeicons/core-free-icons';
import { useEffect, useState, type FormEvent } from 'react';

import { Button } from '@/components/shared/button';
import { Input } from '@/components/shared/input';
import { mfaResultSchema, type MfaChallenge } from '@/lib/contracts';
import styles from './login-form.module.css';

interface Props {
	initial: MfaChallenge;
	restart: () => void;
	complete: () => void;
}

export function OwnerMfaForm({ initial, restart, complete }: Props) {
	const [challenge, setChallenge] = useState(initial);
	const [busy, setBusy] = useState(false);
	const [expired, setExpired] = useState(false);
	const [recovery, setRecovery] = useState(false);
	const [error, setError] = useState('');
	const [codes, setCodes] = useState<string[]>([]);
	useEffect(() => {
		const timer = setTimeout(
			() => setExpired(true),
			Math.max(0, Date.parse(challenge.expiresAt) - Date.now()),
		);
		return () => clearTimeout(timer);
	}, [challenge]);

	async function verify(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (busy || expired) return;
		const form = event.currentTarget;
		const code = new FormData(form).get('code');
		form.reset();
		setBusy(true);
		setError('');
		try {
			const response = await fetch('/api/auth/mfa/verify', {
				method: 'POST',
				cache: 'no-store',
				redirect: 'error',
				signal: AbortSignal.timeout(55000),
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ code, challengeToken: challenge.challengeToken }),
			});
			if (!response.ok) {
				setError(
					response.status === 429
						? 'Too many attempts. Wait five minutes and restart.'
						: response.status === 401
							? 'Check your code or restart. Each authenticator code works only once.'
							: 'Verification is unavailable. Try again.',
				);
				return;
			}
			const result = mfaResultSchema.parse(await response.json());
			if (result.status === 'mfa_required') {
				setChallenge(result);
				setRecovery(false);
			} else if (result.recoveryCodes) {
				setCodes(result.recoveryCodes);
			} else complete();
		} catch {
			setError('Verification could not be confirmed. Restart to try again.');
		} finally {
			setBusy(false);
		}
	}

	if (codes.length)
		return (
			<section className={styles.form}>
				<div className={styles.heading}>
					<h1>Save your recovery codes</h1>
					<p>
						Store these somewhere safe, separate from your phone. Each code works once. You won’t
						see them again.
					</p>
				</div>
				<ul className={styles.codes}>
					{codes.map((value, index) => (
						<li key={index}>
							<code>{value}</code>
						</li>
					))}
				</ul>
				<Button width="full" icon={ShieldKeyIcon} onClick={complete}>
					I’ve saved my codes
				</Button>
			</section>
		);

	if (expired && !busy)
		return (
			<div className={styles.form}>
				<p role="alert">Verification expired. Start again to get a new challenge.</p>
				<Button icon={RefreshIcon} onClick={restart}>
					Start again
				</Button>
			</div>
		);
	return (
		<form className={styles.form} onSubmit={verify}>
			<div className={styles.heading}>
				<h1>
					{challenge.setupKey
						? 'Set up your authenticator'
						: recovery
							? 'Recover access'
							: 'Verify your sign-in'}
				</h1>
				{challenge.setupKey ? (
					<>
						<p>
							In your authenticator app, add a time-based account for this gym. Enter this setup
							key, then type the six-digit code.
						</p>
						<code className={styles.key}>{challenge.setupKey}</code>
					</>
				) : (
					<p>
						{recovery
							? 'Enter one saved code to replace your authenticator. This signs out other sessions.'
							: 'Enter the current code from your authenticator app.'}
					</p>
				)}
			</div>
			<Input
				key={String(recovery)}
				name="code"
				icon={LockPasswordIcon}
				label={recovery ? 'Recovery code' : 'Authenticator code'}
				inputMode={recovery ? 'text' : 'numeric'}
				type={recovery ? 'password' : 'text'}
				autoComplete={recovery ? 'off' : 'one-time-code'}
				autoCapitalize="none"
				spellCheck={false}
				pattern={recovery ? '[a-f0-9]{32}' : '[0-9]{6}'}
				maxLength={recovery ? 32 : 6}
				required
				disabled={busy}
				error={error}
			/>

			<Button type="submit" width="full" pending={busy} icon={ShieldKeyIcon}>
				Verify code
			</Button>
			{!challenge.setupKey && (
				<Button
					variant="secondary"
					width="full"
					icon={LockPasswordIcon}
					disabled={busy}
					onClick={() => {
						setRecovery(!recovery);
						setError('');
					}}
				>
					{recovery ? 'Use authenticator instead' : 'Use a recovery code'}
				</Button>
			)}
			<Button variant="secondary" width="full" icon={RefreshIcon} disabled={busy} onClick={restart}>
				Start again
			</Button>
		</form>
	);
}

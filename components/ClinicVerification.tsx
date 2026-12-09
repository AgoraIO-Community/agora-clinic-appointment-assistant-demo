'use client';

import { useEffect, useState } from 'react';
import { Button } from './ui/button';

export type ClinicVerificationState = { status: 'unverified' | 'pending' | 'verified' | 'unavailable'; maskedEmail?: string; expiresAt?: number };
type VerificationResult = {
  status: 'verification_sent' | 'verified' | 'invalid_code' | 'rate_limited' | 'unavailable' | 'contact_required' | 'code_already_used';
  retryAfterSeconds?: number;
};

export function ClinicVerification({ session, verification, available, onVerified }: {
  session: string;
  verification?: ClinicVerificationState;
  available: boolean;
  onVerified: () => void;
}) {
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (verification?.status !== 'verified' || !verification.expiresAt) return;
    const timer = window.setTimeout(onVerified, Math.max(0, verification.expiresAt - Date.now()) + 100);
    return () => window.clearTimeout(timer);
  }, [verification?.status, verification?.expiresAt, onVerified]);

  async function submit(action: 'request' | 'verify') {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/clinic/identity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}` },
        body: JSON.stringify({ action, ...(action === 'verify' ? { code } : {}) }),
      });
      const result = await response.json() as VerificationResult;
      if (response.ok && result.status === 'verified') {
        setCode('');
        setMessage('Email verified. Ask the receptionist to find your appointments.');
        onVerified();
      } else if (response.ok && result.status === 'verification_sent') {
        setSent(true);
        setMessage('Check your email for a verification code.');
      } else if (result.status === 'invalid_code') {
        setMessage('That code could not be verified. Check the code or request a new one.');
      } else if (result.status === 'rate_limited') {
        setMessage(`Please wait${result.retryAfterSeconds ? ` ${result.retryAfterSeconds} seconds` : ' a moment'} before trying again.`);
      } else if (result.status === 'contact_required') {
        setMessage('End this call and start again with your booking email to verify access.');
      } else if (result.status === 'code_already_used') {
        setMessage('That code was already used. Continue in your original call, or wait 15 minutes before requesting another code.');
      } else {
        setMessage('Email verification is unavailable. Your existing appointments remain private. Please try again later.');
      }
    } catch {
      setMessage('Could not reach email verification. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (verification?.status === 'verified') {
    return <p className="clinic-verification-status" role="status">Email verified for this call. Ask to check, reschedule or cancel your appointment.</p>;
  }

  return (
    <section className="clinic-verification" aria-label="Verify access to your appointments">
      <h3>Have an appointment already?</h3>
      <p>Verify {verification?.maskedEmail ?? 'your email'} to access your appointments. Keep the code here; there is no need to say it aloud.</p>
      {available ? <>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void submit('request')}>
          {sent || verification?.status === 'pending' ? 'Send a new code' : 'Send verification code'}
        </Button>
        {sent || verification?.status === 'pending' ? (
          <form className="clinic-code-form" onSubmit={event => { event.preventDefault(); void submit('verify'); }}>
            <label htmlFor="clinic-verification-code">Email verification code
              <input id="clinic-verification-code" className="ag-input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
                value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} disabled={busy} required />
            </label>
            <Button type="submit" size="sm" disabled={busy || !/^\d{6}$/.test(code)}>Verify email</Button>
          </form>
        ) : null}
      </> : <p>Email verification is not available in this demo configuration. Existing appointments cannot be accessed.</p>}
      {message ? <p role="status">{message}</p> : null}
    </section>
  );
}

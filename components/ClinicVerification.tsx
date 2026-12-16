'use client';

import { useEffect, useState } from 'react';
import { Button } from './ui/button';

export type ClinicVerificationState = { status: 'unverified' | 'pending' | 'verified' | 'unavailable'; maskedEmail?: string; expiresAt?: number };
type VerificationResult = {
  status: 'verification_sent' | 'verified' | 'invalid_code' | 'rate_limited' | 'unavailable' | 'contact_required' | 'code_already_used';
  retryAfterSeconds?: number;
  identity: ClinicVerificationState;
};

export function ClinicVerification({ session, verification, available, onIdentityChange, onRefresh, replacementEmail }: {
  session: string;
  verification?: ClinicVerificationState;
  available: boolean;
  onIdentityChange: (identity: ClinicVerificationState) => void;
  onRefresh: () => void;
  replacementEmail?: string;
}) {
  const [code, setCode] = useState('');
  const [expanded, setExpanded] = useState(false);
  const awaitingCode = verification?.status === 'pending';
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!verification?.expiresAt) return;
    const timer = window.setTimeout(onRefresh, Math.max(0, verification.expiresAt - Date.now()) + 100);
    return () => window.clearTimeout(timer);
  }, [verification?.expiresAt, onRefresh]);

  async function submit(action: 'request' | 'verify') {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/clinic/identity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}` },
        body: JSON.stringify({ action, ...(action === 'verify' ? { code } : {}),
          ...(replacementEmail ? { purpose: 'change_email', newEmail: replacementEmail } : {}) }),
      });
      const result = await response.json() as VerificationResult;
      if (response.ok && result.status === 'verified') {
        setCode('');
        setMessage('');
        onIdentityChange(result.identity);
      } else if (response.ok && result.status === 'verification_sent') {
        setCode('');
        onIdentityChange(result.identity);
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
    if (replacementEmail) return <p className="clinic-verification-status" role="status">New email verified.</p>;
    return <p className="clinic-verification-status" role="status">Email verified for this call. Ask to check, reschedule or cancel your appointment.</p>;
  }

  if (!awaitingCode && !expanded && !replacementEmail) {
    return <Button type="button" variant="outline" size="sm" onClick={() => setExpanded(true)}>
      Verify an existing appointment
    </Button>;
  }

  return (
    <section className="clinic-verification" aria-label="Verify access to your appointments">
      {!replacementEmail && <h3>{awaitingCode ? 'Enter your email code' : 'Verify your booking email'}</h3>}
      {available ? <>
        {awaitingCode ? <>
          <p>Enter the six-digit code sent to {verification.maskedEmail ?? 'your booking email'}.</p>
          <form className="clinic-code-form" onSubmit={event => { event.preventDefault(); void submit('verify'); }}>
            <label htmlFor="clinic-verification-code">Email verification code
              <input id="clinic-verification-code" className="ag-input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
                autoFocus value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} disabled={busy} required />
            </label>
            <Button type="submit" size="sm" disabled={busy || !/^\d{6}$/.test(code)}>Verify email</Button>
          </form>
        </> : replacementEmail ? null : <p>Request a code at {verification?.maskedEmail ?? 'your booking email'} to access your appointments.</p>}
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void submit('request')}>
          {awaitingCode ? 'Send a new code' : 'Send verification code'}
        </Button>
      </> : <p>Email verification is not available in this demo configuration. Existing appointments cannot be accessed.</p>}
      {message ? <p role="status">{message}</p> : null}
      {!awaitingCode && !replacementEmail ? <button type="button" className="clinic-text-action" onClick={() => setExpanded(false)}>Close</button> : null}
    </section>
  );
}

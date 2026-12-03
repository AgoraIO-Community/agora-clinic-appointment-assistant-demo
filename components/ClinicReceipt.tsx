'use client';

import { useState } from 'react';
import { CalendarPlus, CheckCircle2 } from 'lucide-react';
import { CLINIC_ADDRESS, CLINIC_DEPARTMENTS, CLINIC_NAME, VISIT_TYPES, formatSlot, googleCalendarUrl, type Appointment } from '@/lib/clinic-schedule';
import { Button } from './ui/button';

export function ClinicReceipt({ appointment }: { appointment: Appointment }) {
  const [status, setStatus] = useState<'pending' | 'added' | 'skipped'>('pending');
  const [copied, setCopied] = useState(false);
  async function copyReference() {
    try {
      await navigator.clipboard.writeText(appointment.reference);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  const reference = (
    <div>
      <dt>Booking reference</dt>
      <dd>{appointment.reference} <Button size="sm" variant="ghost" onClick={copyReference}>{copied ? 'Copied' : 'Copy'}</Button></dd>
    </div>
  );
  const preparation = 'Bring a current medication list and any referral or visit documents the clinic requested.';
  const calendar = (
    <Button asChild variant="outline">
      <a href={googleCalendarUrl(appointment)} target="_blank" rel="noopener noreferrer">
        <CalendarPlus aria-hidden="true" /> Add to Google Calendar
      </a>
    </Button>
  );
  return (
    <article className="clinic-card" aria-label="Appointment summary">
      <h3><CheckCircle2 aria-hidden="true" /> Appointment summary</h3>
      <dl className="clinic-summary">
        <div><dt>Patient</dt><dd>{appointment.patientName}</dd></div>
        {appointment.phoneLastFour ? <div><dt>Contact</dt><dd>Phone ending in {appointment.phoneLastFour}</dd></div> : null}
        <div><dt>Visit</dt><dd>{CLINIC_DEPARTMENTS[appointment.department]} · {VISIT_TYPES[appointment.visitType]}</dd></div>
        <div><dt>When</dt><dd><time dateTime={appointment.startsAt}>{formatSlot(appointment)}</time></dd></div>
        <div className="clinic-summary-address"><dt>Where</dt><dd>{CLINIC_NAME}<br />{CLINIC_ADDRESS}</dd></div>
        {reference}
        {status !== 'pending' ? (
          <div><dt>Google Calendar</dt><dd>{status === 'added' ? 'Added (user confirmed)' : 'Skipped'}</dd></div>
        ) : null}
      </dl>
      <p>{preparation}</p>
      {status !== 'added' ? (
        <div className="clinic-actions">
          {calendar}
          <Button variant="ghost" onClick={() => setStatus('added')}>I added it</Button>
          {status === 'pending' ? <Button variant="ghost" onClick={() => setStatus('skipped')}>Skip</Button> : null}
        </div>
      ) : null}
    </article>
  );
}

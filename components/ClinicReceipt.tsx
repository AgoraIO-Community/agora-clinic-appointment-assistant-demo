'use client';

import { useState } from 'react';
import { CalendarPlus, CheckCircle2, Clock3, XCircle } from 'lucide-react';
import { CLINIC_ADDRESS, CLINIC_DEPARTMENTS, CLINIC_NAME, VISIT_TYPES, formatSlot, googleCalendarUrl, type Appointment } from '@/lib/clinic-schedule';
import { Button } from './ui/button';

export function ClinicReceipt({ appointment, compact = false }: { appointment: Appointment; compact?: boolean }) {
  const [status, setStatus] = useState<'pending' | 'added' | 'skipped'>('pending');
  const [copied, setCopied] = useState(false);
  const cancelled = appointment.status === 'cancelled';
  const pending = appointment.status === 'pending';
  const isCal = appointment.provider === 'cal';
  const StatusIcon = cancelled ? XCircle : pending ? Clock3 : CheckCircle2;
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
  if (compact) return <article className="clinic-compact-receipt" aria-label="Appointment summary">
    <span className="clinic-status-chip"><StatusIcon aria-hidden="true" />{cancelled ? 'Cancelled' : pending ? 'Awaiting confirmation' : 'Booked'}</span>
    <h3><time dateTime={appointment.startsAt}>{formatSlot(appointment)}</time></h3>
    <p>{appointment.patientName} · {appointment.intakeRecorded === false ? 'Clinic appointment' : `${CLINIC_DEPARTMENTS[appointment.department]} · ${VISIT_TYPES[appointment.visitType]}`}</p>
    {appointment.reasonForVisit ? <p className="clinic-compact-reason">{appointment.reasonForVisit}</p> : null}
    <details className="clinic-secondary-details"><summary>Appointment details</summary>
      <dl className="clinic-summary"><div className="clinic-summary-address"><dt>Where</dt><dd>{isCal ? appointment.location || 'See your booking email for the location.' : `${CLINIC_NAME} · ${CLINIC_ADDRESS}`}</dd></div>{reference}</dl>
      <p>{cancelled ? 'This appointment is no longer scheduled.' : isCal ? pending ? 'The calendar provider has not confirmed this appointment yet.' : 'Saved to the demo clinic calendar. No medical care is provided.' : preparation}</p>
      {!isCal && !cancelled ? <div className="clinic-actions">{calendar}</div> : null}
    </details>
  </article>;
  return (
    <article className="clinic-card" aria-label="Appointment summary">
      <h3><StatusIcon aria-hidden="true" /> {cancelled ? 'Appointment cancelled' : pending ? 'Appointment awaiting confirmation' : 'Appointment summary'}</h3>
      <dl className="clinic-summary">
        <div><dt>Status</dt><dd>{cancelled ? 'Cancelled' : pending ? 'Pending' : 'Booked'}</dd></div>
        <div><dt>Patient</dt><dd>{appointment.patientName}</dd></div>
        {appointment.phoneLastFour ? <div><dt>Contact</dt><dd>Phone ending in {appointment.phoneLastFour}</dd></div> : null}
        <div><dt>Visit</dt><dd>{appointment.intakeRecorded === false ? 'Clinic appointment' : <>{CLINIC_DEPARTMENTS[appointment.department]} · {VISIT_TYPES[appointment.visitType]}</>}</dd></div>
        <div><dt>When</dt><dd><time dateTime={appointment.startsAt}>{formatSlot(appointment)}</time></dd></div>
        <div className="clinic-summary-address"><dt>Where</dt><dd>{isCal ? appointment.location || 'See your booking email for the location.' : <>{CLINIC_NAME}<br />{CLINIC_ADDRESS}</>}</dd></div>
        {appointment.reasonForVisit ? <div className="clinic-summary-reason"><dt>Reason for visit</dt><dd>{appointment.reasonForVisit}</dd></div> : null}
        {reference}
        {!isCal && status !== 'pending' ? (
          <div><dt>Google Calendar</dt><dd>{status === 'added' ? 'Added (user confirmed)' : 'Skipped'}</dd></div>
        ) : null}
      </dl>
      {cancelled ? <p>This appointment is no longer scheduled. Ask the receptionist to find a new time.</p>
        : isCal ? <p>{pending ? 'The calendar provider has not confirmed this appointment yet.' : 'Saved through Cal.com to the demo clinic calendar.'} No medical care is provided.</p>
          : <p>{preparation}</p>}
      {!isCal && !cancelled && status !== 'added' ? (
        <div className="clinic-actions">
          {calendar}
          <Button variant="ghost" onClick={() => setStatus('added')}>I added it</Button>
          {status === 'pending' ? <Button variant="ghost" onClick={() => setStatus('skipped')}>Skip</Button> : null}
        </div>
      ) : null}
    </article>
  );
}

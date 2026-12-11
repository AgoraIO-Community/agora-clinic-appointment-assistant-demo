'use client';

import { useState } from 'react';
import { CheckCircle2, Clock3, XCircle } from 'lucide-react';
import { containsWebAddress } from '@/lib/clinic-intake';
import { CLINIC_DEPARTMENTS, VISIT_TYPES, formatSlot, type Appointment } from '@/lib/clinic-schedule';
import { Button } from './ui/button';

function appointmentLocation(value?: string) {
  const match = value?.match(/https?:\/\/[^\s<>"]+/i);
  if (!value) return 'See your booking email for the location.';
  if (!match && !containsWebAddress(value)) return value;
  const url = match && URL.parse(match[0]);
  if (url?.protocol !== 'https:' || url.username || url.password) return 'Contact the front desk for the location.';
  return <a className="underline" href={url.href} target="_blank" rel="noopener noreferrer">Open appointment location</a>;
}

export function ClinicReceipt({ appointment, compact = false }: { appointment: Appointment; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const cancelled = appointment.status === 'cancelled';
  const pending = appointment.status === 'pending';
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
  if (compact) return <article className="clinic-compact-receipt" aria-label="Appointment summary">
    <span className="clinic-status-chip"><StatusIcon aria-hidden="true" />{cancelled ? 'Cancelled' : pending ? 'Awaiting confirmation' : 'Booked'}</span>
    <h3><time dateTime={appointment.startsAt}>{formatSlot(appointment)}</time></h3>
    <p>{appointment.patientName} · {appointment.intakeRecorded === false ? 'Clinic appointment' : `${CLINIC_DEPARTMENTS[appointment.department]} · ${VISIT_TYPES[appointment.visitType]}`}</p>
    {appointment.reasonForVisit ? <p className="clinic-compact-reason">{appointment.reasonForVisit}</p> : null}
    <details className="clinic-secondary-details"><summary>Appointment details</summary>
      <dl className="clinic-summary"><div className="clinic-summary-address"><dt>Where</dt><dd>{appointmentLocation(appointment.location)}</dd></div>{reference}</dl>
      <p>{cancelled ? 'This appointment is no longer scheduled.' : pending ? 'The calendar provider has not confirmed this appointment yet.' : 'Saved to the demo clinic calendar. No medical care is provided.'}</p>
    </details>
  </article>;
  return (
    <article className="clinic-card" aria-label="Appointment summary">
      <h3><StatusIcon aria-hidden="true" /> {cancelled ? 'Appointment cancelled' : pending ? 'Appointment awaiting confirmation' : 'Appointment summary'}</h3>
      <dl className="clinic-summary">
        <div><dt>Status</dt><dd>{cancelled ? 'Cancelled' : pending ? 'Pending' : 'Booked'}</dd></div>
        <div><dt>Patient</dt><dd>{appointment.patientName}</dd></div>
        <div><dt>Visit</dt><dd>{appointment.intakeRecorded === false ? 'Clinic appointment' : <>{CLINIC_DEPARTMENTS[appointment.department]} · {VISIT_TYPES[appointment.visitType]}</>}</dd></div>
        <div><dt>When</dt><dd><time dateTime={appointment.startsAt}>{formatSlot(appointment)}</time></dd></div>
        <div className="clinic-summary-address"><dt>Where</dt><dd>{appointmentLocation(appointment.location)}</dd></div>
        {appointment.reasonForVisit ? <div className="clinic-summary-reason"><dt>Reason for visit</dt><dd>{appointment.reasonForVisit}</dd></div> : null}
        {reference}
      </dl>
      {cancelled ? <p>This appointment is no longer scheduled. Ask the receptionist to find a new time.</p>
        : <p>{pending ? 'The calendar provider has not confirmed this appointment yet.' : 'Saved through Cal.com to the demo clinic calendar.'} No medical care is provided.</p>}
    </article>
  );
}

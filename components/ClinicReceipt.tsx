'use client';

import { useState } from 'react';
import { CalendarPlus, CheckCircle2 } from 'lucide-react';
import { CLINIC_ADDRESS, CLINIC_DEPARTMENTS, CLINIC_NAME, VISIT_TYPES, formatSlot, googleCalendarUrl, type Appointment } from '@/lib/clinic-schedule';
import { Button } from './ui/button';

export type CalendarStatus = 'pending' | 'added' | 'skipped';

export function ClinicReceipt({ appointment, status, setStatus }: {
  appointment: Appointment;
  status: CalendarStatus;
  setStatus: (status: CalendarStatus) => void;
}) {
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
  if (status === 'pending') {
    return (
      <section className="clinic-card" aria-label="Calendar confirmation">
        <h3>Appointment booked</h3>
        <p>{formatSlot(appointment)} · {CLINIC_DEPARTMENTS[appointment.department]} · {VISIT_TYPES[appointment.visitType]}</p>
        <p>{CLINIC_ADDRESS}</p>
        <dl>{reference}</dl>
        <p>{preparation}</p>
        <p>Save the event in Google Calendar, then come back to confirm.</p>
        <div className="clinic-actions">
          {calendar}
          <Button onClick={() => setStatus('added')}>I added it</Button>
          <Button variant="ghost" onClick={() => setStatus('skipped')}>Skip</Button>
        </div>
      </section>
    );
  }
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
        <div><dt>Google Calendar</dt><dd>{status === 'added' ? 'Added (user confirmed)' : 'Skipped'}</dd></div>
      </dl>
      <p>{preparation}</p>
      {status === 'skipped' ? (
        <div className="clinic-actions">
          {calendar}
          <Button variant="ghost" onClick={() => setStatus('added')}>I added it</Button>
        </div>
      ) : null}
    </article>
  );
}

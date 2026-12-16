'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { CLINIC_DEPARTMENTS, VISIT_TYPES, clinicSearchDateRange } from '@/lib/clinic-schedule';
import { MAX_VISIT_REASON } from '@/lib/clinic-intake';
import { ClinicVerification, type ClinicVerificationState } from './ClinicVerification';
import type { ClinicSnapshot } from './clinic-snapshot-sync';
import { Button } from './ui/button';

export type VisitAction = (action: string, fields?: Record<string, unknown>, verifiedContact?: { email: string; expiresAt: number }) => void;

export function ClinicVisitEditor({ edit, session, pending, onAction, error }: {
  edit: NonNullable<ClinicSnapshot['edit']>;
  session: string;
  pending: boolean;
  onAction: VisitAction;
  error?: ReactNode;
}) {
  const [newEmail, setNewEmail] = useState('');
  const [changingEmail, setChangingEmail] = useState(false);
  const [verification, setVerification] = useState<ClinicVerificationState>();
  const clearVerification = useCallback(() => setVerification(undefined), []);
  const { min, max } = clinicSearchDateRange();
  const needsVerification = changingEmail && verification?.status !== 'verified';
  const withVisit = !!edit.department && !!edit.visitType;
  return <div className="clinic-edit">
    <form id="clinic-details-form" onSubmit={event => {
      event.preventDefault();
      if (pending || needsVerification) return;
      const fields = Object.fromEntries(new FormData(event.currentTarget));
      onAction('edit_visit', { input: {
        ...fields, version: edit.version, reference: edit.reference, slotId: edit.slotId,
        ...(changingEmail ? { newEmail } : {}),
      } }, changingEmail && verification?.expiresAt ? { email: newEmail.trim(), expiresAt: verification.expiresAt } : undefined);
    }}>
      <fieldset className="clinic-edit-fields" disabled={pending}>
        <label>Patient name
          <input required maxLength={100} name="patientName" autoComplete="name" defaultValue={edit.patientName} />
        </label>
        <div className="clinic-edit-email">
          <span>{edit.maskedEmail}</span>
          <button className="clinic-text-action" type="button" onClick={() => {
            setChangingEmail(!changingEmail);
            setNewEmail('');
            clearVerification();
          }}>{changingEmail ? 'Keep email' : 'Change email'}</button>
        </div>
        {changingEmail && <label>New email
          <input required type="email" maxLength={254} autoComplete="email" value={newEmail}
            onChange={event => { setNewEmail(event.target.value); clearVerification(); }} />
        </label>}
        {withVisit && <>
          <label>Department
            <select name="department" defaultValue={edit.department}>
              {Object.entries(CLINIC_DEPARTMENTS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <label>Visit type
            <select name="visitType" defaultValue={edit.visitType}>
              {Object.entries(VISIT_TYPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          {edit.slotId && <><label>Date
            <input required type="date" min={min} max={max} name="date" defaultValue={edit.date} />
          </label>
          <label>Boston time
            <input required type="time" name="time" min="09:00" max="16:30" defaultValue={edit.time} />
          </label></>}
          <label>Visit note (optional)
            <textarea rows={2} maxLength={MAX_VISIT_REASON} name="reasonForVisit"
              defaultValue={edit.reasonForVisit} placeholder="Leave blank for no note" />
          </label>
        </>}
      </fieldset>
    </form>
    {changingEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail.trim()) &&
      <ClinicVerification session={session} available key={newEmail} replacementEmail={newEmail}
        verification={verification} onIdentityChange={setVerification} onRefresh={clearVerification} />}
    {edit.reference && <p className="clinic-scheduler-hint">Your current appointment stays booked until you confirm a change.</p>}
    {error && <div role="alert" className="clinic-workspace-error">{error}</div>}
    <div className="clinic-edit-actions">
      <Button type="submit" form="clinic-details-form" disabled={pending || needsVerification}>
        {pending ? 'Checking…' : edit.slotId ? 'Review changes' : withVisit ? 'Save details' : 'Save contact'}
      </Button>
      <button className="clinic-text-action" type="button" disabled={pending}
        onClick={() => onAction('close_editor', { version: edit.version })}>Back</button>
    </div>
  </div>;
}

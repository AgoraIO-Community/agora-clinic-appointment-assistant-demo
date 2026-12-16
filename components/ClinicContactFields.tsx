'use client';

import type { ClinicContact } from '@/lib/clinic-identity';

export type { ClinicContact };

export function ClinicContactFields({ contact, onChange, disabled = false, errors }: {
  contact: ClinicContact;
  errors?: Partial<ClinicContact>;
  onChange: (contact: ClinicContact) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="clinic-contact" disabled={disabled}>
      <legend>Your appointment contact</legend>
      <p>Use a sample patient name and an email you can access. Confirmed bookings create real demo calendar events and may send email.</p>
      <div className="clinic-contact-fields">
        <div>
          <label htmlFor="clinic-patient-name">Patient name</label>
          <input id="clinic-patient-name" className="ag-input" autoComplete="name" maxLength={100} value={contact.patientName}
            aria-invalid={!!errors?.patientName} aria-describedby={errors?.patientName ? 'clinic-patient-name-error' : undefined}
            onChange={event => onChange({ ...contact, patientName: event.target.value })} required />
          {errors?.patientName && <p id="clinic-patient-name-error" role="alert">{errors.patientName}</p>}
        </div>
        <div>
          <label htmlFor="clinic-patient-email">Email</label>
          <input id="clinic-patient-email" className="ag-input" type="email" autoComplete="email" maxLength={254} value={contact.email}
            aria-invalid={!!errors?.email} aria-describedby={errors?.email ? 'clinic-patient-email-error' : undefined}
            onChange={event => onChange({ ...contact, email: event.target.value })} required />
          {errors?.email && <p id="clinic-patient-email-error" role="alert">{errors.email}</p>}
        </div>
      </div>
      <p className="demo-note">Returning for an appointment? Verify your email during the call to view or change it. You do not need a booking reference.</p>
    </fieldset>
  );
}

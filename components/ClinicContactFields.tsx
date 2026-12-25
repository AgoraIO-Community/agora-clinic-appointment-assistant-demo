'use client';

import type { ClinicContact } from '@/lib/clinic-identity';

export type { ClinicContact };

export function ClinicContactFields({ contact, onChange, disabled = false, errors, bookingEnabled, optional = false }: {
  contact: ClinicContact;
  bookingEnabled: boolean;
  optional?: boolean;
  errors?: Partial<ClinicContact>;
  onChange: (contact: ClinicContact) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="clinic-contact" disabled={disabled}>
      <legend className="sr-only">Your appointment contact</legend>
      <div className="clinic-contact-fields">
        <div>
          <label htmlFor="clinic-patient-name">Patient name <span>{optional ? '(optional)' : '(sample)'}</span></label>
          <input id="clinic-patient-name" className="ag-input" placeholder="Alex Morgan" autoComplete="name" maxLength={100} value={contact.patientName}
            aria-invalid={!!errors?.patientName} aria-describedby={errors?.patientName ? 'clinic-patient-name-error' : undefined}
            onChange={event => onChange({ ...contact, patientName: event.target.value })} required={!optional} />
          {errors?.patientName && <p id="clinic-patient-name-error" role="alert">{errors.patientName}</p>}
        </div>
        <div>
          <label htmlFor="clinic-patient-email">Email <span>{optional ? '(optional)' : '(required)'}</span></label>
          <input id="clinic-patient-email" className="ag-input" type="email" placeholder="you@example.com" autoComplete="email" maxLength={254} value={contact.email}
            aria-invalid={!!errors?.email} aria-describedby={errors?.email ? 'clinic-patient-email-error' : undefined}
            onChange={event => onChange({ ...contact, email: event.target.value })} required={!optional} />
          {errors?.email && <p id="clinic-patient-email-error" role="alert">{errors.email}</p>}
        </div>
      </div>
      {bookingEnabled && <p className="demo-note">{optional ? 'Add these details before confirming a new appointment. Use an email you can access for existing-visit verification.' : 'Use an email you can access. Verify it during the call to manage an existing visit.'}</p>}
    </fieldset>
  );
}

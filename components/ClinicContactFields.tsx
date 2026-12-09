'use client';

export type ClinicContact = { patientName: string; email: string };

export function ClinicContactFields({ contact, onChange, disabled = false }: {
  contact: ClinicContact;
  onChange: (contact: ClinicContact) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="clinic-contact" disabled={disabled}>
      <legend>Your appointment contact</legend>
      <p>Use a sample patient name and an email you can access. Confirmed bookings create real demo calendar events and may send email.</p>
      <div className="clinic-contact-fields">
        <label htmlFor="clinic-patient-name">
          Patient name
          <input id="clinic-patient-name" className="ag-input" autoComplete="name" maxLength={100} value={contact.patientName}
            onChange={event => onChange({ ...contact, patientName: event.target.value })} required />
        </label>
        <label htmlFor="clinic-patient-email">
          Email
          <input id="clinic-patient-email" className="ag-input" type="email" autoComplete="email" maxLength={254} value={contact.email}
            onChange={event => onChange({ ...contact, email: event.target.value })} required />
        </label>
      </div>
      <p className="demo-note">Returning for an appointment? Verify your email during the call to view or change it. You do not need a booking reference.</p>
    </fieldset>
  );
}

'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3 } from 'lucide-react';
import type { ClinicSnapshot } from './clinic-snapshot-sync';
import { Button } from './ui/button';
import { ClinicReceipt } from './ClinicReceipt';
import { clinicSearchDateRange, CLINIC_TIME_ZONE, CLINIC_DEPARTMENTS, VISIT_TYPES, formatSlot, type Appointment, type Slot, type SlotSearch } from '@/lib/clinic-schedule';

const dayDate = (value: string) => new Date(`${value}T12:00:00Z`);
const dayKey = (value: Date) => value.toISOString().slice(0, 10);
const shiftDay = (value: string, amount: number) => { const date = dayDate(value); date.setUTCDate(date.getUTCDate() + amount); return dayKey(date); };
const dateLabel = (value: string, long = false) => new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', weekday: long ? 'long' : 'short', month: 'short', day: 'numeric', ...(long ? { year: 'numeric' } as const : {}),
}).format(dayDate(value));

export function ClinicAppointmentWorkspace({
  active, bookingReview, onConfirm, options = [], selectedSlot, appointment, appointments = [], search,
  checking = false, pending = false, offerExpired = false, offerTruncated = false, availabilityPending = false, error, onSelectSlot, onRequestDate, verification, sync,
}: {
  active: boolean; bookingReview?: ClinicSnapshot['bookingReview']; onConfirm?: (id: string) => void; options?: Slot[]; selectedSlot?: Slot; appointment?: Appointment; appointments?: Appointment[];
  search?: SlotSearch; patientName?: string; checking?: boolean; pending?: boolean; offerExpired?: boolean;
  offerTruncated?: boolean; availabilityPending?: boolean; error?: ReactNode;
  onSelectSlot?: (slot: Slot) => void; onRequestDate?: (date: string) => void; verification?: ReactNode; sync?: ReactNode;
}) {
  const { min: today, max: lastDate } = clinicSearchDateRange();
  const searchKey = JSON.stringify(search ?? null);
  const previousSearch = useRef(searchKey);
  const heading = useRef<HTMLHeadingElement>(null);
  const clickedSelection = useRef('');
  const focusHeading = () => requestAnimationFrame(() => heading.current?.focus());
  const [calendarMode, setCalendarMode] = useState<'week' | 'month'>('week');
  const [calendarAnchor, setCalendarAnchor] = useState('');
  const [chosenDay, setChosenDay] = useState('');
  const [showTimes, setShowTimes] = useState(false);
  const [timePage, setTimePage] = useState(0);
  const [editingSelection, setEditingSelection] = useState('');
  const [browsingReceipt, setBrowsingReceipt] = useState('');
  useEffect(() => {
    if (previousSearch.current !== searchKey && search) {
      const day = options.find(slot => slot.date === search.date)?.date ?? options[0]?.date ?? search.date;
      setChosenDay(day); setCalendarAnchor(day); setTimePage(0); setShowTimes(true);
      if (appointment) setBrowsingReceipt(`${appointment.reference}:${appointment.id}:${appointment.status}`);
    }
    previousSearch.current = searchKey;
  }, [searchKey, search, appointment, options]);
  useEffect(() => {
    if (selectedSlot?.id && clickedSelection.current === selectedSlot.id) { clickedSelection.current = ''; setEditingSelection(''); heading.current?.focus(); }
  }, [selectedSlot]);
  const days = [...new Set(options.map(slot => slot.date))].sort();
  const anchor = calendarAnchor || selectedSlot?.date || days[0] || today;
  const day = chosenDay || selectedSlot?.date || days[0] || anchor;
  const daily = options.filter(slot => slot.date === day).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const page = Math.min(timePage, Math.max(0, Math.ceil(daily.length / 6) - 1));
  const selectionKey = selectedSlot?.id ?? bookingReview?.id ?? '';
  const showUpcoming = appointments.length > 1 || (appointments.length === 1 && appointments[0].reference !== appointment?.reference);
  const receiptKey = appointment ? `${appointment.reference}:${appointment.id}:${appointment.status}` : '';
  const selectedIsBooked = selectedSlot?.id === appointment?.id && appointment?.status !== 'cancelled';
  const reviewing = !!selectedSlot && !selectedIsBooked && editingSelection !== selectionKey;
  const showingReceipt = !!appointment && !reviewing && browsingReceipt !== receiptKey;
  const monthStart = `${anchor.slice(0, 7)}-01`;
  const monthDate = dayDate(monthStart);
  const monthDays = new Date(Date.UTC(monthDate.getUTCFullYear(), monthDate.getUTCMonth() + 1, 0)).getUTCDate();
  const calendarDays = calendarMode === 'week' ? Array.from({ length: 7 }, (_, index) => shiftDay(anchor, index))
    : Array.from({ length: monthDate.getUTCDay() + monthDays }, (_, index) => index < monthDate.getUTCDay() ? null : shiftDay(monthStart, index - monthDate.getUTCDay()));
  const openDay = (value: string) => {
    setChosenDay(value); setShowTimes(true); setTimePage(0); focusHeading();
    if (offerExpired || !days.includes(value)) onRequestDate?.(value);
  };
  const moveCalendar = (direction: number) => {
    if (calendarMode === 'week') setCalendarAnchor(shiftDay(anchor, direction * 7) < today ? today : shiftDay(anchor, direction * 7));
    else { const next = dayDate(monthStart); next.setUTCMonth(next.getUTCMonth() + direction); setCalendarAnchor(dayKey(next)); }
  };
  const editTime = () => { setEditingSelection(selectionKey); setBrowsingReceipt(receiptKey); setChosenDay(selectedSlot?.date || day); setShowTimes(true); focusHeading(); };
  const showReview = active && bookingReview && !offerExpired && editingSelection !== selectionKey;
  const showScheduler = !!(showReview || search || appointment || selectedSlot || options.length);
  const reviewTitle = bookingReview?.kind === 'reschedule' ? 'Review your time change' : 'Review your appointment';
  const title = showReview ? reviewTitle : showingReceipt ? 'Your appointment' : reviewing ? 'Review your time' : showTimes ? dateLabel(day) : 'Choose a day';

  return <section className="clinic-appointment-workspace" aria-label="Appointment workspace">
    {verification}
    {showScheduler && <section className="clinic-scheduler" aria-label="Appointment scheduling">
      <header className="clinic-scheduler-header"><div><h2 ref={heading} tabIndex={-1}>{title}</h2><p>{search ? `${CLINIC_DEPARTMENTS[search.department]} · ${VISIT_TYPES[search.visitType]}` : '30-minute clinic visit'}</p></div><span className="clinic-time-zone"><Clock3 aria-hidden="true" /> New York</span></header>
      {showReview && bookingReview ? <div className="clinic-selected-review">
        <p>{bookingReview.summary}</p>
        <Button type="button" disabled={pending || checking || bookingReview.awaitingDecision || !onConfirm}
          onClick={() => onConfirm?.(bookingReview.id)}>
          {bookingReview.awaitingDecision ? 'Checking your reply…' : bookingReview.kind === 'reschedule' ? 'Confirm time change' : 'Confirm appointment'}
        </Button>
        <button className="clinic-text-action" type="button" disabled={pending} onClick={editTime}>Change time</button>
      </div> : showingReceipt && appointment ? <>
        <ClinicReceipt key={receiptKey} appointment={appointment} compact />
        {active ? <button className="clinic-text-action" type="button" onClick={() => { setBrowsingReceipt(receiptKey); setShowTimes(false); }}>Explore another time</button> : null}
      </> : reviewing && selectedSlot ? <div className="clinic-selected-review">
        <span className="clinic-status-chip">Selected · not booked</span>
        <h3><time dateTime={selectedSlot.startsAt}>{formatSlot(selectedSlot)}</time></h3>
        <p>Confirm your visit details with the receptionist to book.</p>
        <button type="button" className="clinic-text-action" onClick={editTime} disabled={pending}>Change time</button>
      </div> : !active ? <div className="clinic-scheduler-empty"><CalendarDays aria-hidden="true" /><p>Start a conversation to find a time, by voice or click.</p></div> : showTimes ? <>
        <div className="clinic-scheduler-nav"><button type="button" className="clinic-text-action" onClick={() => { setShowTimes(false); focusHeading(); }}><ChevronLeft aria-hidden="true" /> Dates</button><span>{daily.length ? `${daily.length} openings` : 'Availability'}</span></div>
        {daily.length && !offerExpired ? <>
          <div className="clinic-time-grid">{daily.slice(page * 6, page * 6 + 6).map(slot => <button key={slot.id} type="button" className="clinic-time-button" aria-pressed={selectedSlot?.id === slot.id} aria-label={`Choose ${formatSlot(slot)}`} disabled={pending || !onSelectSlot} onClick={() => { clickedSelection.current = slot.id; onSelectSlot?.(slot); }}><time dateTime={slot.startsAt}>{new Intl.DateTimeFormat('en-US', { timeZone: CLINIC_TIME_ZONE, hour: 'numeric', minute: '2-digit' }).format(new Date(slot.startsAt))}</time>{selectedSlot?.id === slot.id ? <span aria-hidden="true">✓</span> : null}</button>)}</div>
          {daily.length > 6 ? <nav className="clinic-time-pagination" aria-label="More appointment times"><button type="button" aria-label="Earlier times" disabled={page === 0} onClick={() => setTimePage(page - 1)}><ChevronLeft /></button><span>{page * 6 + 1}–{Math.min((page + 1) * 6, daily.length)} of {daily.length}</span><button type="button" aria-label="Later times" disabled={(page + 1) * 6 >= daily.length} onClick={() => setTimePage(page + 1)}><ChevronRight /></button></nav> : null}
          <p className="clinic-scheduler-hint">Choose an opening, or say a time.</p>
        </> : <div className="clinic-scheduler-empty"><CalendarDays aria-hidden="true" /><p>{availabilityPending || pending ? 'Checking openings…' : offerExpired ? 'These openings have expired.' : search?.date === day ? 'No matching openings returned.' : 'Ask the receptionist to check this day.'}</p>{!pending && onRequestDate ? <button type="button" className="clinic-text-action" onClick={() => onRequestDate(day)}>Check openings</button> : null}</div>}
      </> : <>
        <div className="clinic-scheduler-nav"><div className="clinic-calendar-modes" aria-label="Calendar view" role="group">{(['week', 'month'] as const).map(mode => <button key={mode} type="button" aria-pressed={calendarMode === mode} onClick={() => { setCalendarMode(mode); if (mode === 'week' && anchor < today) setCalendarAnchor(today); }}>{mode === 'week' ? 'Week' : 'Month'}</button>)}</div><div className="clinic-calendar-pager"><button type="button" aria-label={`Previous ${calendarMode}`} onClick={() => moveCalendar(-1)} disabled={calendarMode === 'week' ? anchor <= today : monthStart <= `${today.slice(0, 7)}-01`}><ChevronLeft /></button><span>{new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(dayDate(anchor))}</span><button type="button" aria-label={`Next ${calendarMode}`} disabled={calendarMode === 'week' ? shiftDay(anchor, 7) > lastDate : monthStart.slice(0, 7) >= lastDate.slice(0, 7)} onClick={() => moveCalendar(1)}><ChevronRight /></button></div></div>
        <div className={`clinic-calendar-grid clinic-calendar-${calendarMode}`} role="group" aria-label="Choose an appointment day">
          {calendarMode === 'month' ? ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((label, index) => <span key={`weekday-${index}`} className="clinic-calendar-weekday" aria-hidden="true">{label}</span>) : null}
          {calendarDays.map((value, index) => value ? <button key={value} type="button" className="clinic-calendar-day" disabled={value < today || value > lastDate || pending || !onRequestDate} aria-current={value === today ? 'date' : undefined} aria-pressed={chosenDay === value} aria-label={`${dateLabel(value, true)}${days.includes(value) && !offerExpired ? ', openings returned' : ', check openings'}`} onClick={() => openDay(value)}>{calendarMode === 'week' ? <small>{new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(dayDate(value))}</small> : null}<span>{Number(value.slice(8))}</span><i className={days.includes(value) && !offerExpired ? 'has-openings' : ''} aria-hidden="true" /></button> : <span key={`blank-${index}`} />)}
        </div>
        <p className="clinic-scheduler-hint">{availabilityPending ? 'Checking openings…' : offerExpired ? 'Openings expired. Choose a day to check again.' : 'Dots show returned openings. Choose a day to check.'}</p>
      </>}
      {offerTruncated && !reviewing && !showingReceipt ? <p className="clinic-scheduler-hint">Ask for a specific day to see more openings.</p> : null}
    </section>}
    {!showScheduler && availabilityPending ? <p role="status">Checking openings…</p> : null}
    {checking ? <p className="clinic-checking" role="status">Checking the booking result…</p> : null}
    {error ? <div className="clinic-workspace-error" role="alert">{error}</div> : null}
    {showUpcoming ? <details className="clinic-secondary-details"><summary>Your upcoming appointments ({appointments.length})</summary><ul>{appointments.map(item => <li key={item.reference}>{formatSlot(item)} · {item.status === 'pending' ? 'Pending' : 'Booked'}</li>)}</ul><p>Tell the receptionist which visit to check or change.</p></details> : null}
    {sync ? <div className="clinic-workspace-sync">{sync}</div> : null}
  </section>;
}

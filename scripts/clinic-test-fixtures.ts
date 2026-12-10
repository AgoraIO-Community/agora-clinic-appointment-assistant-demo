/** Keep relative-date provider fixtures inside the clinic's weekday search window. */
export function nextClinicTestDay() {
  const date = new Date(Date.now() + 2 * 86400000);
  while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

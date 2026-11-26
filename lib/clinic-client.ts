export async function clinicRequest<T>(body: Record<string, unknown>, session?: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/clinic', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(session ? { Authorization: 'Bearer ' + session } : {}) },
    body: JSON.stringify(body),
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'The clinic service did not respond. Please try again.');
  return result as T;
}

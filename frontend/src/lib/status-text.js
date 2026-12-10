// Wording for the data status, shared by the main status bar and the
// compact line inside sheets so the two can never disagree.
import { queryKey } from './store.js';

export const RETRYABLE = phase => !['loading', 'refreshing', 'success', 'empty', 'window-ended', 'invalid'].includes(phase);
export const TERMINAL_PHASE = phase => phase === 'window-ended' || phase === 'invalid';

export function statusMessage(data, requestedQuery, receipt) {
  const { phase, error, confirmed } = data;
  const shown = data.provisional ?? confirmed;
  let message;
  if (phase === 'loading') message = 'Loading rooms…';
  else if (phase === 'offline') {
    message = confirmed ? `You're offline. Showing what we had at ${receipt}.` : "You're offline and there's no saved copy yet.";
    if (error) message += ` ${error}`;
  } else if (phase === 'success' || phase === 'refreshing') message = confirmed ? `Updated ${receipt}` : '';
  else if (phase === 'empty') message = 'There are no rooms in this schedule.';
  else if (phase === 'unverified') message = "The server's answer couldn't be checked. Retry in a moment.";
  else {
    message = error || "Couldn't update rooms.";
    if (confirmed && !TERMINAL_PHASE(phase)) message += ` Showing rooms as of ${receipt}.`;
  }
  if (shown && queryKey(shown.query) !== queryKey(requestedQuery) && phase !== 'loading') {
    message += ' These results are for your previous filters.';
  }
  return message.trim();
}

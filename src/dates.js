const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Return calendar date in YYYY-MM-DD format for the configured IANA timezone
 * (supports APP_TIMEZONE for hosts like Vercel where TZ is reserved).
 */
export function getLocalDateString(
  date = new Date(),
  timeZone = process.env.APP_TIMEZONE || process.env.TZ || 'Asia/Kolkata'
) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

/**
 * Validate strict YYYY-MM-DD syntax and real calendar date.
 */
export function isValidDateString(str) {
  if (typeof str !== 'string') return false;
  const match = DATE_RE.exec(str);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));

  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/**
 * Add signed calendar days to a YYYY-MM-DD date string without DST drift.
 */
export function addDays(dateStr, days) {
  if (!isValidDateString(dateStr)) {
    throw new Error(`Invalid date string: ${dateStr}`);
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  const yy = next.getUTCFullYear();
  const mm = String(next.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(next.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Deadlines for new or rescheduled tasks must be between tomorrow and +7 days.
 */
export function getDeadlineBounds(todayStr) {
  return {
    minDate: addDays(todayStr, 1),
    maxDate: addDays(todayStr, 7),
  };
}

export function isWithinDeadlineWindow(dateStr, todayStr) {
  if (!isValidDateString(dateStr)) return false;
  const { minDate, maxDate } = getDeadlineBounds(todayStr);
  return dateStr >= minDate && dateStr <= maxDate;
}

/**
 * Determine lifecycle state relative to today's date:
 * - upcoming: deadline is in the future (task_date > today)
 * - due_today: deadline is today (task_date === today)
 * - expired: deadline has passed (task_date < today)
 */
export function getTaskLifecycleState(taskDateStr, todayStr) {
  if (taskDateStr > todayStr) return 'upcoming';
  if (taskDateStr === todayStr) return 'due_today';
  return 'expired';
}

/**
 * Validate which fields can be modified in the current lifecycle stage.
 * - expired: nothing can be edited
 * - due_today: task and date are locked; done, what_is_done, what_is_left are editable
 * - upcoming: task, date (tomorrow..+7d), what_is_done, what_is_left are editable; done is locked
 */
export function validatePatchPermissions(taskDateStr, todayStr, updates) {
  const state = getTaskLifecycleState(taskDateStr, todayStr);

  if (state === 'expired') {
    return {
      ok: false,
      status: 409,
      error: 'Expired tasks are locked and cannot be edited. Use carry-over for remaining work.',
    };
  }

  const hasDate = updates.date !== undefined;
  const hasTask = updates.task !== undefined;
  const hasDone = updates.done !== undefined;

  if (state === 'upcoming' && hasDone) {
    return {
      ok: false,
      status: 409,
      error: 'Tasks can only be marked done on their deadline day (today).',
    };
  }

  if (state === 'due_today' && (hasDate || hasTask)) {
    return {
      ok: false,
      status: 409,
      error: 'Task title and deadline cannot be edited on the deadline day (today).',
    };
  }

  if (hasDate && !isWithinDeadlineWindow(updates.date, todayStr)) {
    const { minDate, maxDate } = getDeadlineBounds(todayStr);
    return {
      ok: false,
      status: 400,
      error: `Deadline must be between ${minDate} and ${maxDate}.`,
    };
  }

  return { ok: true, state };
}

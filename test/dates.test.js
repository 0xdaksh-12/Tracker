import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  getDeadlineBounds,
  getLocalDateString,
  getTaskLifecycleState,
  isValidDateString,
  isWithinDeadlineWindow,
  validatePatchPermissions,
} from '../src/dates.js';

const TODAY = '2026-12-16';

test('getLocalDateString respects IANA timezone independent of process TZ', () => {
  const utcInstant = new Date('2026-12-16T19:00:00Z');
  assert.equal(getLocalDateString(utcInstant, 'UTC'), '2026-12-16');
  assert.equal(getLocalDateString(utcInstant, 'Asia/Kolkata'), '2026-12-17');
});

test('isValidDateString checks real calendar dates', () => {
  assert.equal(isValidDateString('2026-12-16'), true);
  assert.equal(isValidDateString('2026-02-29'), false);
  assert.equal(isValidDateString('2024-02-29'), true);
  assert.equal(isValidDateString('12-16-2026'), false);
});

test('deadline window rejects today/past and >7 days, accepts tomorrow..+7d', () => {
  const { minDate, maxDate } = getDeadlineBounds(TODAY);
  assert.equal(minDate, '2026-12-17');
  assert.equal(maxDate, '2026-12-23');

  assert.equal(isWithinDeadlineWindow('2026-12-15', TODAY), false);
  assert.equal(isWithinDeadlineWindow('2026-12-16', TODAY), false);
  assert.equal(isWithinDeadlineWindow('2026-12-17', TODAY), true);
  assert.equal(isWithinDeadlineWindow('2026-12-23', TODAY), true);
  assert.equal(isWithinDeadlineWindow('2026-12-24', TODAY), false);
  assert.equal(addDays(TODAY, 7), '2026-12-23');
});

test('3-stage editability matrix enforces locks properly', () => {
  assert.equal(getTaskLifecycleState('2026-12-18', TODAY), 'upcoming');
  assert.equal(getTaskLifecycleState('2026-12-16', TODAY), 'due_today');
  assert.equal(getTaskLifecycleState('2026-12-15', TODAY), 'expired');

  // Upcoming: task/date/notes editable if date stays within tomorrow..+7d; done is locked
  assert.equal(
    validatePatchPermissions('2026-12-18', TODAY, { task: 'Updated', date: '2026-12-19', what_is_left: 'Next' }).ok,
    true
  );
  assert.equal(
    validatePatchPermissions('2026-12-18', TODAY, { done: true }).status,
    409
  );
  assert.equal(
    validatePatchPermissions('2026-12-18', TODAY, { date: '2026-12-16' }).ok,
    false
  );

  // Due today: task & date locked; done, what_is_done, what_is_left allowed
  assert.equal(
    validatePatchPermissions('2026-12-16', TODAY, { done: true, what_is_done: 'Done', what_is_left: '' }).ok,
    true
  );
  assert.equal(
    validatePatchPermissions('2026-12-16', TODAY, { task: 'Rename' }).status,
    409
  );
  assert.equal(
    validatePatchPermissions('2026-12-16', TODAY, { date: '2026-12-18' }).status,
    409
  );

  // Expired: all edits rejected
  assert.equal(
    validatePatchPermissions('2026-12-15', TODAY, { what_is_done: 'Late edit' }).status,
    409
  );
  assert.equal(
    validatePatchPermissions('2026-12-15', TODAY, { done: true }).status,
    409
  );
});

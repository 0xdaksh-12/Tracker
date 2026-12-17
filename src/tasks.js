import express from 'express';
import { decryptJson, encryptJson } from './crypto.js';
import {
  getDeadlineBounds,
  getLocalDateString,
  getTaskLifecycleState,
  isValidDateString,
  isWithinDeadlineWindow,
  validatePatchPermissions,
} from './dates.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TASK_LEN = 300;
const MAX_NOTES_LEN = 5000;

function formatTaskRow(row, masterKey, todayStr) {
  const payload = decryptJson(masterKey, row.user_id, row.payload_enc, row.payload_iv, row.payload_tag);
  return {
    id: row.id,
    date: row.task_date,
    done: Boolean(row.done),
    task: payload.task || '',
    what_is_done: payload.what_is_done || '',
    what_is_left: payload.what_is_left || '',
    state: getTaskLifecycleState(row.task_date, todayStr),
    carried_to_task_id: row.carried_to_task_id || null,
    carried_to_date: row.carried_to_date || null,
    carried_over_at: row.carried_over_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function normalizeText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.slice(0, maxLen);
}

/**
 * Format carried-over leftover work without double bullets on single or multi-line entries.
 */
export function formatCarryOverLine(sourceDate, sourceTaskTitle, whatIsLeft) {
  const raw = (whatIsLeft || '').trim() || sourceTaskTitle.trim();
  const lines = raw.split(/\r?\n/).map((line) => line.trimEnd());
  if (lines.length === 1) {
    const clean = lines[0].replace(/^-\s+/, '');
    return `- [From ${sourceDate}: ${sourceTaskTitle}] ${clean}`;
  }
  const body = lines.map((line) => `  ${line}`).join('\n');
  return `- [From ${sourceDate}: ${sourceTaskTitle}]\n${body}`;
}

export function createTasksRouter({ pool, masterKey, getToday = getLocalDateString }) {
  const router = express.Router();

  // Default filter: Today first -> Upcoming ASC -> Past/Expired DESC
  router.get('/', async (req, res, next) => {
    try {
      const todayStr = getToday();
      const bounds = getDeadlineBounds(todayStr);
      const filter = String(req.query.filter || 'default');
      const exactDate = req.query.date ? String(req.query.date) : null;

      const conditions = ['t.user_id = $1'];
      const params = [req.user.id, todayStr];

      if (exactDate) {
        if (!isValidDateString(exactDate)) {
          return res.status(400).json({ error: 'Invalid date filter.' });
        }
        params.push(exactDate);
        conditions.push(`t.task_date = $${params.length}::date`);
      } else if (filter === 'today') {
        conditions.push('t.task_date = $2::date');
      } else if (filter === 'upcoming') {
        conditions.push('t.task_date > $2::date');
      } else if (filter === 'past') {
        conditions.push('t.task_date < $2::date');
      } else if (filter !== 'default') {
        return res.status(400).json({ error: 'Invalid filter value.' });
      }

      const sql = `
        SELECT
          t.id,
          t.user_id,
          t.task_date,
          t.done,
          t.payload_enc,
          t.payload_iv,
          t.payload_tag,
          t.carried_to_task_id,
          t.carried_over_at,
          t.created_at,
          t.updated_at,
          target.task_date AS carried_to_date
        FROM tasks t
        LEFT JOIN tasks target ON target.id = t.carried_to_task_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY
          CASE WHEN t.task_date >= $2::date THEN 0 ELSE 1 END ASC,
          CASE WHEN t.task_date >= $2::date THEN t.task_date END ASC,
          CASE WHEN t.task_date <  $2::date THEN t.task_date END DESC,
          t.done ASC,
          t.created_at DESC
      `;

      const result = await pool.query(sql, params);
      const tasks = result.rows.map((row) => formatTaskRow(row, masterKey, todayStr));

      return res.json({
        today: todayStr,
        minDate: bounds.minDate,
        maxDate: bounds.maxDate,
        tasks,
      });
    } catch (err) {
      return next(err);
    }
  });

  // Create task (deadline must be tomorrow .. +7 days)
  router.post('/', async (req, res, next) => {
    try {
      const todayStr = getToday();
      const bounds = getDeadlineBounds(todayStr);

      const date = String(req.body?.date || '').trim();
      const taskText = normalizeText(req.body?.task, MAX_TASK_LEN).trim();
      const whatIsDone = normalizeText(req.body?.what_is_done, MAX_NOTES_LEN).trim();
      const whatIsLeft = normalizeText(req.body?.what_is_left, MAX_NOTES_LEN).trim();

      if (req.body?.done === true) {
        return res.status(409).json({
          error: 'Tasks can only be marked done on their deadline day (today).',
        });
      }

      if (!taskText) {
        return res.status(400).json({ error: 'Task cannot be empty.' });
      }

      if (!isWithinDeadlineWindow(date, todayStr)) {
        return res.status(400).json({
          error: `Deadline cannot be today or in the past. Pick a date between ${bounds.minDate} and ${bounds.maxDate}.`,
        });
      }

      const payload = {
        task: taskText,
        what_is_done: whatIsDone,
        what_is_left: whatIsLeft,
      };
      const cipher = encryptJson(masterKey, req.user.id, payload);

      const inserted = await pool.query(
        `INSERT INTO tasks (user_id, task_date, done, payload_enc, payload_iv, payload_tag)
         VALUES ($1, $2::date, FALSE, $3, $4, $5)
         RETURNING id, user_id, task_date, done, payload_enc, payload_iv, payload_tag,
                   carried_to_task_id, carried_over_at, created_at, updated_at`,
        [req.user.id, date, cipher.enc, cipher.iv, cipher.tag]
      );

      return res.status(201).json({
        task: formatTaskRow(inserted.rows[0], masterKey, todayStr),
      });
    } catch (err) {
      return next(err);
    }
  });

  // Update task fields according to the 3-stage editability matrix
  router.patch('/:id', async (req, res, next) => {
    try {
      const { id } = req.params;
      if (!UUID_RE.test(id)) {
        return res.status(400).json({ error: 'Invalid task id.' });
      }

      const todayStr = getToday();
      const existing = await pool.query(
        `SELECT id, user_id, task_date, done, payload_enc, payload_iv, payload_tag,
                carried_to_task_id, carried_over_at, created_at, updated_at
         FROM tasks
         WHERE id = $1 AND user_id = $2`,
        [id, req.user.id]
      );

      if (existing.rowCount === 0) {
        return res.status(404).json({ error: 'Task not found.' });
      }

      const row = existing.rows[0];
      const updates = {};
      if (req.body?.date !== undefined) updates.date = String(req.body.date).trim();
      if (req.body?.task !== undefined) updates.task = normalizeText(req.body.task, MAX_TASK_LEN).trim();
      if (req.body?.done !== undefined) updates.done = Boolean(req.body.done);
      if (req.body?.what_is_done !== undefined) {
        updates.what_is_done = normalizeText(req.body.what_is_done, MAX_NOTES_LEN).trim();
      }
      if (req.body?.what_is_left !== undefined) {
        updates.what_is_left = normalizeText(req.body.what_is_left, MAX_NOTES_LEN).trim();
      }

      const check = validatePatchPermissions(row.task_date, todayStr, updates);
      if (!check.ok) {
        return res.status(check.status).json({ error: check.error });
      }

      if (updates.task !== undefined && !updates.task) {
        return res.status(400).json({ error: 'Task cannot be empty.' });
      }

      const currentPayload = decryptJson(
        masterKey,
        row.user_id,
        row.payload_enc,
        row.payload_iv,
        row.payload_tag
      );

      const nextPayload = {
        task: updates.task !== undefined ? updates.task : currentPayload.task,
        what_is_done:
          updates.what_is_done !== undefined ? updates.what_is_done : currentPayload.what_is_done,
        what_is_left:
          updates.what_is_left !== undefined ? updates.what_is_left : currentPayload.what_is_left,
      };
      const nextDate = updates.date !== undefined ? updates.date : row.task_date;
      const nextDone = updates.done !== undefined ? updates.done : row.done;

      const cipher = encryptJson(masterKey, req.user.id, nextPayload);

      const updated = await pool.query(
        `UPDATE tasks
         SET task_date = $1::date,
             done = $2,
             payload_enc = $3,
             payload_iv = $4,
             payload_tag = $5,
             updated_at = now()
         WHERE id = $6 AND user_id = $7
         RETURNING id, user_id, task_date, done, payload_enc, payload_iv, payload_tag,
                   carried_to_task_id, carried_over_at, created_at, updated_at`,
        [nextDate, nextDone, cipher.enc, cipher.iv, cipher.tag, id, req.user.id]
      );

      return res.json({
        task: formatTaskRow(updated.rows[0], masterKey, todayStr),
      });
    } catch (err) {
      return next(err);
    }
  });

  // Carry over What is left from an expired incomplete task into an active task (or new task)
  router.post('/:id/carry-over', async (req, res, next) => {
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      return res.status(400).json({ error: 'Invalid task id.' });
    }

    const mode = String(req.body?.mode || '');
    if (mode !== 'existing' && mode !== 'new') {
      return res.status(400).json({ error: 'Carry-over mode must be "existing" or "new".' });
    }

    const todayStr = getToday();
    const client = await pool.connect();

    try {
      await client.query('BEGIN');

      const sourceRes = await client.query(
        `SELECT id, user_id, task_date, done, payload_enc, payload_iv, payload_tag,
                carried_to_task_id, carried_over_at, created_at, updated_at
         FROM tasks
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [id, req.user.id]
      );

      if (sourceRes.rowCount === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Source task not found.' });
      }

      const sourceRow = sourceRes.rows[0];
      if (getTaskLifecycleState(sourceRow.task_date, todayStr) !== 'expired') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Only expired tasks can be carried over.' });
      }
      if (sourceRow.done) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Completed tasks cannot be carried over.' });
      }

      const sourcePayload = decryptJson(
        masterKey,
        sourceRow.user_id,
        sourceRow.payload_enc,
        sourceRow.payload_iv,
        sourceRow.payload_tag
      );

      const carryLine = formatCarryOverLine(
        sourceRow.task_date,
        sourcePayload.task,
        sourcePayload.what_is_left
      );

      let targetRow;

      if (mode === 'existing') {
        const targetTaskId = String(req.body?.targetTaskId || '');
        if (!UUID_RE.test(targetTaskId)) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Valid targetTaskId is required.' });
        }
        if (targetTaskId === id) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Cannot carry over a task onto itself.' });
        }

        const targetRes = await client.query(
          `SELECT id, user_id, task_date, done, payload_enc, payload_iv, payload_tag,
                  carried_to_task_id, carried_over_at, created_at, updated_at
           FROM tasks
           WHERE id = $1 AND user_id = $2
           FOR UPDATE`,
          [targetTaskId, req.user.id]
        );

        if (targetRes.rowCount === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Target task not found.' });
        }

        const existingTarget = targetRes.rows[0];
        if (existingTarget.task_date < todayStr || existingTarget.done) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            error: 'Target task must be an active (non-expired, incomplete) task.',
          });
        }

        const targetPayload = decryptJson(
          masterKey,
          existingTarget.user_id,
          existingTarget.payload_enc,
          existingTarget.payload_iv,
          existingTarget.payload_tag
        );

        const prevLeft = (targetPayload.what_is_left || '').trim();
        const combinedLeft = normalizeText(
          prevLeft ? `${prevLeft}\n${carryLine}` : carryLine,
          MAX_NOTES_LEN
        );

        const nextTargetPayload = {
          task: targetPayload.task,
          what_is_done: targetPayload.what_is_done || '',
          what_is_left: combinedLeft,
        };
        const targetCipher = encryptJson(masterKey, req.user.id, nextTargetPayload);

        const updatedTarget = await client.query(
          `UPDATE tasks
           SET payload_enc = $1, payload_iv = $2, payload_tag = $3, updated_at = now()
           WHERE id = $4 AND user_id = $5
           RETURNING id, user_id, task_date, done, payload_enc, payload_iv, payload_tag,
                     carried_to_task_id, carried_over_at, created_at, updated_at`,
          [targetCipher.enc, targetCipher.iv, targetCipher.tag, targetTaskId, req.user.id]
        );
        targetRow = updatedTarget.rows[0];
      } else {
        const newDate = String(req.body?.date || '').trim();
        if (!isWithinDeadlineWindow(newDate, todayStr)) {
          await client.query('ROLLBACK');
          const bounds = getDeadlineBounds(todayStr);
          return res.status(400).json({
            error: `New deadline must be between ${bounds.minDate} and ${bounds.maxDate}.`,
          });
        }

        const newTitle = normalizeText(req.body?.task || sourcePayload.task, MAX_TASK_LEN).trim();
        if (!newTitle) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Task title cannot be empty.' });
        }

        const newCipher = encryptJson(masterKey, req.user.id, {
          task: newTitle,
          what_is_done: '',
          what_is_left: normalizeText(carryLine, MAX_NOTES_LEN),
        });

        const insertedTarget = await client.query(
          `INSERT INTO tasks (user_id, task_date, done, payload_enc, payload_iv, payload_tag)
           VALUES ($1, $2::date, FALSE, $3, $4, $5)
           RETURNING id, user_id, task_date, done, payload_enc, payload_iv, payload_tag,
                     carried_to_task_id, carried_over_at, created_at, updated_at`,
          [req.user.id, newDate, newCipher.enc, newCipher.iv, newCipher.tag]
        );
        targetRow = insertedTarget.rows[0];
      }

      const updatedSource = await client.query(
        `UPDATE tasks
         SET carried_to_task_id = $1, carried_over_at = now(), updated_at = now()
         WHERE id = $2 AND user_id = $3
         RETURNING id, user_id, task_date, done, payload_enc, payload_iv, payload_tag,
                   carried_to_task_id, carried_over_at, created_at, updated_at`,
        [targetRow.id, id, req.user.id]
      );

      await client.query('COMMIT');

      const formattedSource = formatTaskRow(
        { ...updatedSource.rows[0], carried_to_date: targetRow.task_date },
        masterKey,
        todayStr
      );

      return res.json({
        sourceTask: formattedSource,
        targetTask: formatTaskRow(targetRow, masterKey, todayStr),
      });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      return next(err);
    } finally {
      client.release();
    }
  });

  return router;
}

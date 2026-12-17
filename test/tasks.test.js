import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { createTasksRouter, formatCarryOverLine } from '../src/tasks.js';
import { encryptJson } from '../src/crypto.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const TODAY = '2026-12-16';

function createTestServer(pool) {
  const masterKey = crypto.randomBytes(32);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: USER_ID, email: 'user@example.com' };
    next();
  });
  app.use('/api/tasks', createTasksRouter({ pool, masterKey, getToday: () => TODAY }));
  return { app, masterKey };
}

async function withServer(app, fn) {
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('DELETE /api/tasks/:id is not exposed (tasks cannot be deleted)', async () => {
  const { app } = createTestServer({ query: async () => ({ rows: [], rowCount: 0 }) });
  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/tasks/${USER_ID}`, { method: 'DELETE' });
    assert.equal(res.status, 404);
  });
});

test('POST /api/tasks rejects today and dates beyond +7 days', async () => {
  const { app } = createTestServer({ query: async () => ({ rows: [], rowCount: 0 }) });
  await withServer(app, async (baseUrl) => {
    const todayRes = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: '2026-12-16', task: 'Should fail' }),
    });
    assert.equal(todayRes.status, 400);

    const farRes = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: '2026-12-24', task: 'Too far' }),
    });
    assert.equal(farRes.status, 400);
  });
});

test('PATCH /api/tasks/:id locks task/date on due_today and all fields on expired', async () => {
  const masterKey = crypto.randomBytes(32);
  const cipher = encryptJson(masterKey, USER_ID, {
    task: 'Existing task',
    what_is_done: 'Part 1',
    what_is_left: 'Part 2',
  });

  let mockTaskDate = '2026-12-16';
  const mockPool = {
    async query(sql) {
      if (sql.includes('FROM tasks') && sql.includes('WHERE id = $1')) {
        return {
          rowCount: 1,
          rows: [
            {
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              user_id: USER_ID,
              task_date: mockTaskDate,
              done: false,
              payload_enc: cipher.enc,
              payload_iv: cipher.iv,
              payload_tag: cipher.tag,
              carried_to_task_id: null,
              carried_over_at: null,
              created_at: new Date(),
              updated_at: new Date(),
            },
          ],
        };
      }
      if (sql.includes('UPDATE tasks')) {
        return {
          rowCount: 1,
          rows: [
            {
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              user_id: USER_ID,
              task_date: mockTaskDate,
              done: true,
              payload_enc: cipher.enc,
              payload_iv: cipher.iv,
              payload_tag: cipher.tag,
              carried_to_task_id: null,
              carried_over_at: null,
              created_at: new Date(),
              updated_at: new Date(),
            },
          ],
        };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: USER_ID, email: 'user@example.com' };
    next();
  });
  app.use('/api/tasks', createTasksRouter({ pool: mockPool, masterKey, getToday: () => TODAY }));

  await withServer(app, async (baseUrl) => {
    // due_today: renaming task returns 409
    const renameToday = await fetch(
      `${baseUrl}/api/tasks/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task: 'Renamed' }),
      }
    );
    assert.equal(renameToday.status, 409);

    // due_today: toggling done succeeds
    const markDoneToday = await fetch(
      `${baseUrl}/api/tasks/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ done: true }),
      }
    );
    assert.equal(markDoneToday.status, 200);

    // expired: any edit returns 409
    mockTaskDate = '2026-12-15';
    const editExpired = await fetch(
      `${baseUrl}/api/tasks/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ done: true }),
      }
    );
    assert.equal(editExpired.status, 409);

    // upcoming: done cannot be toggled before deadline day
    mockTaskDate = '2026-12-18';
    const doneUpcoming = await fetch(
      `${baseUrl}/api/tasks/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ done: true }),
      }
    );
    assert.equal(doneUpcoming.status, 409);
  });
});

test('POST /api/tasks rejects done=true for future tasks', async () => {
  const { app } = createTestServer({ query: async () => ({ rows: [], rowCount: 0 }) });
  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: '2026-12-17', task: 'Future task', done: true }),
    });
    assert.equal(res.status, 409);
  });
});

test('POST /api/tasks trims whitespace-only what_is_done and what_is_left', async () => {
  const masterKey = crypto.randomBytes(32);
  let insertedRow = null;
  const mockPool = {
    async query(sql, params) {
      if (sql.includes('INSERT INTO tasks')) {
        insertedRow = {
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          user_id: params[0],
          task_date: params[1],
          done: false,
          payload_enc: params[2],
          payload_iv: params[3],
          payload_tag: params[4],
          carried_to_task_id: null,
          carried_over_at: null,
          created_at: new Date(),
          updated_at: new Date(),
        };
        return { rowCount: 1, rows: [insertedRow] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: USER_ID, email: 'user@example.com' };
    next();
  });
  app.use('/api/tasks', createTasksRouter({ pool: mockPool, masterKey, getToday: () => TODAY }));

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: '2026-12-17',
        task: '  Trim test  ',
        what_is_done: '   \n   ',
        what_is_left: '  - item 1  \n  ',
      }),
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.task.task, 'Trim test');
    assert.equal(body.task.what_is_done, '');
    assert.equal(body.task.what_is_left, '- item 1');
  });
});

test('formatCarryOverLine avoids double bullets and formats multi-line leftovers cleanly', () => {
  assert.equal(
    formatCarryOverLine('2026-12-15', 'Auth', '- Fix cookie'),
    '- [From 2026-12-15: Auth] Fix cookie'
  );
  assert.equal(
    formatCarryOverLine('2026-12-15', 'Auth', 'Fix cookie'),
    '- [From 2026-12-15: Auth] Fix cookie'
  );
  assert.equal(
    formatCarryOverLine('2026-12-15', 'Auth', '- item 1\n- item 2'),
    '- [From 2026-12-15: Auth]\n  - item 1\n  - item 2'
  );
});

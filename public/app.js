const state = {
  user: null,
  today: '',
  minDate: '',
  maxDate: '',
  filter: 'default',
  exactDate: '',
  tasks: [],
  activeTargets: [],
  openCarryTaskId: null,
};

const loginView = document.getElementById('login-view');
const appView = document.getElementById('app-view');
const authErrorEl = document.getElementById('auth-error');
const userEmailEl = document.getElementById('user-email');
const logoutBtn = document.getElementById('logout-btn');
const themeToggleBtn = document.getElementById('theme-toggle');
const saveStatusEl = document.getElementById('save-status');
const filterTabs = document.querySelectorAll('.tab');
const dateFilterInput = document.getElementById('date-filter');
const clearDateFilterBtn = document.getElementById('clear-date-filter');
const addForm = document.getElementById('add-form');
const newDateInput = document.getElementById('new-date');
const newTaskInput = document.getElementById('new-task');
const newDoneNotesInput = document.getElementById('new-done-notes');
const newLeftNotesInput = document.getElementById('new-left-notes');
const formErrorEl = document.getElementById('form-error');
const tbody = document.getElementById('task-tbody');
const emptyStateEl = document.getElementById('empty-state');
const toastRegion = document.getElementById('toast-region');

let saveTimer = null;

function showToast(message, type = 'success') {
  if (!toastRegion || !message) return;

  while (toastRegion.children.length >= 3) {
    toastRegion.firstElementChild.remove();
  }

  const toast = document.createElement('div');
  toast.className = type === 'error' ? 'toast toast-error' : 'toast';
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.textContent = message;
  toastRegion.appendChild(toast);

  requestAnimationFrame(() => toast.classList.add('toast-visible'));

  const dismiss = () => {
    toast.classList.remove('toast-visible');
    setTimeout(() => toast.remove(), 170);
  };

  const duration = type === 'error' ? 4500 : 2600;
  const timer = setTimeout(dismiss, duration);
  toast.addEventListener('click', () => {
    clearTimeout(timer);
    dismiss();
  });
}

function handleSessionExpired() {
  state.user = null;
  state.openCarryTaskId = null;
  appView.classList.add('hidden');
  loginView.classList.remove('hidden');
  showToast('Session expired. Please sign in again.', 'error');
}

function syncThemeLabel() {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  themeToggleBtn.textContent = current === 'dark' ? 'Light' : 'Dark';
}

themeToggleBtn.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('tracker_theme', next);
  syncThemeLabel();
});

function setSaveStatus(text, isError = false) {
  clearTimeout(saveTimer);
  saveStatusEl.textContent = text;
  saveStatusEl.style.color = isError ? 'var(--danger)' : 'var(--muted)';
  if (text) {
    saveTimer = setTimeout(() => {
      saveStatusEl.textContent = '';
    }, 2200);
  }
}

function autoResize(el) {
  const prevScrollTop = el.scrollTop;
  el.style.height = 'auto';
  const needed = el.scrollHeight;
  if (needed > 140) {
    el.style.height = '140px';
    el.style.overflowY = 'auto';
    el.scrollTop = prevScrollTop;
  } else {
    el.style.height = `${Math.max(22, needed)}px`;
    el.style.overflowY = 'hidden';
  }
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && state.user) {
      handleSessionExpired();
    }
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function buildTasksUrl() {
  const params = new URLSearchParams();
  if (state.exactDate) {
    params.set('date', state.exactDate);
  } else {
    params.set('filter', state.filter);
  }
  return `/api/tasks?${params.toString()}`;
}

function getFocusedCellInfo() {
  const el = document.activeElement;
  if (!el || !tbody.contains(el)) return null;
  const { taskId, col } = el.dataset || {};
  if (!taskId || !col) return null;
  return {
    taskId,
    col,
    selectionStart: typeof el.selectionStart === 'number' ? el.selectionStart : null,
    selectionEnd: typeof el.selectionEnd === 'number' ? el.selectionEnd : null,
  };
}

function restoreFocusedCell(info) {
  if (!info) return;
  const target = tbody.querySelector(
    `[data-task-id="${info.taskId}"][data-col="${info.col}"]`
  );
  if (!target || target.disabled) return;
  target.focus({ preventScroll: true });
  if (
    info.selectionStart !== null &&
    typeof target.setSelectionRange === 'function' &&
    target.type !== 'date' &&
    target.type !== 'checkbox'
  ) {
    try {
      target.setSelectionRange(info.selectionStart, info.selectionEnd);
    } catch {
      // Ignore input types that do not support selection ranges
    }
  }
}

async function loadTasks() {
  const focusInfo = getFocusedCellInfo();
  const data = await apiFetch(buildTasksUrl());
  state.today = data.today;
  state.minDate = data.minDate;
  state.maxDate = data.maxDate;
  state.tasks = data.tasks;

  if (state.filter === 'default' && !state.exactDate) {
    state.activeTargets = state.tasks.filter((t) => t.state !== 'expired' && !t.done);
  }

  newDateInput.min = state.minDate;
  newDateInput.max = state.maxDate;
  if (!newDateInput.value || newDateInput.value < state.minDate || newDateInput.value > state.maxDate) {
    newDateInput.value = state.minDate;
  }

  renderTasks();
  restoreFocusedCell(focusInfo);
}

async function refreshActiveTargets() {
  const data = await apiFetch('/api/tasks?filter=default');
  state.activeTargets = data.tasks.filter((t) => t.state !== 'expired' && !t.done);
}

async function updateTask(taskId, patch) {
  setSaveStatus('Saving…');
  try {
    await apiFetch(`/api/tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    setSaveStatus('Saved');
    showToast('Saved', 'success');
    await loadTasks();
  } catch (err) {
    setSaveStatus('');
    if (err.status !== 401) {
      showToast(err.message, 'error');
    }
    await loadTasks().catch(() => {});
  }
}

function createReadonlyText(text, fallback = '—') {
  const div = document.createElement('div');
  div.className = text ? 'readonly-text' : 'readonly-text readonly-empty';
  div.textContent = text || fallback;
  return div;
}

function createAutoTextarea(value, placeholder, meta, onCommit) {
  const ta = document.createElement('textarea');
  ta.className = 'cell-textarea';
  ta.rows = 1;
  ta.value = value;
  ta.placeholder = placeholder;
  ta.dataset.taskId = meta.taskId;
  ta.dataset.col = meta.col;
  let lastSaved = value;

  ta.addEventListener('input', () => autoResize(ta));
  ta.addEventListener('blur', () => {
    const trimmed = ta.value.trim();
    if (ta.value !== trimmed) {
      ta.value = trimmed;
      autoResize(ta);
    }
    if (trimmed !== lastSaved) {
      lastSaved = trimmed;
      onCommit(trimmed);
    }
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      ta.blur();
    }
  });

  requestAnimationFrame(() => autoResize(ta));
  return ta;
}

function buildCarryOverPanel(task, activeTargets) {
  const panel = document.createElement('div');
  panel.className = 'carry-panel';

  const modeRow = document.createElement('div');
  modeRow.className = 'carry-mode-row';

  const existingLabel = document.createElement('label');
  const existingRadio = document.createElement('input');
  existingRadio.type = 'radio';
  existingRadio.name = `carry-mode-${task.id}`;
  existingRadio.value = 'existing';
  existingRadio.checked = activeTargets.length > 0;
  existingRadio.disabled = activeTargets.length === 0;
  existingLabel.append(existingRadio, document.createTextNode('Add to active task'));

  const newLabel = document.createElement('label');
  const newRadio = document.createElement('input');
  newRadio.type = 'radio';
  newRadio.name = `carry-mode-${task.id}`;
  newRadio.value = 'new';
  newRadio.checked = activeTargets.length === 0;
  newLabel.append(newRadio, document.createTextNode('Create new task'));

  modeRow.append(existingLabel, newLabel);
  panel.appendChild(modeRow);

  const selectEl = document.createElement('select');
  for (const target of activeTargets) {
    const opt = document.createElement('option');
    opt.value = target.id;
    opt.textContent = `${target.date} — ${target.task}`;
    selectEl.appendChild(opt);
  }

  const newWrap = document.createElement('div');
  newWrap.className = 'carry-new-fields';

  const newDateEl = document.createElement('input');
  newDateEl.type = 'date';
  newDateEl.min = state.minDate;
  newDateEl.max = state.maxDate;
  newDateEl.value = state.minDate;

  const newTitleEl = document.createElement('input');
  newTitleEl.type = 'text';
  newTitleEl.maxLength = 300;
  newTitleEl.value = task.task;
  newTitleEl.placeholder = 'New task title';

  newWrap.append(newDateEl, newTitleEl);

  function syncModeUI() {
    const useExisting = existingRadio.checked && activeTargets.length > 0;
    selectEl.classList.toggle('hidden', !useExisting);
    newWrap.classList.toggle('hidden', useExisting);
  }

  existingRadio.addEventListener('change', syncModeUI);
  newRadio.addEventListener('change', syncModeUI);
  syncModeUI();

  panel.append(selectEl, newWrap);

  const errLine = document.createElement('p');
  errLine.className = 'inline-error carry-error hidden';
  panel.appendChild(errLine);

  const actions = document.createElement('div');
  actions.className = 'carry-panel-actions';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'secondary-btn';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.addEventListener('click', () => {
    state.openCarryTaskId = null;
    renderTasks();
  });

  const applyBtn = document.createElement('button');
  applyBtn.type = 'button';
  applyBtn.className = 'primary-btn';
  applyBtn.textContent = 'Move left';
  applyBtn.addEventListener('click', async () => {
    errLine.classList.add('hidden');
    applyBtn.disabled = true;
    try {
      const useExisting = existingRadio.checked && activeTargets.length > 0;
      const body = useExisting
        ? { mode: 'existing', targetTaskId: selectEl.value }
        : { mode: 'new', date: newDateEl.value, task: newTitleEl.value.trim() };

      await apiFetch(`/api/tasks/${task.id}/carry-over`, {
        method: 'POST',
        body: JSON.stringify(body),
      });

      state.openCarryTaskId = null;
      setSaveStatus('Carried over');
      showToast('Carried over', 'success');
      await loadTasks();
    } catch (err) {
      errLine.textContent = err.message;
      errLine.classList.remove('hidden');
      if (err.status !== 401) {
        showToast(err.message, 'error');
      }
      applyBtn.disabled = false;
    }
  });

  actions.append(cancelBtn, applyBtn);
  panel.appendChild(actions);

  for (const inputEl of [selectEl, newDateEl, newTitleEl]) {
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyBtn.click();
      }
    });
  }

  return panel;
}

function renderTasks() {
  tbody.innerHTML = '';

  if (state.tasks.length === 0) {
    emptyStateEl.classList.remove('hidden');
    return;
  }
  emptyStateEl.classList.add('hidden');

  const activeTargets = state.activeTargets;

  for (const task of state.tasks) {
    const tr = document.createElement('tr');
    if (task.done) tr.classList.add('row-done');
    if (task.state === 'expired' && !task.done) tr.classList.add('row-expired');

    const isUpcoming = task.state === 'upcoming';
    const isExpired = task.state === 'expired';

    // 1. Date (Deadline)
    const dateTd = document.createElement('td');
    const dateWrap = document.createElement('div');
    dateWrap.className = 'date-cell';

    if (isUpcoming) {
      const dateInput = document.createElement('input');
      dateInput.type = 'date';
      dateInput.className = 'cell-input cell-date-input';
      dateInput.dataset.taskId = task.id;
      dateInput.dataset.col = 'date';
      dateInput.min = state.minDate;
      dateInput.max = state.maxDate;
      dateInput.value = task.date;
      dateInput.addEventListener('change', () => {
        if (dateInput.value && dateInput.value !== task.date) {
          updateTask(task.id, { date: dateInput.value });
        }
      });
      dateInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          dateInput.blur();
        }
      });
      dateWrap.appendChild(dateInput);
    } else {
      const dateText = document.createElement('span');
      dateText.className = 'date-text';
      dateText.textContent = task.date;
      dateWrap.appendChild(dateText);

      const tag = document.createElement('span');
      tag.className =
        task.state === 'due_today' ? 'state-tag tag-today' : 'state-tag tag-expired';
      tag.textContent = task.state === 'due_today' ? 'Today' : 'Expired';
      dateWrap.appendChild(tag);
    }
    dateTd.appendChild(dateWrap);

    // 2. Task
    const taskTd = document.createElement('td');
    if (isUpcoming) {
      const taskInput = document.createElement('input');
      taskInput.type = 'text';
      taskInput.maxLength = 300;
      taskInput.className = 'cell-input';
      taskInput.dataset.taskId = task.id;
      taskInput.dataset.col = 'task';
      taskInput.value = task.task;
      let lastTask = task.task;
      taskInput.addEventListener('blur', () => {
        const trimmed = taskInput.value.trim();
        if (!trimmed) {
          taskInput.value = lastTask;
          showToast('Task cannot be empty.', 'error');
          return;
        }
        if (trimmed !== lastTask) {
          lastTask = trimmed;
          updateTask(task.id, { task: trimmed });
        }
      });
      taskInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          taskInput.blur();
        }
      });
      taskTd.appendChild(taskInput);
    } else {
      taskTd.appendChild(createReadonlyText(task.task));
    }

    // 3. Done (only clickable on today's deadline; cross on missed expired tasks)
    const doneTd = document.createElement('td');
    doneTd.className = 'done-cell';
    if (isExpired && !task.done) {
      const cross = document.createElement('span');
      cross.className = 'done-cross';
      cross.textContent = '✕';
      cross.setAttribute('aria-label', 'Not completed');
      cross.title = 'Missed deadline';
      doneTd.appendChild(cross);
    } else {
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'done-checkbox';
      checkbox.dataset.taskId = task.id;
      checkbox.dataset.col = 'done';
      checkbox.checked = task.done;
      checkbox.disabled = isUpcoming || isExpired;
      checkbox.setAttribute('aria-label', `Mark "${task.task}" done`);
      if (isUpcoming) {
        checkbox.title = 'Can only be marked done on the deadline day (today)';
      }
      if (!checkbox.disabled) {
        checkbox.addEventListener('change', () => {
          updateTask(task.id, { done: checkbox.checked });
        });
        checkbox.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            checkbox.checked = !checkbox.checked;
            checkbox.blur();
            updateTask(task.id, { done: checkbox.checked });
          }
        });
      }
      doneTd.appendChild(checkbox);
    }

    // 4. What is done
    const whatDoneTd = document.createElement('td');
    if (!isExpired) {
      whatDoneTd.appendChild(
        createAutoTextarea(
          task.what_is_done,
          'What got done…',
          { taskId: task.id, col: 'what_is_done' },
          (val) => {
            updateTask(task.id, { what_is_done: val });
          }
        )
      );
    } else {
      whatDoneTd.appendChild(createReadonlyText(task.what_is_done));
    }

    // 5. What is left
    const whatLeftTd = document.createElement('td');
    if (!isExpired) {
      whatLeftTd.appendChild(
        createAutoTextarea(
          task.what_is_left,
          'What is left…',
          { taskId: task.id, col: 'what_is_left' },
          (val) => {
            updateTask(task.id, { what_is_left: val });
          }
        )
      );
    } else {
      whatLeftTd.appendChild(createReadonlyText(task.what_is_left));

      if (!task.done) {
        const actionsRow = document.createElement('div');
        actionsRow.className = 'carry-row-actions';

        if (task.carried_to_task_id) {
          const badge = document.createElement('span');
          badge.className = 'carried-badge';
          badge.textContent = `Moved → ${task.carried_to_date || 'task'}`;
          actionsRow.appendChild(badge);
        }

        const carryBtn = document.createElement('button');
        carryBtn.type = 'button';
        carryBtn.className = 'carry-btn';
        carryBtn.textContent = task.carried_to_task_id ? 'Move again →' : 'Carry over →';
        carryBtn.addEventListener('click', async () => {
          if (state.openCarryTaskId === task.id) {
            state.openCarryTaskId = null;
          } else {
            if (state.filter !== 'default' || state.exactDate) {
              await refreshActiveTargets();
            }
            state.openCarryTaskId = task.id;
          }
          renderTasks();
        });
        actionsRow.appendChild(carryBtn);
        whatLeftTd.appendChild(actionsRow);

        if (state.openCarryTaskId === task.id) {
          whatLeftTd.appendChild(buildCarryOverPanel(task, activeTargets));
        }
      }
    }

    tr.append(dateTd, taskTd, doneTd, whatDoneTd, whatLeftTd);
    tbody.appendChild(tr);
  }
}

// Filter tabs
for (const tab of filterTabs) {
  tab.addEventListener('click', async () => {
    state.filter = tab.dataset.filter;
    state.exactDate = '';
    dateFilterInput.value = '';
    clearDateFilterBtn.classList.add('hidden');

    for (const t of filterTabs) t.classList.toggle('active', t === tab);
    await loadTasks();
  });
}

dateFilterInput.addEventListener('change', async () => {
  state.exactDate = dateFilterInput.value;
  clearDateFilterBtn.classList.toggle('hidden', !state.exactDate);
  for (const t of filterTabs) {
    t.classList.toggle('active', !state.exactDate && t.dataset.filter === state.filter);
  }
  await loadTasks();
});

clearDateFilterBtn.addEventListener('click', async () => {
  state.exactDate = '';
  dateFilterInput.value = '';
  clearDateFilterBtn.classList.add('hidden');
  for (const t of filterTabs) t.classList.toggle('active', t.dataset.filter === state.filter);
  await loadTasks();
});

// Add task row inside table
newDateInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    addForm.requestSubmit();
  }
});

for (const ta of [newDoneNotesInput, newLeftNotesInput]) {
  ta.addEventListener('input', () => autoResize(ta));
  ta.addEventListener('blur', () => {
    const trimmed = ta.value.trim();
    if (ta.value !== trimmed) {
      ta.value = trimmed;
      autoResize(ta);
    }
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      addForm.requestSubmit();
    }
  });
  requestAnimationFrame(() => autoResize(ta));
}

addForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  formErrorEl.classList.add('hidden');

  const taskText = newTaskInput.value.trim();
  const doneNotes = newDoneNotesInput.value.trim();
  const leftNotes = newLeftNotesInput.value.trim();
  const date = newDateInput.value;
  if (!taskText) {
    showToast('Task cannot be empty.', 'error');
    newTaskInput.focus();
    return;
  }

  try {
    await apiFetch('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        date,
        task: taskText,
        what_is_done: doneNotes,
        what_is_left: leftNotes,
      }),
    });

    newTaskInput.value = '';
    newDoneNotesInput.value = '';
    newLeftNotesInput.value = '';
    autoResize(newDoneNotesInput);
    autoResize(newLeftNotesInput);
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setSaveStatus('Added');
    showToast('Task added', 'success');
    await loadTasks();
  } catch (err) {
    if (err.status !== 401) {
      showToast(err.message, 'error');
    }
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.user) {
    loadTasks().catch(() => {});
  }
});

logoutBtn.addEventListener('click', async () => {
  await apiFetch('/auth/logout', { method: 'POST' });
  window.location.reload();
});

async function init() {
  syncThemeLabel();

  const params = new URLSearchParams(window.location.search);
  const authError = params.get('auth_error');
  if (authError) {
    authErrorEl.textContent = `Google sign-in failed (${authError}). Please try again.`;
    authErrorEl.classList.remove('hidden');
  }

  const me = await apiFetch('/api/me');
  if (!me.authenticated) {
    loginView.classList.remove('hidden');
    return;
  }

  state.user = me.user;
  userEmailEl.textContent = me.user.email || 'Signed in';
  appView.classList.remove('hidden');
  await loadTasks();
}

init().catch((err) => {
  console.error(err);
});

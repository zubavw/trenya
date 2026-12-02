'use strict';

const $ = id => document.getElementById(id);
const maximumWeek = 9999;
const formatter = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const dayById = new Map(DAYS.map(day => [day.id, day]));
const previousDay = /^[1-4]$/;
let week = 1;
let dayId = 1;
let journal = {};
let restUntil = 0;
let restInterval;
let toastTimeout;
let installPrompt;

function numeric(value) {
  const clean = String(value ?? '').trim().replace(',', '.');
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(clean)) return null;
  const number = Number(clean);
  return Number.isFinite(number) ? number : null;
}

function plural(count, one, few, many) {
  const last = count % 10;
  return count % 100 >= 11 && count % 100 <= 14 ? many : last === 1 ? one : last >= 2 && last <= 4 ? few : many;
}

function isWeek(value) {
  return /^\d{1,4}$/.test(value) && Number(value) >= 1 && Number(value) <= maximumWeek;
}

function inspectKey(key) {
  let match = /^w(\d{1,4})_d([1-4])e(e\d+)_(done|[sr][1-4])$/.exec(key);
  if (match && isWeek(match[1])) {
    const exercise = dayById.get(Number(match[2])).exercises.find(item => item.id === match[3]);
    const slot = match[4];
    if (exercise && (slot === 'done' || Number(slot[1]) <= exercise.sets)) {
      return { week: Number(match[1]), day: Number(match[2]), exercise, slot };
    }
  }
  match = /^(?:w(\d{1,4})_d([1-4])_complete|notes_w(\d{1,4})_d([1-4]))$/.exec(key);
  if (match && isWeek(match[1] ?? match[3])) {
    return { week: Number(match[1] ?? match[3]), day: Number(match[2] ?? match[4]), slot: match[1] ? 'complete' : 'notes' };
  }
  return null;
}

function validateEntry(key, value) {
  if (typeof value !== 'string') return false;
  const record = inspectKey(key);
  if (!record) return false;
  if (record.slot === 'notes') return value.length <= 20000;
  if (record.slot === 'done' || record.slot === 'complete') return value === '0' || value === '1';
  const n = numeric(value);
  if (n === null) return false;
  return record.slot.startsWith('r')
    ? Number.isInteger(n) && n <= 999 && !record.exercise.isTime
    : n <= 9999;
}

function validStoredEntry(key, value) {
  const record = inspectKey(key);
  if (!record || typeof value !== 'string') return false;
  if (record.slot.startsWith('s') || record.slot === 'notes') return value.length <= 20000;
  return validateEntry(key, value);
}

function readJournal() {
  const records = {};
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    const value = localStorage.getItem(key);
    if (validStoredEntry(key, value) && value !== '') records[key] = value;
  }
  return records;
}

function showStatus(message) {
  const status = $('appStatus');
  status.textContent = message;
  status.hidden = false;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => { status.hidden = true; }, 5400);
}

function storeValue(key, value) {
  try {
    if (value === '') {
      localStorage.removeItem(key);
      delete journal[key];
    } else {
      localStorage.setItem(key, value);
      journal[key] = value;
    }
    return true;
  } catch {
    showStatus('Браузер не смог сохранить запись. Проверь доступ к хранилищу.');
    return false;
  }
}

function storePreference(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    showStatus('Браузер не смог запомнить выбранный день или неделю.');
  }
}

function dayKey(day, suffix, atWeek = week) {
  return `w${atWeek}_d${day}_${suffix}`;
}

function exerciseKey(day, exercise, suffix, atWeek = week) {
  return `w${atWeek}_d${day}e${exercise}_${suffix}`;
}

function hasExternalOnly(exercise) {
  return exercise.svg === 'pullup' || exercise.svg === 'dips';
}

function renderSetInputs(day, exercise) {
  const unit = exercise.isTime ? 'сек' : 'кг';
  const weightLabel = hasExternalOnly(exercise) ? '+кг' : unit;
  return Array.from({ length: exercise.sets }, (_, index) => {
    const slot = index + 1;
    const label = `${exercise.name}, подход ${slot}`;
    const repetitions = exercise.isTime ? '' : `<input class="weight-input" data-slot="r${slot}" type="text"
      inputmode="numeric" maxlength="3" placeholder="повт." aria-label="${label}, повторения">`;
    return `<div class="weight-input-group">
      <span class="set-indicator">Подход ${slot}</span>
      <input class="weight-input" data-slot="s${slot}" type="text" inputmode="${exercise.isTime ? 'numeric' : 'decimal'}"
        maxlength="8" placeholder="${weightLabel}" aria-label="${label}, ${unit}">
      ${repetitions}
    </div>`;
  }).join('');
}

function renderDays() {
  $('daysContainer').innerHTML = DAYS.map(day => `
    <section class="day-content" data-day="${day.id}" aria-labelledby="day-heading-${day.id}">
      <div class="day-header">
        <h2 id="day-heading-${day.id}">${day.name} <span>${day.subtitle}</span></h2>
        <p>${day.desc}</p>
        <div class="progress-bar" aria-hidden="true"><div class="progress-fill"></div></div>
        <div class="progress-text"><span class="done-count"></span><span>${day.exercises.length} упражнений</span></div>
      </div>
      ${day.exercises.map(exercise => {
        const [start, finish] = EXERCISES_SVG[exercise.svg];
        const description = hasExternalOnly(exercise) ? 'Укажи повторы. Вес — добавленное отягощение.' : '';
        return `<article class="exercise" data-day="${day.id}" data-ex="${exercise.id}">
          <div class="exercise-header">
            <button type="button" class="checkbox exercise-done" aria-pressed="false" aria-label="Отметить — ${exercise.name}">
              <svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3" aria-hidden="true"><path d="M5 12l5 5 9-11"/></svg>
            </button>
            <button type="button" class="exercise-open" aria-expanded="false" aria-controls="exercise-${day.id}-${exercise.id}">
              <span class="exercise-title">${exercise.name}<span class="sets">${exercise.sets} × ${exercise.reps}</span></span>
              <span class="toggle-arrow" aria-hidden="true">⌄</span>
            </button>
          </div>
          <div class="exercise-body" id="exercise-${day.id}-${exercise.id}" hidden>
            <div class="weight-tracker">
              <div class="weight-tracker-title">
                <span>Запись подходов</span>
                <span class="last-week"></span>
              </div>
              ${description ? `<p class="card-context">${description}</p>` : ''}
              <div class="weight-inputs" style="--set-count:${exercise.sets}">${renderSetInputs(day.id, exercise)}</div>
            </div>
            <details class="exercise-guide">
              <summary>Техника упражнения</summary>
              <div class="exercise-illustration">
                <div class="phases" aria-hidden="true">
                  <div class="phase">${start}<div class="phase-label">Старт</div></div>
                  <span class="phase-arrow">→</span>
                  <div class="phase">${finish}<div class="phase-label">Финиш</div></div>
                </div>
              </div>
              <div class="exercise-details">
                <p class="technique-text">${exercise.tech}</p>
                <p class="technique-text">${exercise.target}</p>
              </div>
            </details>
          </div>
        </article>`;
      }).join('')}
      <div class="notes-section">
        <h3><label for="notes-${day.id}">Заметки за тренировку</label></h3>
        <textarea id="notes-${day.id}" maxlength="20000" placeholder="Самочувствие, техника, что изменить в следующий раз"></textarea>
      </div>
      <button type="button" class="complete-day-btn" aria-pressed="false">Завершить тренировку</button>
    </section>`).join('');
}

function showDay(next) {
  dayId = next;
  document.querySelectorAll('.day-tab, .day-content').forEach(element => {
    const selected = Number(element.dataset.day) === dayId;
    element.classList.toggle('active', selected);
    if (element.matches('button')) element.setAttribute('aria-pressed', String(selected));
  });
}

function updateDay(day) {
  const section = document.querySelector(`.day-content[data-day="${day.id}"]`);
  const completed = journal[dayKey(day.id, 'complete')] === '1';
  let count = 0;
  section.querySelectorAll('.exercise').forEach(card => {
    const checked = journal[exerciseKey(day.id, card.dataset.ex, 'done')] === '1';
    if (checked) count++;
    card.classList.toggle('done', checked);
    card.querySelector('.exercise-done').setAttribute('aria-pressed', String(checked));
  });
  section.querySelector('.done-count').textContent = `${count} выполнено`;
  section.querySelector('.progress-fill').style.width = `${100 * count / day.exercises.length}%`;
  const button = section.querySelector('.complete-day-btn');
  button.classList.toggle('done', completed);
  button.setAttribute('aria-pressed', String(completed));
  button.textContent = completed ? '✓ Тренировка завершена' : 'Завершить тренировку';
  document.querySelector(`.day-tab[data-day="${day.id}"]`).classList.toggle('completed', completed);
}

function readSet(day, exercise, slot, atWeek) {
  const weight = numeric(journal[exerciseKey(day, exercise.id, 's' + slot, atWeek)]);
  const reps = exercise.isTime ? null : numeric(journal[exerciseKey(day, exercise.id, 'r' + slot, atWeek)]);
  return { weight, reps };
}

function readSets(day, exercise, atWeek) {
  return Array.from({ length: exercise.sets }, (_, index) => readSet(day, exercise, index + 1, atWeek));
}

function bestSet(day, exercise, atWeek) {
  const logged = readSets(day, exercise, atWeek).filter(set => (set.weight ?? 0) > 0 || (set.reps ?? 0) > 0);
  return logged.sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0) || (b.reps ?? 0) - (a.reps ?? 0))[0] ?? null;
}

function formatSet(set, exercise) {
  if (!set) return '—';
  if (exercise.isTime) return `${formatter.format(set.weight)} с`;
  const weight = set.weight !== null && set.weight > 0 ? `${formatter.format(set.weight)} кг` : '';
  return [weight, set.reps !== null && set.reps > 0 ? `${set.reps} повт.` : ''].filter(Boolean).join(' × ') || '—';
}

function populatedWeeks() {
  return [...new Set(Object.entries(journal).flatMap(([key, value]) => {
    const entry = inspectKey(key);
    if (!entry || value === '' || value === '0') return [];
    return [entry.week];
  }))].sort((a, b) => a - b);
}

function priorSet(day, exercise, earlierWeeks) {
  for (let index = earlierWeeks.length - 1; index >= 0; index--) {
    const previousWeek = earlierWeeks[index];
    const set = bestSet(day, exercise, previousWeek);
    if (set) return { set, week: previousWeek };
  }
  return null;
}

function loadWeek() {
  const earlierWeeks = populatedWeeks().filter(number => number < week);
  document.querySelectorAll('.exercise').forEach(card => {
    const day = Number(card.dataset.day);
    const exercise = dayById.get(day).exercises.find(item => item.id === card.dataset.ex);
    card.querySelectorAll('[data-slot]').forEach(input => {
      input.value = journal[exerciseKey(day, exercise.id, input.dataset.slot)] ?? '';
      input.removeAttribute('aria-invalid');
    });
    const earlier = priorSet(day, exercise, earlierWeeks);
    card.querySelector('.last-week').textContent = earlier
      ? `Нед. ${earlier.week} · ${formatSet(earlier.set, exercise)}` : '';
  });
  DAYS.forEach(day => {
    $(`notes-${day.id}`).value = journal[`notes_w${week}_d${day.id}`] ?? '';
    updateDay(day);
  });
  $('currentWeekLabel').textContent = `Неделя ${week}`;
  $('weekNumDisplay').textContent = `${week}`;
  $('weekPrev').disabled = week === 1;
  $('weekNext').disabled = week === maximumWeek;
  if (document.querySelector('.main-tab.active').dataset.section === 'progress') renderProgress();
}

function trackedSetsFor(atWeek) {
  return DAYS.flatMap(day => day.exercises.flatMap(exercise => readSets(day.id, exercise, atWeek)
    .filter(set => (set.weight ?? 0) > 0 || (set.reps ?? 0) > 0)
    .map(set => ({ ...set, exercise }))));
}

function completedCount(atWeek) {
  return DAYS.filter(day => journal[dayKey(day.id, 'complete', atWeek)] === '1').length;
}

function movement(current, before, exercise) {
  if (!current || !before) return '';
  const weight = (current.weight ?? 0) - (before.weight ?? 0);
  if (weight !== 0 && (exercise.isTime || (current.weight !== null && before.weight !== null))) {
    return `<span class="delta ${weight > 0 ? 'up' : 'down'}">${weight > 0 ? '+' : '−'}${formatter.format(Math.abs(weight))} ${exercise.isTime ? 'с' : 'кг'}</span>`;
  }
  if (weight === 0 && current.reps !== null && before.reps !== null && current.reps !== before.reps) {
    const reps = current.reps - before.reps;
    return `<span class="delta ${reps > 0 ? 'up' : 'down'}">${reps > 0 ? '+' : '−'}${Math.abs(reps)} повт.</span>`;
  }
  return '';
}

function renderProgress() {
  const weeks = populatedWeeks();
  const earlier = weeks.filter(number => number < week);
  const completed = weeks.filter(number => completedCount(number) > 0);
  const completedWeeks = new Set(completed);
  const sets = weeks.flatMap(trackedSetsFor);
  let streak = 0;
  for (let latest = completed.at(-1); completedWeeks.has(latest); latest--) streak++;
  $('totalWorkouts').textContent = completed.reduce((count, number) => count + completedCount(number), 0);
  $('totalSets').textContent = sets.length;
  $('currentStreak').textContent = streak;

  const weekSets = trackedSetsFor(week);
  const measured = weekSets.filter(set => !set.exercise.isTime && set.weight > 0 && set.reps > 0);
  const volume = measured.reduce((total, set) => total + set.weight * set.reps, 0);
  const done = completedCount(week);
  $('weekSummary').innerHTML = `
    <p class="week-totals"><strong>${done} / ${DAYS.length}</strong> тренировок · <strong>${weekSets.length}</strong> ${plural(weekSets.length, 'подход', 'подхода', 'подходов')}</p>
    <p class="card-context">${measured.length
      ? `Объём ${formatter.format(volume)} кг × повт. по ${measured.length} подходам с весом и повторами.`
      : 'Объём появится после записи веса и повторов в одном подходе.'}</p>`;

  const moves = DAYS.flatMap(day => day.exercises.flatMap(exercise => {
    const current = bestSet(day.id, exercise, week);
    const previous = priorSet(day.id, exercise, earlier);
    if (!current && !previous) return [];
    return [`<div class="exercise-progress-item">
      <div class="epi-name">${exercise.name}</div>
      <div class="epi-row"><span>${previous ? `Нед. ${previous.week} · ${formatSet(previous.set, exercise)} → ` : ''}<span class="val">${formatSet(current, exercise)}</span></span>
      ${movement(current, previous?.set, exercise)}</div>
    </div>`];
  }));
  $('exerciseProgressList').innerHTML = moves.length ? moves.join('') : '<p class="empty-state">Здесь появятся твои подходы. Запиши вес, повторы или время на вкладке «Тренировки».</p>';

  $('weekHistory').innerHTML = weeks.length ? [...weeks].reverse().map(number => {
    const count = completedCount(number);
    const loggedSets = trackedSetsFor(number).length;
    return `<button type="button" class="history-week${number === week ? ' selected' : ''}" data-week="${number}" aria-pressed="${number === week}">
      <span>Неделя ${number}</span><span>${count}/${DAYS.length} тренировок · ${loggedSets} ${plural(loggedSets, 'подход', 'подхода', 'подходов')}</span>
    </button>`;
  }).join('') : '<p class="empty-state">В этом браузере пока нет записей. Если журнал на другом устройстве, открой «Журнал» → «Загрузить журнал».</p>';
}

function setWeek(next) {
  if (next < 1 || next > maximumWeek) return;
  week = next;
  storePreference('currentWeek', week);
  loadWeek();
}

function exportJournal() {
  const file = new Blob([JSON.stringify({ app: 'zubavw-trenya', version: 1, week, day: dayId, records: journal }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = `trenya-journal-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  $('journalStatus').textContent = 'Копия журнала подготовлена.';
}

async function importJournal(file) {
  if (!file) return;
  const status = $('journalStatus');
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error('size');
    const data = JSON.parse(await file.text());
    if (data?.app !== 'zubavw-trenya' || data.version !== 1 || !data.records || typeof data.records !== 'object' || Array.isArray(data.records)) {
      throw new Error('format');
    }
    const entries = Object.entries(data.records);
    if (!entries.every(([key, value]) => validStoredEntry(key, value))) throw new Error('entry');
    journal = readJournal();
    const newRecords = entries.filter(([key]) => !Object.hasOwn(journal, key));
    const conflicts = entries.filter(([key, value]) => Object.hasOwn(journal, key) && journal[key] !== value);
    const installed = [];
    try {
      for (const [key, value] of newRecords) {
        localStorage.setItem(key, value);
        installed.push(key);
      }
    } catch (error) {
      installed.forEach(key => localStorage.removeItem(key));
      throw error;
    }
    const wasEmpty = Object.keys(journal).length === 0;
    newRecords.forEach(([key, value]) => { journal[key] = value; });
    if (wasEmpty && isWeek(String(data.week))) setWeek(Number(data.week));
    else loadWeek();
    if (wasEmpty && previousDay.test(String(data.day))) {
      showDay(Number(data.day));
      storePreference('activeDay', Number(data.day));
    }
    status.textContent = `Добавлено записей: ${newRecords.length}.${conflicts.length ? ` Расхождений: ${conflicts.length}. Сохранены записи с этого устройства.` : ''}`;
  } catch {
    status.textContent = 'Не удалось загрузить журнал. Выбери JSON-копию из этого приложения и проверь доступ к хранилищу.';
  }
}

function drawRest() {
  const clock = $('restClock');
  if (!restUntil) {
    clock.textContent = 'Выбери время отдыха';
    return;
  }
  const remaining = Math.max(0, Math.ceil((restUntil - Date.now()) / 1000));
  if (remaining === 0) {
    restUntil = 0;
    clearInterval(restInterval);
    clock.textContent = 'Отдых закончен';
    showStatus('Отдых закончен');
    navigator.vibrate?.(160);
    return;
  }
  clock.textContent = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
}

function bindEvents() {
  document.querySelector('.main-tabs').addEventListener('click', event => {
    const button = event.target.closest('.main-tab');
    if (!button) return;
    document.querySelectorAll('.main-tab').forEach(tab => {
      tab.classList.toggle('active', tab === button);
      tab.setAttribute('aria-pressed', String(tab === button));
    });
    document.querySelectorAll('.main-section').forEach(section => {
      section.classList.toggle('active', section.dataset.section === button.dataset.section);
    });
    if (button.dataset.section === 'progress') renderProgress();
    window.scrollTo(0, 0);
  });
  $('dayTabs').addEventListener('click', event => {
    const button = event.target.closest('.day-tab');
    if (!button) return;
    showDay(Number(button.dataset.day));
    storePreference('activeDay', dayId);
  });
  $('daysContainer').addEventListener('click', event => {
    const trigger = event.target.closest('button');
    if (!trigger) return;
    const day = dayById.get(Number(trigger.closest('.day-content').dataset.day));
    const card = trigger.closest('.exercise');
    if (trigger.matches('.exercise-open')) {
      const body = $(trigger.getAttribute('aria-controls'));
      body.hidden = !body.hidden;
      trigger.setAttribute('aria-expanded', String(!body.hidden));
      card.classList.toggle('expanded', !body.hidden);
    }
    if (trigger.matches('.exercise-done')) {
      const key = exerciseKey(day.id, card.dataset.ex, 'done');
      if (storeValue(key, journal[key] === '1' ? '0' : '1')) updateDay(day);
    }
    if (trigger.matches('.complete-day-btn')) {
      const key = dayKey(day.id, 'complete');
      const completed = journal[key] === '1';
      if (storeValue(key, completed ? '0' : '1')) {
        updateDay(day);
        showStatus(completed ? 'Отметка о завершении снята' : 'Тренировка сохранена');
      }
    }
  });
  $('daysContainer').addEventListener('input', event => {
    const input = event.target;
    if (input.matches('textarea')) storeValue(`notes_w${week}_d${input.closest('.day-content').dataset.day}`, input.value);
    if (!input.matches('[data-slot]')) return;
    const card = input.closest('.exercise');
    const key = exerciseKey(card.dataset.day, card.dataset.ex, input.dataset.slot);
    const value = input.value.trim();
    const valid = value === '' || validateEntry(key, value);
    input.setAttribute('aria-invalid', String(!valid));
    if (valid) storeValue(key, value);
  });
  $('daysContainer').addEventListener('focusout', event => {
    const input = event.target;
    if (input.getAttribute('aria-invalid') !== 'true') return;
    const card = input.closest('.exercise');
    const key = exerciseKey(card.dataset.day, card.dataset.ex, input.dataset.slot);
    input.value = journal[key] ?? '';
    input.removeAttribute('aria-invalid');
    showStatus('Значение не записано. Проверь число в подходе.');
  });
  $('weekPrev').addEventListener('click', () => setWeek(week - 1));
  $('weekNext').addEventListener('click', () => setWeek(week + 1));
  $('weekHistory').addEventListener('click', event => {
    const button = event.target.closest('[data-week]');
    if (button) setWeek(Number(button.dataset.week));
  });
  $('openSettings').addEventListener('click', () => {
    $('journalStatus').textContent = '';
    $('settingsDialog').showModal();
  });
  $('closeSettings').addEventListener('click', () => $('settingsDialog').close());
  $('exportJournal').addEventListener('click', exportJournal);
  $('installApp').addEventListener('click', async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    installPrompt = null;
    $('installApp').hidden = true;
  });
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    $('installApp').hidden = false;
  });
  $('importJournal').addEventListener('click', () => $('journalFile').click());
  $('journalFile').addEventListener('change', async event => {
    await importJournal(event.target.files[0]);
    event.target.value = '';
  });
  $('openRest').addEventListener('click', () => {
    const panel = $('restPanel');
    panel.hidden = !panel.hidden;
    $('openRest').setAttribute('aria-expanded', String(!panel.hidden));
  });
  $('restPanel').addEventListener('click', event => {
    const button = event.target.closest('[data-rest]');
    if (!button) return;
    clearInterval(restInterval);
    restUntil = Date.now() + Number(button.dataset.rest) * 1000;
    drawRest();
    restInterval = setInterval(drawRest, 250);
  });
  $('restStop').addEventListener('click', () => {
    clearInterval(restInterval);
    restUntil = 0;
    drawRest();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && restUntil) drawRest();
  });
  window.addEventListener('storage', event => {
    if (event.key !== null && !inspectKey(event.key)) return;
    journal = readJournal();
    loadWeek();
  });
}

function init() {
  try {
    journal = readJournal();
    const savedWeek = localStorage.getItem('currentWeek');
    const savedDay = localStorage.getItem('activeDay');
    if (isWeek(savedWeek)) week = Number(savedWeek);
    if (previousDay.test(savedDay)) dayId = Number(savedDay);
  } catch {
    showStatus('Хранилище браузера недоступно.');
  }
  renderDays();
  showDay(dayId);
  loadWeek();
  bindEvents();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      showStatus('Офлайн-режим пока недоступен. Обнови страницу при подключении к сети.');
    });
  }
}

init();

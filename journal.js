'use strict';

const $ = id => document.getElementById(id);
const maximumWeek = 9999;
const formatter = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const plans = { mass8: CYCLE_DAYS, mass: MASS_DAYS, legacy: DAYS };
const daysByPlan = Object.fromEntries(Object.entries(plans).map(([name, days]) => [
  name, new Map(days.map(day => [day.id, day]))
]));
const legacyDayLabels = ['Пн', 'Вт', 'Чт', 'Пт'];
const metrics = { bodyWeight: ['Вес', 'кг'], waist: ['Талия', 'см'], arm: ['Обхват плеча', 'см'] };
const planPreferenceKey = 'trenya_active_plan';
const previousDay = /^[1-4]$/;
let plan = 'mass8';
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

function exercisesFor(day) {
  return day.exercises.flatMap(exercise => [exercise, ...(exercise.alternatives ?? [])]);
}

function planPrefix(name = plan) {
  return name === 'legacy' ? '' : `${name}_`;
}

function maximumSets(exercise, name = plan) {
  if (name === 'mass8') return 6;
  return name !== 'legacy' && !exercise.singleRound ? 4 : exercise.sets;
}

function inspectKey(key) {
  if (typeof key !== 'string') return null;
  const name = /^(mass8|mass)_/.exec(key)?.[1] ?? 'legacy';
  const localKey = key.slice(planPrefix(name).length);
  let match = /^w(\d{1,4})_d([1-4])e(e\d+)_(done|variant|slots|[sri][1-6])$/.exec(localKey);
  if (match && isWeek(match[1])) {
    const exercise = exercisesFor(daysByPlan[name].get(Number(match[2]))).find(item => item.id === match[3]);
    const slot = match[4];
    if (!exercise) return null;
    const limit = maximumSets(exercise, name);
    if (slot === 'variant' ? exercise.alternatives?.length : slot === 'done' ||
      (slot === 'slots' && name !== 'legacy' && !exercise.singleRound) || Number(slot[1]) <= limit) {
      return { plan: name, week: Number(match[1]), day: Number(match[2]), exercise, slot };
    }
  }
  match = /^(?:w(\d{1,4})_d([1-4])_complete|notes_w(\d{1,4})_d([1-4]))$/.exec(localKey);
  if (match && isWeek(match[1] ?? match[3])) {
    return { plan: name, week: Number(match[1] ?? match[3]), day: Number(match[2] ?? match[4]), slot: match[1] ? 'complete' : 'notes' };
  }
  match = /^w(\d{1,4})_(bodyWeight|waist|arm)$/.exec(localKey);
  if (name !== 'legacy' && match && isWeek(match[1]) && (match[2] !== 'arm' || name === 'mass8')) {
    return { plan: name, week: Number(match[1]), slot: match[2] };
  }
  return null;
}

function validateEntry(key, value) {
  if (typeof value !== 'string') return false;
  const record = inspectKey(key);
  if (!record) return false;
  if (record.slot === 'notes') return value.length <= 20000;
  if (record.slot === 'done' || record.slot === 'complete') return value === '0' || value === '1';
  if (record.slot === 'variant') return [record.exercise, ...record.exercise.alternatives].some(exercise => exercise.id === value);
  const n = numeric(value);
  if (n === null) return false;
  if (record.slot === 'slots') return Number.isInteger(n) && n > 0 && n <= maximumSets(record.exercise, record.plan);
  if (Object.hasOwn(metrics, record.slot)) return n > 0 && n <= 999;
  if (record.slot.startsWith('i')) return record.plan !== 'legacy' && Number.isInteger(n) && n <= 9 && !record.exercise.isTime;
  if (record.slot.startsWith('r')) return Number.isInteger(n) && n <= 999 && !record.exercise.isTime;
  return n <= 9999;
}

function validStoredEntry(key, value) {
  const record = inspectKey(key);
  if (!record || typeof value !== 'string') return false;
  if (record.plan === 'legacy' && record.slot.startsWith('s')) return value.length <= 20000;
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
  return `${planPrefix()}w${atWeek}_d${day}_${suffix}`;
}

function exerciseKey(day, exercise, suffix, atWeek = week) {
  return `${planPrefix()}w${atWeek}_d${day}e${exercise}_${suffix}`;
}

function noteKey(day) {
  return `${planPrefix()}notes_w${week}_d${day}`;
}

function metricKey(metric, atWeek = week) {
  return `${planPrefix()}w${atWeek}_${metric}`;
}

function readView(name) {
  const savedWeek = localStorage.getItem(planPrefix(name) + 'currentWeek');
  const savedDay = localStorage.getItem(planPrefix(name) + 'activeDay');
  return {
    week: isWeek(savedWeek) ? Number(savedWeek) : 1,
    day: previousDay.test(savedDay) ? Number(savedDay) : 1
  };
}

function plannedSets(day, exercise, index, atWeek = week) {
  if (plan === 'mass8') return exercise.weeklySets[Math.min(atWeek, 3) - 1];
  if (plan === 'legacy' || day.optional || atWeek >= 3) return exercise.sets;
  return Math.min(exercise.sets, atWeek === 1 && index >= 4 ? 1 : 2);
}

function variantFor(day, exercise, earlier) {
  if (!exercise.alternatives?.length) return exercise;
  let selected = journal[exerciseKey(day.id, exercise.id, 'variant')];
  if (selected === undefined) {
    for (const previous of earlier) {
      selected = journal[exerciseKey(day.id, exercise.id, 'variant', previous)];
      if (selected !== undefined) break;
    }
  }
  return exercise.alternatives.find(option => option.id === selected) ?? exercise;
}

function hasExternalOnly(exercise) {
  return exercise.svg === 'pullup' || exercise.svg === 'dips';
}

function visibleSetCount(day, exercise, planned) {
  const saved = numeric(journal[exerciseKey(day.id, exercise.id, 'slots')]) ?? 0;
  let visible = Math.max(planned, saved);
  const limit = maximumSets(exercise);
  for (let slot = visible + 1; slot <= limit; slot++) {
    if (['s', 'r', 'i'].some(field => journal[exerciseKey(day.id, exercise.id, field + slot)] !== undefined)) visible = slot;
  }
  return visible;
}

function renderSetInputs(exercise, count, offset = 0) {
  const unit = exercise.isTime ? 'сек' : 'кг';
  const weightLabel = hasExternalOnly(exercise) ? '+кг' : unit;
  return Array.from({ length: count }, (_, index) => {
    const slot = offset + index + 1;
    const label = `${exercise.name}, подход ${slot}`;
    const repetitions = exercise.isTime ? '' : `<input class="weight-input" data-slot="r${slot}" type="text"
      inputmode="numeric" maxlength="3" placeholder="повт." aria-label="${label}, повторения${exercise.perSide ? ` на ${exercise.sideUnit ?? 'руку'}` : ''}">`;
    const reserve = plan !== 'legacy' && !exercise.isTime ? `<input class="weight-input rir-input" data-slot="i${slot}" type="text"
      inputmode="numeric" maxlength="1" placeholder="запас" aria-label="${label}, повторов в запасе">` : '';
    return `<div class="weight-input-group">
      <span class="set-indicator">Подход ${slot}</span>
      <input class="weight-input" data-slot="s${slot}" type="text" inputmode="${exercise.isTime ? 'numeric' : 'decimal'}"
        maxlength="8" placeholder="${weightLabel}" aria-label="${label}, ${unit}">
      ${repetitions}
      ${reserve}
    </div>`;
  }).join('');
}

function stageDescription(day) {
  if (plan === 'legacy') return day.desc;
  if (plan === 'mass8') {
    if (day.optional) return week < 3
      ? 'Лёгкое закрепление откроется с третьей недели.'
      : 'Дополнительная тренировка. Оставляй около 4 повторов в запасе.';
    if (week === 1) return 'Возвращение. Оставляй 3–4 повтора в запасе.';
    if (week === 2) return 'Добавляем подходы по плану. Оставляй 2–3 повтора в запасе.';
    return day.id === 2
      ? 'Ноги и спина. Оставляй 2–3 повтора в запасе.'
      : 'Приоритет плеч и рук. Оставляй около 2 повторов в запасе.';
  }
  if (day.optional) return week <= 2
    ? 'Дополнительная тренировка после двух недель возвращения.'
    : 'Если успеваешь четвёртый раз, выбери 2–4 упражнения. Оставляй запас к следующей тренировке.';
  if (week === 1) return 'Возвращение · оставляй 3–4 чистых повтора в запасе.';
  if (week === 2) return 'Возвращение · если восстановился, сделай до двух рабочих подходов. Оставляй 2–3 повтора в запасе.';
  return 'Набор массы · доведи подходы до верхней границы повторов, затем прибавь вес.';
}

function renderExercise(day, base, index, earlier) {
  const exercise = variantFor(day, base, earlier);
  const numberOfSets = plannedSets(day, exercise, index);
  const visibleSets = visibleSetCount(day, exercise, numberOfSets);
  const [start, finish] = EXERCISES_SVG[exercise.svg] ?? [];
  const description = hasExternalOnly(exercise) ? 'Укажи повторы. Вес — добавленное отягощение.'
    : exercise.sideUnit === 'ногу' ? 'Вес по шкале тренажёра и повторы на одну ногу.'
    : exercise.perSide ? 'Введи вес одной гантели или одной стороны блока и повторы на руку.' : '';
  const variants = base.alternatives?.length ? `<label class="variant-label">Вариант упражнения
    <select class="exercise-variant" data-base="${base.id}">
      ${[base, ...base.alternatives].map(option =>
        `<option value="${option.id}"${option.id === exercise.id ? ' selected' : ''}>${option.name}</option>`
      ).join('')}
    </select></label>` : '';
  return `<article class="exercise" data-day="${day.id}" data-base="${base.id}" data-ex="${exercise.id}">
    <div class="exercise-header">
      <button type="button" class="checkbox exercise-done" aria-pressed="false" aria-label="Отметить — ${exercise.name}">
        <svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3" aria-hidden="true"><path d="M5 12l5 5 9-11"/></svg>
      </button>
      <button type="button" class="exercise-open" aria-expanded="false" aria-controls="exercise-${day.id}-${base.id}">
        <span class="exercise-title">${exercise.name}<span class="sets">${numberOfSets} × ${exercise.reps}</span></span>
        <span class="toggle-arrow" aria-hidden="true">⌄</span>
      </button>
    </div>
    <div class="exercise-body" id="exercise-${day.id}-${base.id}" hidden>
      <div class="weight-tracker">
        ${variants}
        <div class="weight-tracker-title">
          <span>Запись подходов</span>
          <span class="last-week"></span>
        </div>
        ${week === 1 && exercise.start && !bestSet(day.id, exercise, week) ? `<p class="card-context">После разминки попробуй ${exercise.start}. Подстрой по запасу повторов.</p>` : ''}
        ${description ? `<p class="card-context">${description}</p>` : ''}
        <div class="weight-inputs" style="--set-count:${Math.min(visibleSets, 4)}">${renderSetInputs(exercise, visibleSets)}</div>
        ${plan !== 'legacy' && !exercise.singleRound ? `<button type="button" class="btn-cancel add-set"${visibleSets >= maximumSets(exercise) ? ' hidden' : ''}>+ Подход</button>` : ''}
        <p class="set-warning" role="status" hidden></p>
      </div>
      <details class="exercise-guide">
        <summary>Техника упражнения</summary>
        ${start ? `<div class="exercise-illustration">
          <div class="phases" aria-hidden="true">
            <div class="phase">${start}<div class="phase-label">Старт</div></div>
            <span class="phase-arrow">→</span>
            <div class="phase">${finish}<div class="phase-label">Финиш</div></div>
          </div>
        </div>` : ''}
        <div class="exercise-details">
          <p class="technique-text">${exercise.tech}</p>
          <p class="technique-text">${exercise.target}</p>
        </div>
      </details>
    </div>
  </article>`;
}

function renderDays() {
  const days = plans[plan];
  const earlier = populatedWeeks(true).filter(number => number < week).reverse();
  $('cycleGuide').hidden = plan !== 'mass8';
  $('dayTabs').innerHTML = days.map((day, index) => `<button type="button" class="day-tab" data-day="${day.id}">
    <span class="tab-label">${plan === 'legacy' ? legacyDayLabels[index] : day.optional ? 'Доп.' : 'Основной'}</span>
    ${day.tab ?? day.name}</button>`).join('');
  $('daysContainer').innerHTML = days.map(day => {
    const target = day.exercises.reduce((total, exercise, index) => total + plannedSets(day, exercise, index), 0);
    const upcoming = target === 0;
    const countLabel = plan === 'mass8' ? `${target} ${plural(target, 'рабочий подход', 'рабочих подхода', 'рабочих подходов')}`
      : day.optional ? 'На выбор' : `${day.exercises.length} упражнений`;
    return `
    <section class="day-content" data-day="${day.id}" aria-labelledby="day-heading-${day.id}">
      <div class="day-header">
        <h2 id="day-heading-${day.id}">${day.name}${day.subtitle ? ` <span>${day.subtitle}</span>` : ''}</h2>
        <p class="plan-stage">${stageDescription(day)}</p>
        <div class="progress-bar" aria-hidden="true"${upcoming ? ' hidden' : ''}><div class="progress-fill"></div></div>
        <div class="progress-text"${upcoming ? ' hidden' : ''}><span class="done-count"></span><span>${countLabel}</span></div>
      </div>
      ${upcoming ? '' : day.exercises.map((exercise, index) => renderExercise(day, exercise, index, earlier)).join('')}
      <div class="notes-section"${upcoming ? ' hidden' : ''}>
        <h3><label for="notes-${day.id}">Заметки за тренировку</label></h3>
        <textarea id="notes-${day.id}" maxlength="20000" placeholder="Самочувствие, техника, что изменить в следующий раз"></textarea>
      </div>
      <button type="button" class="complete-day-btn" aria-pressed="false"${upcoming ? ' hidden' : ''}>Завершить тренировку</button>
    </section>`;
  }).join('');
  showDay(dayId);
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
  section.querySelector('.progress-fill').style.width = `${day.optional && completed ? 100 : 100 * count / day.exercises.length}%`;
  const button = section.querySelector('.complete-day-btn');
  button.classList.toggle('done', completed);
  button.setAttribute('aria-pressed', String(completed));
  button.textContent = completed ? '✓ Тренировка завершена' : 'Завершить тренировку';
  document.querySelector(`.day-tab[data-day="${day.id}"]`).classList.toggle('completed', completed);
}

function readSet(day, exercise, slot, atWeek) {
  const weight = numeric(journal[exerciseKey(day, exercise.id, 's' + slot, atWeek)]);
  const reps = exercise.isTime ? null : numeric(journal[exerciseKey(day, exercise.id, 'r' + slot, atWeek)]);
  const reserve = exercise.isTime ? null : numeric(journal[exerciseKey(day, exercise.id, 'i' + slot, atWeek)]);
  return { weight, reps, reserve, needsReview: plan !== 'legacy' && reps >= 100 };
}

function readSets(day, exercise, atWeek) {
  return Array.from({ length: maximumSets(exercise) }, (_, index) => readSet(day, exercise, index + 1, atWeek));
}

function bestSet(day, exercise, atWeek) {
  const logged = readSets(day, exercise, atWeek).filter(set => !set.needsReview && (set.weight > 0 || set.reps > 0));
  return logged.sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0) || (b.reps ?? 0) - (a.reps ?? 0))[0] ?? null;
}

function formatSet(set, exercise) {
  if (!set) return '—';
  if (exercise.isTime) return `${formatter.format(set.weight)} с`;
  const weight = set.weight !== null && set.weight > 0 ? `${formatter.format(set.weight)} кг` : '';
  const reps = set.reps > 0 ? `${set.reps} повт.${exercise.perSide ? ` на ${exercise.sideUnit ?? 'руку'}` : ''}` : '';
  const result = [weight, reps].filter(Boolean).join(' × ') || '—';
  return set.reserve === null ? result : `${result} · запас ${set.reserve}`;
}

function populatedWeeks(includeVariants = false) {
  return [...new Set(Object.entries(journal).flatMap(([key, value]) => {
    const entry = inspectKey(key);
    if (!entry || entry.plan !== plan || entry.slot === 'slots' ||
      (entry.slot === 'variant' && !includeVariants) || value === '' || value === '0') return [];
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
    const exercise = exercisesFor(daysByPlan[plan].get(day)).find(item => item.id === card.dataset.ex);
    card.querySelectorAll('[data-slot]').forEach(input => {
      input.value = journal[exerciseKey(day, exercise.id, input.dataset.slot)] ?? '';
      input.removeAttribute('aria-invalid');
    });
    updateSetWarning(card);
    const earlier = priorSet(day, exercise, earlierWeeks);
    card.querySelector('.last-week').textContent = earlier
      ? `Нед. ${earlier.week} · ${formatSet(earlier.set, exercise)}` : '';
  });
  plans[plan].forEach(day => {
    $(`notes-${day.id}`).value = journal[noteKey(day.id)] ?? '';
    updateDay(day);
  });
  $('currentWeekLabel').textContent = `Неделя ${week}`;
  $('weekNumDisplay').textContent = `${week}`;
  $('weekPrev').disabled = week === 1;
  $('weekNext').disabled = week === maximumWeek;
  loadMetrics();
  if (document.querySelector('.main-tab.active').dataset.section === 'progress') renderProgress();
}

function trackedSetsFor(atWeek) {
  return plans[plan].flatMap(day => exercisesFor(day).flatMap(exercise => readSets(day.id, exercise, atWeek)
    .filter(set => (set.weight ?? 0) > 0 || (set.reps ?? 0) > 0)
    .map(set => ({ ...set, exercise }))));
}

function updateSetWarning(card) {
  const warning = card.querySelector('.set-warning');
  const unusual = plan !== 'legacy' ? [...card.querySelectorAll('[data-slot^="r"]')]
    .filter(input => numeric(input.value) >= 100)
    .map(input => `${input.dataset.slot[1]}-й подход · ${numeric(input.value)} повторений`) : [];
  warning.hidden = unusual.length === 0;
  warning.textContent = unusual.length ? `Проверь ${unusual.join(', ')}. Запись сохранена и пропущена при расчёте динамики и объёма.` : '';
}

function completedCount(atWeek, onlyMain = false) {
  return plans[plan].filter(day => (!onlyMain || !day.optional) && journal[dayKey(day.id, 'complete', atWeek)] === '1').length;
}

function completionLabel(atWeek) {
  const main = completedCount(atWeek, true);
  if (plan === 'legacy') return `${main} / 4 тренировок`;
  const extra = completedCount(atWeek) - main;
  return `${main} / 3 основных${extra ? ' + 1 доп.' : ''}`;
}

function loadMetrics() {
  $('bodyMetrics').hidden = plan === 'legacy';
  $('armMetric').hidden = plan !== 'mass8';
  if (plan === 'legacy') return;
  $('bodyMetrics').querySelectorAll('[data-metric]').forEach(input => {
    input.value = journal[metricKey(input.dataset.metric)] ?? '';
    input.removeAttribute('aria-invalid');
  });
  renderMetricTrend();
}

function renderMetricTrend() {
  const earlier = populatedWeeks().filter(number => number < week).reverse();
  const changes = Object.entries(metrics).flatMap(([metric, [label, unit]]) => {
    const current = numeric(journal[metricKey(metric)]);
    const previous = earlier.find(number => journal[metricKey(metric, number)] !== undefined);
    if (current === null || previous === undefined) return [];
    const difference = current - numeric(journal[metricKey(metric, previous)]);
    const formatted = formatter.format(difference);
    return [`${label} ${difference > 0 ? '+' : ''}${formatted} ${unit} к неделе ${previous}`];
  });
  $('metricTrend').textContent = changes.join(' · ') || 'Для сравнения добавь замер ещё на одной неделе.';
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
  const measured = weekSets.filter(set => !set.needsReview && !set.exercise.isTime && set.weight > 0 && set.reps > 0);
  const volume = measured.reduce((total, set) => total + set.weight * set.reps * (set.exercise.perSide ? 2 : 1), 0);
  const goal = plan === 'mass8' ? plans.mass8.filter(day => !day.optional)
    .reduce((total, day) => total + day.exercises.reduce((sum, exercise, index) => sum + plannedSets(day, exercise, index), 0), 0) : 0;
  $('weekSummary').innerHTML = `
    <p class="week-totals"><strong>${completionLabel(week)}</strong> · <strong>${weekSets.length}</strong> ${plural(weekSets.length, 'подход', 'подхода', 'подходов')}</p>
    ${goal ? `<p class="card-context">Цель на три основных дня — ${goal} ${plural(goal, 'рабочий подход', 'рабочих подхода', 'рабочих подходов')}.</p>` : ''}
    <p class="card-context">${measured.length
      ? `Объём ${formatter.format(volume)} кг × повт. по ${measured.length} подходам с весом и повторами.`
      : 'Объём появится после записи веса и повторов в одном подходе.'}</p>
    ${weekSets.some(set => set.needsReview) ? '<p class="set-warning">Есть записи со 100 или более повторами. Проверь подходы в разделе «Тренировки».</p>' : ''}`;

  const moves = plans[plan].flatMap(day => exercisesFor(day).flatMap(exercise => {
    const current = bestSet(day.id, exercise, week);
    const previous = priorSet(day.id, exercise, earlier);
    if (!current && !previous) return [];
    return [`<div class="exercise-progress-item">
      <div class="epi-name">${exercise.name}${plan !== 'legacy' ? ` · ${day.tab}` : ''}</div>
      <div class="epi-row"><span>${previous ? `Нед. ${previous.week} · ${formatSet(previous.set, exercise)} → ` : ''}<span class="val">${formatSet(current, exercise)}</span></span>
      ${movement(current, previous?.set, exercise)}</div>
    </div>`];
  }));
  $('exerciseProgressList').innerHTML = moves.length ? moves.join('') : '<p class="empty-state">Здесь появятся твои подходы. Запиши вес, повторы или время на вкладке «Тренировки».</p>';

  $('weekHistory').innerHTML = weeks.length ? [...weeks].reverse().map(number => {
    const loggedSets = trackedSetsFor(number).length;
    return `<button type="button" class="history-week${number === week ? ' selected' : ''}" data-week="${number}" aria-pressed="${number === week}">
      <span>Неделя ${number}</span><span>${completionLabel(number)} · ${loggedSets} ${plural(loggedSets, 'подход', 'подхода', 'подходов')}</span>
    </button>`;
  }).join('') : '<p class="empty-state">В этом браузере пока нет записей. Если журнал на другом устройстве, открой «Журнал» → «Загрузить журнал».</p>';
}

function setWeek(next) {
  if (next < 1 || next > maximumWeek) return;
  week = next;
  storePreference(planPrefix() + 'currentWeek', week);
  renderDays();
  loadWeek();
}

function selectPlan(name) {
  if (!Object.hasOwn(plans, name)) return;
  plan = name;
  $('activePlan').value = plan;
  let view = { week: 1, day: 1 };
  try {
    view = readView(plan);
    localStorage.setItem(planPreferenceKey, plan);
  } catch {
    showStatus('Браузер не смог запомнить выбранный план.');
  }
  week = view.week;
  dayId = view.day;
  renderDays();
  loadWeek();
}

function exportJournal() {
  let views;
  try {
    views = Object.fromEntries(Object.keys(plans).map(name => [name, readView(name)]));
    journal = readJournal();
  } catch {
    $('journalStatus').textContent = 'Хранилище браузера недоступно для выгрузки.';
    return;
  }
  const backup = { app: 'zubavw-trenya', version: 3, activePlan: plan, views, records: journal };
  const file = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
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
    if (data?.app !== 'zubavw-trenya' || ![1, 2, 3].includes(data.version) || !data.records || typeof data.records !== 'object' || Array.isArray(data.records)) {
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
    if (wasEmpty) {
      const views = data.version === 1 ? { legacy: data } : data.views;
      for (const name of Object.keys(plans)) {
        const view = views?.[name];
        if (isWeek(view?.week)) storePreference(planPrefix(name) + 'currentWeek', view.week);
        if (previousDay.test(view?.day)) storePreference(planPrefix(name) + 'activeDay', view.day);
      }
    }
    selectPlan(wasEmpty && Object.hasOwn(plans, data.activePlan) ? data.activePlan : plan);
    const oldOnly = data.version === 1 && newRecords.length > 0;
    status.textContent = `Добавлено записей: ${newRecords.length}.${oldOnly ? ' Открой «Верх / Низ», чтобы увидеть старый журнал.' : ''}${conflicts.length ? ` Расхождений: ${conflicts.length}. Сохранены записи с этого устройства.` : ''}`;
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
  $('activePlan').addEventListener('change', event => selectPlan(event.target.value));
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
    storePreference(planPrefix() + 'activeDay', dayId);
  });
  $('daysContainer').addEventListener('click', event => {
    const trigger = event.target.closest('button');
    if (!trigger) return;
    const day = daysByPlan[plan].get(Number(trigger.closest('.day-content').dataset.day));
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
    if (trigger.matches('.add-set') && plan !== 'legacy') {
      const exercise = exercisesFor(day).find(item => item.id === card.dataset.ex);
      const grid = card.querySelector('.weight-inputs');
      const count = grid.childElementCount + 1;
      const limit = maximumSets(exercise);
      if (count > limit) return;
      if (!storeValue(exerciseKey(day.id, exercise.id, 'slots'), String(count))) return;
      grid.insertAdjacentHTML('beforeend', renderSetInputs(exercise, 1, count - 1));
      grid.style.setProperty('--set-count', String(Math.min(count, 4)));
      trigger.hidden = count === limit;
      grid.lastElementChild.querySelector('input').focus();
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
    if (input.matches('textarea')) storeValue(noteKey(input.closest('.day-content').dataset.day), input.value);
    if (!input.matches('[data-slot]')) return;
    const card = input.closest('.exercise');
    const key = exerciseKey(card.dataset.day, card.dataset.ex, input.dataset.slot);
    const value = input.value.trim();
    const valid = value === '' || validateEntry(key, value);
    input.setAttribute('aria-invalid', String(!valid));
    if (valid) storeValue(key, value);
    updateSetWarning(card);
  });
  $('daysContainer').addEventListener('change', event => {
    const select = event.target;
    if (!select.matches('.exercise-variant')) return;
    const card = select.closest('.exercise');
    const day = daysByPlan[plan].get(Number(card.dataset.day));
    const index = day.exercises.findIndex(exercise => exercise.id === select.dataset.base);
    if (index < 0) return;
    const key = exerciseKey(day.id, select.dataset.base, 'variant');
    if (!validateEntry(key, select.value) || !storeValue(key, select.value)) {
      select.value = card.dataset.ex;
      return;
    }
    const earlier = populatedWeeks(true).filter(number => number < week).reverse();
    card.outerHTML = renderExercise(day, day.exercises[index], index, earlier);
    loadWeek();
    const replacement = document.querySelector(`.exercise[data-day="${day.id}"][data-base="${select.dataset.base}"]`);
    replacement.querySelector('.exercise-open').click();
    replacement.querySelector('.exercise-variant').focus();
  });
  $('daysContainer').addEventListener('focusout', event => {
    const input = event.target;
    if (input.getAttribute('aria-invalid') !== 'true') return;
    const card = input.closest('.exercise');
    const key = exerciseKey(card.dataset.day, card.dataset.ex, input.dataset.slot);
    input.value = journal[key] ?? '';
    input.removeAttribute('aria-invalid');
    updateSetWarning(card);
    showStatus('Значение не записано. Проверь число в подходе.');
  });
  $('bodyMetrics').addEventListener('input', event => {
    const input = event.target;
    if (!input.matches('[data-metric]') || plan === 'legacy') return;
    const key = metricKey(input.dataset.metric);
    const value = input.value.trim();
    const valid = value === '' || validateEntry(key, value);
    input.setAttribute('aria-invalid', String(!valid));
    if (valid && storeValue(key, value)) {
      renderMetricTrend();
      renderProgress();
    }
  });
  $('bodyMetrics').addEventListener('focusout', event => {
    const input = event.target;
    if (input.getAttribute('aria-invalid') !== 'true') return;
    input.value = journal[metricKey(input.dataset.metric)] ?? '';
    input.removeAttribute('aria-invalid');
    showStatus('Проверь значение замера.');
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
    const entry = inspectKey(event.key);
    if (event.key !== null && !entry) return;
    journal = readJournal();
    if (event.key === null || (entry.plan === plan && ['variant', 'slots'].includes(entry.slot))) renderDays();
    loadWeek();
  });
}

function init() {
  try {
    journal = readJournal();
    const savedPlan = localStorage.getItem(planPreferenceKey);
    if (Object.hasOwn(plans, savedPlan)) plan = savedPlan;
    const view = readView(plan);
    week = view.week;
    dayId = view.day;
  } catch {
    showStatus('Хранилище браузера недоступно.');
  }
  $('activePlan').value = plan;
  renderDays();
  loadWeek();
  bindEvents();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      showStatus('Офлайн-режим пока недоступен. Обнови страницу при подключении к сети.');
    });
  }
}

init();

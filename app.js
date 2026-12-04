(() => {
  const YEAR = 2027;
  const CACHE_KEY = 'salarycalc_calendar_' + YEAR;
  const MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1000;
  const MONTHS = [
    'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
    'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
  ];

  const $salary = document.getElementById('salary');
  const $hint = document.getElementById('salaryHint');
  const $month = document.getElementById('month');
  const $status = document.getElementById('calStatus');
  const $refresh = document.getElementById('refresh');
  const $result = document.getElementById('result');

  let calendar = null; // { codes, source }

  MONTHS.forEach((name, i) => {
    const opt = document.createElement('option');
    opt.value = String(i + 1);
    opt.textContent = name;
    $month.appendChild(opt);
  });

  // ---------- форматирование ----------
  const nf2 = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const nf1 = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const money = (v) => nf2.format(v) + '\u00a0₽';
  const percent = (fraction, digits = 2) => (digits === 1 ? nf1 : nf2).format(fraction * 100) + '\u00a0%';
  const pad = (n) => String(n).padStart(2, '0');
  const dateText = (d) => pad(d.getUTCDate()) + '.' + pad(d.getUTCMonth() + 1) + '.' + d.getUTCFullYear();
  const timeText = (ms) => {
    const d = new Date(ms);
    return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  };

  // ---------- производственный календарь ----------
  function readCache() {
    try {
      const raw = JSON.parse(localStorage.getItem(CACHE_KEY));
      if (raw && typeof raw.codes === 'string' && typeof raw.time === 'number') {
        SalaryCalc.validateCalendar(YEAR, raw.codes);
        return raw;
      }
    } catch (e) { /* кэша нет или он повреждён */ }
    return null;
  }

  async function fetchCalendar() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const resp = await fetch('https://isdayoff.ru/api/getdata?year=' + YEAR + '&pre=1', {
        cache: 'no-store',
        signal: ctrl.signal,
      });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const codes = (await resp.text()).trim();
      SalaryCalc.validateCalendar(YEAR, codes);
      return codes;
    } finally {
      clearTimeout(timer);
    }
  }

  // Порядок: свежий кэш → сеть → старый кэш → встроенный календарь.
  async function loadCalendar(force) {
    const cached = readCache();
    if (!force && cached && Date.now() - cached.time < MAX_CACHE_AGE_MS) {
      return { codes: cached.codes, source: 'из кэша, обновлён ' + timeText(cached.time) };
    }
    try {
      const codes = await fetchCalendar();
      const now = Date.now();
      try { localStorage.setItem(CACHE_KEY, JSON.stringify({ codes, time: now })); } catch (e) { /* нет места */ }
      return { codes, source: 'обновлён из интернета ' + timeText(now) };
    } catch (e) {
      if (cached) return { codes: cached.codes, source: 'нет связи, данные от ' + timeText(cached.time) };
      return { codes: CALENDAR_2027_FALLBACK, source: 'нет связи, встроенный календарь' };
    }
  }

  async function refreshCalendar(force) {
    $refresh.disabled = true;
    $status.textContent = 'Календарь: загрузка…';
    calendar = null;
    render();
    calendar = await loadCalendar(force);
    $status.textContent = 'Календарь: ' + calendar.source;
    $refresh.disabled = false;
    render();
  }

  // ---------- вывод ----------
  function row(label, value, bold) {
    return '<div class="row' + (bold ? ' bold' : '') + '"><span>' + label + '</span><span>' + value + '</span></div>';
  }

  function halfCard(h) {
    return '<div class="card">' +
      '<h3>' + h.label + '</h3>' +
      row('Рабочих часов', h.hours) +
      row('Коэффициент (доля оклада)', percent(h.share), true) +
      row('Начислено ГРОСС', money(h.gross)) +
      row('НДФЛ', money(h.ndfl)) +
      h.taxParts.map((p) => row('&nbsp;&nbsp;в т.ч. ' + Math.round(p.rate * 100) + ' % с ' + money(p.income), money(p.tax))).join('') +
      '<hr>' +
      row('На руки', money(h.net), true) +
      row('Дата выплаты', dateText(h.payDate)) +
      '</div>';
  }

  function parseSalary() {
    const value = Number($salary.value.trim().replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  function render() {
    const raw = $salary.value.trim();
    const salary = parseSalary();
    const invalid = raw !== '' && salary === null;
    $salary.classList.toggle('error', invalid);
    $hint.classList.toggle('error', invalid);
    $hint.textContent = invalid ? 'Введите сумму больше нуля' : 'Оклад до вычета НДФЛ за полный месяц';

    if (!calendar) {
      $result.innerHTML = '<p class="muted">Загружаю производственный календарь…</p>';
      return;
    }
    if (salary === null) {
      $result.innerHTML = '<p class="muted">Введите оклад, и появится расчёт.</p>';
      return;
    }
    const month = Number($month.value);
    const r = SalaryCalc.calculate(salary, month, YEAR, calendar.codes);
    $result.innerHTML =
      '<div class="result">' +
      '<h2>Результат: ' + MONTHS[month - 1].toLowerCase() + ' ' + YEAR + '</h2>' +
      '<p class="small">Норма рабочих часов в месяце: ' + r.normHours + '</p>' +
      halfCard(r.advance) +
      halfCard(r.salary) +
      '<div class="card">' +
      '<h3>Итого за месяц</h3>' +
      row('Начислено ГРОСС', money(r.grossTotal)) +
      row('НДФЛ', money(r.ndflTotal)) +
      row('На руки', money(r.netTotal), true) +
      '</div></div>';
  }

  $salary.addEventListener('input', render);
  $month.addEventListener('change', render);
  $refresh.addEventListener('click', () => refreshCalendar(true));

  render();
  refreshCalendar(false);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();

// Расчёт аванса и зарплаты за фактически отработанное время.
// Тот же алгоритм, что в Excel-файле и в Android-приложении: доли считаются в рабочих часах.
//
// Коды календаря (isdayoff.ru): 0 — рабочий, 1 — выходной/праздник,
// 2 — предпраздничный (сокращённый, рабочий), 4 — выходной (перенос).
const SalaryCalc = (() => {
  // Рабочий день 8 часов (40-часовая неделя), предпраздничный сокращённый — 7 часов.
  const HOURS_BY_CODE = { '0': 8, '2': 7 };

  // Рабочих часов в первой половине января 2027 (согласовано бухгалтерией:
  // 8 рабочих дней × 8 ч, каникулы до 10 января).
  const JANUARY_2027_FIRST_HALF_HOURS = 64;

  // Даты перечисления за 2027 год по 24 половинам месяца (как в исходной таблице).
  const PAY_DATES = [
    '2027-01-25', '2027-02-10', '2027-02-25', '2027-03-10', '2027-03-25', '2027-04-09',
    '2027-04-23', '2027-05-07', '2027-05-25', '2027-06-10', '2027-06-25', '2027-07-09',
    '2027-07-23', '2027-08-10', '2027-08-25', '2027-09-10', '2027-09-24', '2027-10-08',
    '2027-10-25', '2027-11-10', '2027-11-25', '2027-12-10', '2027-12-24', '2027-12-30',
  ];

  // Прогрессивная шкала НДФЛ с 2025 года.
  const BRACKETS = [
    [2400000, 0.13],
    [5000000, 0.15],
    [20000000, 0.18],
    [50000000, 0.20],
  ];
  const TOP_RATE = 0.22;

  function taxOn(cumulativeIncome) {
    if (cumulativeIncome <= 0) return 0;
    let tax = 0;
    let prevLimit = 0;
    for (const [limit, rate] of BRACKETS) {
      if (cumulativeIncome <= limit) return tax + (cumulativeIncome - prevLimit) * rate;
      tax += (limit - prevLimit) * rate;
      prevLimit = limit;
    }
    return tax + (cumulativeIncome - prevLimit) * TOP_RATE;
  }

  // Ступени шкалы: нижняя граница, верхняя граница, ставка.
  const SEGMENTS = [
    [0, 2400000, 0.13],
    [2400000, 5000000, 0.15],
    [5000000, 20000000, 0.18],
    [20000000, 50000000, 0.20],
    [50000000, Infinity, TOP_RATE],
  ];

  // Разбивка дохода между from и to (накопленный доход с начала года) по ставкам.
  function taxParts(from, to) {
    const parts = [];
    for (const [lo, hi, rate] of SEGMENTS) {
      const income = Math.max(0, Math.min(to, hi) - Math.max(from, lo));
      if (income > 0) parts.push({ rate, income, tax: income * rate });
    }
    return parts;
  }

  function daysInYear(year) {
    return (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000;
  }

  function daysInMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
  }

  function dayIndex(year, month, day) {
    return (Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / 86400000;
  }

  function validateCalendar(year, codes) {
    if (typeof codes !== 'string' || codes.length !== daysInYear(year) || !/^[0124]+$/.test(codes)) {
      throw new Error('Некорректный производственный календарь');
    }
  }

  // Рабочие часы в месяце с fromDay по toDay включительно.
  function workHoursIn(codes, year, month, fromDay, toDay) {
    let hours = 0;
    for (let d = fromDay; d <= toDay; d++) {
      hours += HOURS_BY_CODE[codes[dayIndex(year, month, d)]] || 0;
    }
    return hours;
  }

  // Если дата выплаты приходится на нерабочий день, выплата переносится
  // на предыдущий рабочий день (ст. 136 ТК РФ).
  function payDateFor(codes, year, h) {
    const date = new Date(PAY_DATES[h] + 'T00:00:00Z');
    const isWorkday = (dt) => HOURS_BY_CODE[codes[(dt.getTime() - Date.UTC(year, 0, 1)) / 86400000]] > 0;
    while (!isWorkday(date)) date.setUTCDate(date.getUTCDate() - 1);
    return date;
  }

  /**
   * Расчёт за один месяц. Оклад одинаковый весь год.
   * Месяц делится на две половины (1–15 и 16–конец) по рабочим часам.
   * Аванс = оклад × часы 1-й половины / норма часов месяца; зарплата = оклад − аванс.
   * НДФЛ считается нарастающим итогом по 24 половинам года.
   */
  function calculate(salary, month, year, codes) {
    if (!(salary > 0)) throw new Error('Оклад должен быть больше нуля');
    if (!(month >= 1 && month <= 12)) throw new Error('Месяц должен быть от 1 до 12');
    validateCalendar(year, codes);

    const hours = new Array(24);
    for (let m = 1; m <= 12; m++) {
      hours[2 * (m - 1)] = workHoursIn(codes, year, m, 1, 15);
      hours[2 * (m - 1) + 1] = workHoursIn(codes, year, m, 16, daysInMonth(year, m));
    }
    // Январь 2027: согласованная разбивка, норма месяца не меняется.
    if (year === 2027) {
      const januaryNorm = hours[0] + hours[1];
      hours[0] = JANUARY_2027_FIRST_HALF_HOURS;
      hours[1] = januaryNorm - JANUARY_2027_FIRST_HALF_HOURS;
    }

    const gross = new Array(24);
    for (let m = 0; m < 12; m++) {
      const norm = hours[2 * m] + hours[2 * m + 1];
      if (norm === 0) throw new Error('В месяце ' + (m + 1) + ' нет рабочих часов по календарю');
      const advance = (salary * hours[2 * m]) / norm;
      gross[2 * m] = advance;
      gross[2 * m + 1] = salary - advance;
    }

    const ndfl = new Array(24);
    const cumAfter = new Array(24);
    let cumulative = 0;
    let taxBefore = 0;
    for (let h = 0; h < 24; h++) {
      cumulative += gross[h];
      cumAfter[h] = cumulative;
      const taxAfter = taxOn(cumulative);
      ndfl[h] = taxAfter - taxBefore;
      taxBefore = taxAfter;
    }

    const idx = 2 * (month - 1);
    const normHours = hours[idx] + hours[idx + 1];
    const half = (h, label) => ({
      label,
      hours: hours[h],
      share: hours[h] / normHours,
      gross: gross[h],
      ndfl: ndfl[h],
      net: gross[h] - ndfl[h],
      rate: gross[h] === 0 ? 0 : ndfl[h] / gross[h],
      payDate: payDateFor(codes, year, h),
      taxParts: taxParts(cumAfter[h] - gross[h], cumAfter[h]),
    });

    const advance = half(idx, 'Аванс (1–15 число)');
    const pay = half(idx + 1, 'Зарплата (16 – конец месяца)');
    return {
      month,
      normHours,
      advance,
      salary: pay,
      grossTotal: advance.gross + pay.gross,
      ndflTotal: advance.ndfl + pay.ndfl,
      netTotal: advance.net + pay.net,
    };
  }

  return { calculate, taxOn, taxParts, workHoursIn, validateCalendar, daysInMonth, PAY_DATES };
})();

if (typeof module !== 'undefined') module.exports = SalaryCalc;

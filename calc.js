// Расчёт аванса и зарплаты за фактически отработанное время.
// Тот же алгоритм, что в Excel-файле и в Android-приложении.
//
// Коды календаря (isdayoff.ru): 0 — рабочий, 1 — выходной/праздник,
// 2 — предпраздничный (сокращённый, рабочий), 4 — выходной (перенос).
const SalaryCalc = (() => {
  const WORKDAY_CODES = new Set(['0', '2']);

  // Рабочих дней в первой половине января 2027 (согласовано: 8, во второй — 7).
  const JANUARY_2027_FIRST_HALF = 8;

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

  function workdaysIn(codes, year, month, fromDay, toDay) {
    let n = 0;
    for (let d = fromDay; d <= toDay; d++) {
      if (WORKDAY_CODES.has(codes[dayIndex(year, month, d)])) n++;
    }
    return n;
  }

  // Если дата выплаты приходится на нерабочий день, выплата переносится
  // на предыдущий рабочий день (ст. 136 ТК РФ).
  function payDateFor(codes, year, h) {
    const date = new Date(PAY_DATES[h] + 'T00:00:00Z');
    const isWorkday = (dt) => WORKDAY_CODES.has(codes[(dt.getTime() - Date.UTC(year, 0, 1)) / 86400000]);
    while (!isWorkday(date)) date.setUTCDate(date.getUTCDate() - 1);
    return date;
  }

  /**
   * Расчёт за один месяц. Оклад одинаковый весь год.
   * Аванс = оклад × рабочие дни 1–15 / норма месяца; зарплата = оклад − аванс.
   * НДФЛ считается нарастающим итогом по 24 половинам года.
   */
  function calculate(salary, month, year, codes) {
    if (!(salary > 0)) throw new Error('Оклад должен быть больше нуля');
    if (!(month >= 1 && month <= 12)) throw new Error('Месяц должен быть от 1 до 12');
    validateCalendar(year, codes);

    const workdays = new Array(24);
    for (let m = 1; m <= 12; m++) {
      workdays[2 * (m - 1)] = workdaysIn(codes, year, m, 1, 15);
      workdays[2 * (m - 1) + 1] = workdaysIn(codes, year, m, 16, daysInMonth(year, m));
    }
    // Январь 2027: согласованная бухгалтерией разбивка из-за каникул до 10 января.
    // Норма месяца (15 дней) не меняется, сдвигается только граница половин.
    if (year === 2027) {
      const januaryNorm = workdays[0] + workdays[1];
      workdays[0] = JANUARY_2027_FIRST_HALF;
      workdays[1] = januaryNorm - JANUARY_2027_FIRST_HALF;
    }

    const gross = new Array(24);
    for (let m = 0; m < 12; m++) {
      const norm = workdays[2 * m] + workdays[2 * m + 1];
      if (norm === 0) throw new Error('В месяце ' + (m + 1) + ' нет рабочих дней по календарю');
      const advance = (salary * workdays[2 * m]) / norm;
      gross[2 * m] = advance;
      gross[2 * m + 1] = salary - advance;
    }

    const ndfl = new Array(24);
    let cumulative = 0;
    let taxBefore = 0;
    for (let h = 0; h < 24; h++) {
      cumulative += gross[h];
      const taxAfter = taxOn(cumulative);
      ndfl[h] = taxAfter - taxBefore;
      taxBefore = taxAfter;
    }

    const idx = 2 * (month - 1);
    const norm = workdays[idx] + workdays[idx + 1];
    const half = (h, label) => ({
      label,
      workdays: workdays[h],
      share: workdays[h] / norm,
      gross: gross[h],
      ndfl: ndfl[h],
      net: gross[h] - ndfl[h],
      rate: gross[h] === 0 ? 0 : ndfl[h] / gross[h],
      payDate: payDateFor(codes, year, h),
    });

    const advance = half(idx, 'Аванс (1–15 число)');
    const pay = half(idx + 1, 'Зарплата (16 – конец месяца)');
    return {
      month,
      norm,
      advance,
      salary: pay,
      grossTotal: advance.gross + pay.gross,
      ndflTotal: advance.ndfl + pay.ndfl,
      netTotal: advance.net + pay.net,
    };
  }

  return { calculate, taxOn, workdaysIn, validateCalendar, daysInMonth, PAY_DATES };
})();

if (typeof module !== 'undefined') module.exports = SalaryCalc;

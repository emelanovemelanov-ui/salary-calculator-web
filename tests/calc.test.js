// Запуск: node --test tests
// Контрольные значения получены из исходного Excel-файла (с исправлением нормы января: 5 рабочих дней).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SalaryCalc = require('../calc.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'calendar-data.js'), 'utf8');
const CODES = /'([0124]{365})'/.exec(source)[1];
const YEAR = 2027;
const near = (actual, expected, eps = 0.01) =>
  assert.ok(Math.abs(actual - expected) <= eps, `ожидалось ${expected}, получено ${actual}`);
const ymd = (d) => d.toISOString().slice(0, 10);

test('нормы времени по месяцам в часах', () => {
  const norms = [];
  for (let m = 1; m <= 12; m++) {
    const last = SalaryCalc.daysInMonth(YEAR, m);
    norms.push(SalaryCalc.workHoursIn(CODES, YEAR, m, 1, 15) + SalaryCalc.workHoursIn(CODES, YEAR, m, 16, last));
  }
  assert.deepEqual(norms, [120, 151, 176, 175, 152, 167, 176, 176, 176, 168, 159, 176]);
  assert.equal(norms.reduce((a, b) => a + b, 0), 1972);
});

test('январь: согласованные 64 ч (8 рабочих дней) в первой половине, 56 ч во второй', () => {
  const r = SalaryCalc.calculate(100000, 1, YEAR, CODES);
  assert.equal(r.advance.hours, 64);
  assert.equal(r.salary.hours, 56);
  assert.equal(r.normHours, 120);
});

test('февраль: предпраздничный день 20 февраля = 7 ч', () => {
  const r = SalaryCalc.calculate(100000, 2, YEAR, CODES);
  assert.equal(r.advance.hours, 88);
  assert.equal(r.salary.hours, 63);
  assert.equal(r.normHours, 151);
  near(r.advance.share, 0.5828, 0.0001);
});

test('ступени НДФЛ', () => {
  near(SalaryCalc.taxOn(2400000), 312000);
  near(SalaryCalc.taxOn(4000000), 552000);
  near(SalaryCalc.taxOn(6000000), 882000);
});

test('оклад 100 000, январь', () => {
  const r = SalaryCalc.calculate(100000, 1, YEAR, CODES);
  near(r.advance.share, 0.5333, 0.0001);
  near(r.advance.gross, 53333.33);
  near(r.advance.ndfl, 6933.33);
  near(r.advance.net, 46400);
  near(r.salary.net, 40600);
  assert.equal(ymd(r.advance.payDate), '2027-01-25');
  assert.equal(ymd(r.salary.payDate), '2027-02-10');
});

test('оклад 100 000, март', () => {
  const r = SalaryCalc.calculate(100000, 3, YEAR, CODES);
  near(r.advance.gross, 45454.55);
  near(r.advance.ndfl, 5909.09);
  near(r.advance.net, 39545.45);
  near(r.salary.net, 47454.55);
});

test('оклад 500 000, сентябрь: ставка 15%', () => {
  const r = SalaryCalc.calculate(500000, 9, YEAR, CODES);
  near(r.advance.gross, 250000);
  near(r.advance.ndfl, 37500);
  near(r.advance.net, 212500);
  near(r.salary.net, 212500);
});

test('сентябрь: переход через 2,4 млн делится по ставкам', () => {
  // 272 000 × 8 = 2 176 000 до сентября; аванс 136 000, зарплата 136 000
  const r = SalaryCalc.calculate(272000, 9, YEAR, CODES);
  near(r.salary.ndfl, 18640);
  assert.equal(r.salary.taxParts.length, 2);
  near(r.salary.taxParts[0].income, 88000);
  near(r.salary.taxParts[0].tax, 11440);
  near(r.salary.taxParts[1].income, 48000);
  near(r.salary.taxParts[1].tax, 7200);
  near(r.advance.ndfl, 17680);
});

test('оклад 500 000, декабрь: ставка 18%', () => {
  const r = SalaryCalc.calculate(500000, 12, YEAR, CODES);
  near(r.advance.ndfl, 45000);
  near(r.advance.net, 205000);
  near(r.salary.net, 205000);
  assert.equal(ymd(r.advance.payDate), '2027-12-24');
  assert.equal(ymd(r.salary.payDate), '2027-12-30');
});

test('аванс + зарплата = оклад', () => {
  const r = SalaryCalc.calculate(123456.78, 7, YEAR, CODES);
  near(r.grossTotal, 123456.78);
});

test('нулевой оклад — ошибка', () => {
  assert.throws(() => SalaryCalc.calculate(0, 1, YEAR, CODES));
});

test('перенос даты выплаты с выходного на предыдущий рабочий день', () => {
  // условный календарь: все дни рабочие, кроме 25 и 24 января (выходные)
  const codes = '0'.repeat(23) + '11' + '0'.repeat(365 - 25);
  const r = SalaryCalc.calculate(100000, 1, YEAR, codes);
  assert.equal(ymd(r.advance.payDate), '2027-01-23');
});

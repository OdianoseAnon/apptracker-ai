import test from 'node:test';
import assert from 'node:assert/strict';
import { annualSalaryOf, SALARY_RANGES, salaryRangeOf, salaryRangeIncludes } from '../src/domain/salary.js';

test('annualSalaryOf reads ranges, periods and suffixes into one annual amount', () => {
  const cases = [
    ['$130K–$145K', 130000],
    ['$45/hr', 93600],
    ['45', 93600],
    ['45000', 45000],
    ['$120,000 - $150,000', 120000],
    ['12k/mo', 144000],
    ['£90k', 90000],
    ['€90k', 90000],
    ['1.5M', 1500000],
    ['120000/yr', 120000],
    ['120000 per year', 120000],
    ['65000 annually', 65000],
    ['120000 annum', 120000],
    ['700/week', 36400],
    ['250/day', 65000],
    ['$45 hourly', 93600],
    ['120000', 120000],
  ];
  for (const [text, expected] of cases) {
    assert.equal(annualSalaryOf(text), expected, text);
  }
});

test('annualSalaryOf answers null for blank, unparseable and zero values and never throws', () => {
  for (const value of ['DOE', 'Negotiable', '', '   ', '—', '0', '$0', null, undefined, 42, {}, []]) {
    assert.equal(annualSalaryOf(value), null, JSON.stringify(value));
  }
  assert.equal(annualSalaryOf('15k'), 15000, 'a four-figure k value is already annual');
  assert.equal(annualSalaryOf('$130K – $145K / year'), 130000);
  assert.equal(annualSalaryOf('$45/hr.'), 93600);
});

test('SALARY_RANGES are ordered half-open brackets that stop at $200K and leave no amount in two of them', () => {
  assert.deepEqual(SALARY_RANGES.map((range) => range.id), [
    'under_60', '60_80', '80_100', '100_125', '125_150', '150_200',
  ]);
  assert.deepEqual(SALARY_RANGES.map((range) => range.label), [
    'Under $60K', '$60K–$80K', '$80K–$100K', '$100K–$125K', '$125K–$150K', '$150K–$200K',
  ]);
  for (let index = 1; index < SALARY_RANGES.length; index += 1) {
    assert.equal(SALARY_RANGES[index].min, SALARY_RANGES[index - 1].max, 'one bracket ends where the next starts');
  }
  assert.equal(SALARY_RANGES.at(-1).max, null, 'the top bracket is open-ended, so a $250K posting is still reachable');
  assert.equal(SALARY_RANGES.some((range) => range.id === 'over_200'), false, 'the dropdown is capped at $200K');
  assert.equal(SALARY_RANGES.some((range) => range.max > 200000 || range.min >= 200000), false, 'no bracket starts above $200K');

  assert.equal(salaryRangeOf('60_80').label, '$60K–$80K');
  assert.equal(salaryRangeOf(' 150_200 ').id, '150_200');
  for (const value of ['', '   ', 'lots', 'over_200', null, undefined, 42, {}]) {
    assert.equal(salaryRangeOf(value), null, JSON.stringify(value));
  }

  const bracket = salaryRangeOf('60_80');
  assert.equal(salaryRangeIncludes(bracket, 60000), true, 'the low end belongs to the bracket');
  assert.equal(salaryRangeIncludes(bracket, 79999), true);
  assert.equal(salaryRangeIncludes(bracket, 80000), false, 'the high end belongs to the next bracket');
  assert.equal(salaryRangeIncludes(bracket, 59999), false);
  assert.equal(salaryRangeIncludes(salaryRangeOf('150_200'), 999999), true, 'the top bracket keeps the highest payers');
  assert.equal(salaryRangeIncludes(bracket, null), false, 'a job with no amount is in no bracket');
  assert.equal(salaryRangeIncludes(null, 70000), true, 'no bracket chosen means no filtering');
});

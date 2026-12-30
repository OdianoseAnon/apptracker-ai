import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SALARY_FILTER_OPTIONS,
  SALARY_RANGES,
  annualSalaryOf,
  salaryBucketOf,
  salaryBucketOfText,
  salaryRangeIncludes,
  salaryRangeOf,
} from '../src/domain/salary.js';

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

test('SALARY_RANGES are the $10,000 buckets from $10k-$20k to $190k-$200k, half-open and capped at $200K', () => {
  const labels = [
    '$10k–$20k', '$20k–$30k', '$30k–$40k', '$40k–$50k', '$50k–$60k', '$60k–$70k', '$70k–$80k',
    '$80k–$90k', '$90k–$100k', '$100k–$110k', '$110k–$120k', '$120k–$130k', '$130k–$140k', '$140k–$150k',
    '$150k–$160k', '$160k–$170k', '$170k–$180k', '$180k–$190k', '$190k–$200k',
  ];
  assert.deepEqual(SALARY_RANGES.map((range) => range.label), labels);
  assert.deepEqual(SALARY_RANGES.map((range) => range.id), [
    '10_20', '20_30', '30_40', '40_50', '50_60', '60_70', '70_80', '80_90', '90_100',
    '100_110', '110_120', '120_130', '130_140', '140_150', '150_160', '160_170', '170_180',
    '180_190', '190_200',
  ]);
  for (let index = 1; index < SALARY_RANGES.length; index += 1) {
    assert.equal(SALARY_RANGES[index].min, SALARY_RANGES[index - 1].max, 'one bucket ends where the next starts');
    assert.equal(SALARY_RANGES[index].min - SALARY_RANGES[index - 1].min, 10000, 'every bucket is $10,000 wide');
  }
  assert.equal(SALARY_RANGES[0].min, 10000);
  assert.equal(SALARY_RANGES.at(-1).max, 200000, 'the dropdown stops at $200K');
  assert.equal(SALARY_RANGES.some((range) => range.id === 'over_200'), false, 'there is no $200K+ choice');

  assert.deepEqual(
    SALARY_FILTER_OPTIONS.map((option) => option.label),
    ['Any', 'Unknown', ...labels],
    'the filter offers Any, Unknown and every bucket in order',
  );
  assert.deepEqual(SALARY_FILTER_OPTIONS.map((option) => option.id), ['', 'unknown', ...SALARY_RANGES.map((range) => range.id)]);
});

test('salaryBucketOf maps a parsed amount into exactly one $10,000 bucket and clamps the two ends', () => {
  assert.equal(salaryBucketOf(60000).id, '60_70');
  assert.equal(salaryBucketOf(69999).id, '60_70');
  assert.equal(salaryBucketOf(70000).id, '70_80', 'the high edge belongs to the next bucket');
  assert.equal(salaryBucketOf(15000).id, '10_20');
  assert.equal(salaryBucketOf(5000).id, '10_20', 'an amount under $10k lands in the first bucket');
  assert.equal(salaryBucketOf(190000).id, '190_200');
  assert.equal(salaryBucketOf(200000).id, '190_200');
  assert.equal(salaryBucketOf(250000).id, '190_200', 'a posting above the cap stays reachable through the top bucket');
  for (const value of [null, undefined, 0, -5, Number.NaN, 'x']) {
    assert.equal(salaryBucketOf(value), null, JSON.stringify(value));
  }
  assert.equal(salaryBucketOfText('$130K–$145K').label, '$130k–$140k');
  assert.equal(salaryBucketOfText('$45/hr').label, '$90k–$100k');
  assert.equal(salaryBucketOfText('$120k–$130k').label, '$120k–$130k', 'a bucket label reads back as itself');
  assert.equal(salaryBucketOfText('DOE'), null);
  assert.equal(salaryBucketOfText(''), null);
});

test('salaryRangeOf and salaryRangeIncludes filter strictly on the parsed amount, Unknown on the blank ones', () => {
  assert.equal(salaryRangeOf('60_70').label, '$60k–$70k');
  assert.equal(salaryRangeOf(' 190_200 ').id, '190_200');
  assert.equal(salaryRangeOf('unknown').label, 'Unknown');
  for (const value of ['', '   ', 'lots', 'over_200', 'under_60', null, undefined, 42, {}]) {
    assert.equal(salaryRangeOf(value), null, JSON.stringify(value));
  }

  const bucket = salaryRangeOf('60_70');
  assert.equal(salaryRangeIncludes(bucket, 60000), true, 'the low end belongs to the bucket');
  assert.equal(salaryRangeIncludes(bucket, 69999), true);
  assert.equal(salaryRangeIncludes(bucket, 70000), false, 'the high end belongs to the next bucket');
  assert.equal(salaryRangeIncludes(bucket, 59999), false);
  assert.equal(salaryRangeIncludes(salaryRangeOf('190_200'), 999999), true, 'the top bucket keeps the highest payers');
  assert.equal(salaryRangeIncludes(bucket, null), false, 'a job with no amount is in no bucket');
  assert.equal(salaryRangeIncludes(salaryRangeOf('unknown'), null), true, 'Unknown is where the unparsed salaries are');
  assert.equal(salaryRangeIncludes(salaryRangeOf('unknown'), 70000), false);
  assert.equal(salaryRangeIncludes(null, 70000), true, 'no bracket chosen means no filtering');
});

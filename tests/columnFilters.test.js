/**
 * The rules behind the condition menu on the table headers: which column holds
 * which kind of value, what each rule compares, and what listJobs accepts.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { TABLE_COLUMNS } from '../public/storage.js';
import {
  COLUMN_FILTER_COLUMNS,
  COLUMN_FILTER_OPERATORS,
  COLUMN_FILTER_OPERATOR_LABELS,
  ColumnFilterError,
  columnFilterKindOf,
  columnFilterNeedsValue,
  columnFilterOperatorsFor,
  columnFilterValueHint,
  columnFilterValueOf,
  contractText,
  matchesColumnFilter,
  matchesColumnFilters,
  normalizeColumnFilters,
} from '../src/domain/columnFilters.js';

/** Three rows that between them leave every kind of cell blank at least once. */
const JOBS = [
  {
    title: 'Data Analyst', sourceBoard: 'LinkedIn', salary: '$130K–$145K', location: 'Austin, TX',
    stage: 'saved', optCptStatus: 'unknown', sponsorshipStatus: 'unknown', minYearsExp: null,
  },
  {
    title: 'BI Developer', sourceBoard: '', salary: 'DOE', location: '', stage: 'applied',
    postedOn: '2026-01-10', applicationDeadline: '2026-02-01', isContract: true, contractDurationMonths: 12,
    minYearsExp: 3, optCptStatus: 'yes', sponsorshipStatus: 'unlikely',
    responsibilities: 'Build reports',
  },
  {
    title: 'Data Engineer', sourceBoard: 'ziprecruiter', salary: '', location: '', stage: 'interviewing',
    isContract: true, contractDurationMonths: null, minYearsExp: 1, optCptStatus: 'no',
    sponsorshipStatus: 'confirmed',
  },
  {
    title: 'Hourly help', sourceBoard: 'jobright.ai', salary: '$45/hr', location: 'Remote',
    stage: 'saved', isContract: false, optCptStatus: 'no', sponsorshipStatus: 'unlikely',
  },
];

/**
 * @param {Record<string, { op: string, value?: string | number }>} raw conditions
 * @returns {string[]} the titles of the rows that satisfy them, sorted
 */
function matching(raw) {
  const conditions = normalizeColumnFilters(raw);
  return JOBS.filter((job) => matchesColumnFilters(job, conditions)).map((job) => job.title).sort();
}

test('every table column names one kind of value and each kind offers its own rules', () => {
  assert.deepEqual(Object.keys(COLUMN_FILTER_COLUMNS), TABLE_COLUMNS.map((column) => column.id));
  assert.deepEqual(COLUMN_FILTER_OPERATORS.text, ['contains', 'equals', 'startsWith', 'isEmpty', 'isNotEmpty']);
  assert.deepEqual(COLUMN_FILTER_OPERATORS.date, ['on', 'before', 'after', 'isEmpty', 'isNotEmpty']);
  assert.deepEqual(COLUMN_FILTER_OPERATORS.money, COLUMN_FILTER_OPERATORS.number);
  for (const id of ['equals', 'greaterThan', 'lessThan', 'atLeast', 'atMost', 'isEmpty', 'isNotEmpty']) {
    assert.ok(COLUMN_FILTER_OPERATORS.money.includes(id), `a money column offers ${id}`);
  }
  assert.equal(COLUMN_FILTER_OPERATORS.text.includes('atLeast'), false, 'a text column never offers a number rule');
  assert.equal(COLUMN_FILTER_OPERATORS.date.includes('contains'), false, 'a date column never offers a text rule');

  for (const [columnId, kind] of Object.entries(COLUMN_FILTER_COLUMNS)) {
    assert.equal(columnFilterKindOf(columnId), kind);
    assert.deepEqual(
      columnFilterOperatorsFor(columnId).map((operator) => operator.id),
      COLUMN_FILTER_OPERATORS[kind],
      `${columnId} offers exactly the rules of its kind`,
    );
  }
  for (const ids of Object.values(COLUMN_FILTER_OPERATORS)) {
    for (const id of ids) {
      assert.equal(typeof COLUMN_FILTER_OPERATOR_LABELS[id], 'string', `${id} has a label for the menu`);
    }
  }
  assert.equal(columnFilterKindOf('salary'), 'money');
  assert.equal(columnFilterKindOf('posted'), 'date');
  assert.equal(columnFilterKindOf('minYearsExp'), 'number');
  assert.equal(columnFilterKindOf('nope'), null);
  assert.equal(columnFilterKindOf(7), null);
  assert.deepEqual(columnFilterOperatorsFor('nope'), []);

  assert.equal(columnFilterNeedsValue('contains'), true);
  assert.equal(columnFilterNeedsValue('atLeast'), true);
  assert.equal(columnFilterNeedsValue('isEmpty'), false);
  assert.equal(columnFilterNeedsValue('isNotEmpty'), false);
  assert.equal(columnFilterNeedsValue(''), false);
  assert.equal(columnFilterValueHint('money'), 'an amount such as 120000');
  assert.equal(columnFilterValueHint('nope'), 'text');
});

test('a text column compares the wording its cell shows, without regard to case', () => {
  assert.deepEqual(matching({ title: { op: 'contains', value: 'analyst' } }), ['Data Analyst']);
  assert.deepEqual(matching({ title: { op: 'equals', value: 'bi developer' } }), ['BI Developer']);
  assert.deepEqual(matching({ title: { op: 'startsWith', value: 'data' } }), ['Data Analyst', 'Data Engineer']);
  assert.deepEqual(matching({ title: { op: 'isEmpty' } }), []);
  assert.deepEqual(matching({ location: { op: 'isEmpty' } }), ['BI Developer', 'Data Engineer']);
  assert.deepEqual(matching({ location: { op: 'isNotEmpty' } }), ['Data Analyst', 'Hourly help']);
  assert.deepEqual(matching({ responsibilities: { op: 'isNotEmpty' } }), ['BI Developer']);

  assert.deepEqual(matching({ board: { op: 'equals', value: 'linkedin' } }), ['Data Analyst']);
  assert.deepEqual(matching({ stage: { op: 'contains', value: 'view' } }), ['Data Engineer'],
    'the Stage column compares the stage label');
  assert.deepEqual(matching({ optCpt: { op: 'equals', value: 'yes' } }), ['BI Developer']);
  assert.deepEqual(matching({ sponsors: { op: 'equals', value: 'unlikely' } }), ['BI Developer', 'Hourly help'],
    'the Sponsors column compares the label the cell shows');
  assert.deepEqual(matching({ isContract: { op: 'equals', value: 'Yes (12m)' } }), ['BI Developer']);
  assert.deepEqual(matching({ isContract: { op: 'startsWith', value: 'yes' } }), ['BI Developer', 'Data Engineer']);
  assert.deepEqual(matching({ isContract: { op: 'equals', value: 'no' } }), ['Data Analyst', 'Hourly help']);
});

test('Salary and Exp (yrs) compare numbers, and a cell with no amount never matches', () => {
  assert.deepEqual(matching({ salary: { op: 'atLeast', value: 130000 } }), ['Data Analyst']);
  assert.deepEqual(matching({ salary: { op: 'atMost', value: 130000 } }), ['Data Analyst', 'Hourly help']);
  assert.deepEqual(matching({ salary: { op: 'greaterThan', value: 130000 } }), []);
  assert.deepEqual(matching({ salary: { op: 'lessThan', value: 100000 } }), ['Hourly help'],
    '$45/hr is $93,600 a year');
  assert.deepEqual(matching({ salary: { op: 'equals', value: 93600 } }), ['Hourly help']);
  assert.deepEqual(matching({ salary: { op: 'isEmpty' } }), ['Data Engineer']);
  assert.deepEqual(matching({ salary: { op: 'isNotEmpty' } }), ['BI Developer', 'Data Analyst', 'Hourly help'],
    'DOE is text in the cell, so it counts as filled');

  assert.deepEqual(matching({ minYearsExp: { op: 'atLeast', value: 3 } }), ['BI Developer']);
  assert.deepEqual(matching({ minYearsExp: { op: 'greaterThan', value: 1 } }), ['BI Developer']);
  assert.deepEqual(matching({ minYearsExp: { op: 'lessThan', value: 3 } }), ['Data Engineer']);
  assert.deepEqual(matching({ minYearsExp: { op: 'equals', value: 1 } }), ['Data Engineer']);
  assert.deepEqual(matching({ minYearsExp: { op: 'atMost', value: 1 } }), ['Data Engineer']);
  assert.deepEqual(matching({ minYearsExp: { op: 'isEmpty' } }), ['Data Analyst', 'Hourly help']);
  assert.deepEqual(matching({ minYearsExp: { op: 'atLeast', value: 1 } }), ['BI Developer', 'Data Engineer'],
    'a row with no year count matches no comparison');
});

test('Posted and Deadline compare whole days, and a row with no day never matches', () => {
  assert.deepEqual(matching({ posted: { op: 'on', value: '2026-01-10' } }), ['BI Developer']);
  assert.deepEqual(matching({ posted: { op: 'before', value: '2026-01-11' } }), ['BI Developer']);
  assert.deepEqual(matching({ posted: { op: 'after', value: '2026-01-09' } }), ['BI Developer']);
  assert.deepEqual(matching({ posted: { op: 'after', value: '2026-01-10' } }), []);
  assert.deepEqual(matching({ posted: { op: 'isEmpty' } }), ['Data Analyst', 'Data Engineer', 'Hourly help']);
  assert.deepEqual(matching({ deadline: { op: 'isNotEmpty' } }), ['BI Developer']);
  assert.deepEqual(matching({ deadline: { op: 'before', value: '2026-02-02' } }), ['BI Developer']);
});

test('conditions combine with each other and one column never answers for another', () => {
  assert.deepEqual(
    matching({ salary: { op: 'atLeast', value: 100000 }, location: { op: 'contains', value: 'austin' } }),
    ['Data Analyst'],
  );
  assert.deepEqual(
    matching({ stage: { op: 'equals', value: 'saved' }, sponsors: { op: 'equals', value: 'unlikely' } }),
    ['Hourly help'],
  );
  assert.deepEqual(matching({}), ['BI Developer', 'Data Analyst', 'Data Engineer', 'Hourly help']);
  assert.equal(matchesColumnFilters(JOBS[0], null), true);
  assert.equal(matchesColumnFilter(JOBS[0], 'nope', { op: 'contains', value: 'x' }), true,
    'a condition on a column the rules do not know narrows nothing');
});

test('normalizeColumnFilters trims text, reads amounts and drops blank values', () => {
  assert.deepEqual(normalizeColumnFilters(undefined), {});
  assert.deepEqual(normalizeColumnFilters(null), {});
  assert.deepEqual(normalizeColumnFilters({}), {});
  assert.deepEqual(normalizeColumnFilters({ title: { op: 'contains', value: '  anal  ' } }), {
    title: { op: 'contains', value: 'anal' },
  });
  assert.deepEqual(normalizeColumnFilters({ title: { op: 'contains', value: '   ' } }), {},
    'a blank value cannot narrow anything');
  assert.deepEqual(normalizeColumnFilters({ posted: { op: 'isNotEmpty', value: 'ignored' } }), {
    posted: { op: 'isNotEmpty', value: '' },
  });
  assert.deepEqual(normalizeColumnFilters({ salary: { op: 'atLeast', value: ' 120k ' } }), {
    salary: { op: 'atLeast', value: 120000 },
  });
  assert.deepEqual(normalizeColumnFilters({ salary: { op: 'atLeast', value: '$120,000' } }), {
    salary: { op: 'atLeast', value: 120000 },
  });
  assert.deepEqual(normalizeColumnFilters({ minYearsExp: { op: 'atLeast', value: 0 } }), {
    minYearsExp: { op: 'atLeast', value: 0 },
  });
  assert.deepEqual(normalizeColumnFilters({ posted: { op: 'before', value: '2026-01-31' } }), {
    posted: { op: 'before', value: '2026-01-31' },
  });
});

test('normalizeColumnFilters refuses a column, a rule or a value the rules do not allow', () => {
  const refuses = (raw) => {
    let error = null;
    try {
      normalizeColumnFilters(raw);
    } catch (err) {
      error = err;
    }
    assert.ok(error instanceof ColumnFilterError, `expected a ColumnFilterError for ${JSON.stringify(raw)}`);
    return error;
  };

  assert.match(refuses({ nope: { op: 'contains', value: 'x' } }).message, /columnFilters\.nope is not a table column/);
  assert.match(refuses({ title: { op: 'atLeast', value: 3 } }).message, /columnFilters\.title\.op must be one of/);
  assert.match(refuses({ salary: { op: 'contains', value: 'x' } }).message, /columnFilters\.salary\.op must be one of/);
  assert.match(refuses({ salary: { op: 'atLeast', value: 'lots' } }).message, /an amount such as 120000/);
  assert.match(refuses({ salary: { op: 'atLeast', value: Number.NaN } }).message, /an amount such as 120000/);
  assert.match(refuses({ minYearsExp: { op: 'lessThan', value: '1e3' } }).message, /a number/);
  assert.match(refuses({ posted: { op: 'before', value: '2026-02-30' } }).message, /a real date/);
  assert.match(refuses({ posted: { op: 'before', value: 'yesterday' } }).message, /a real date/);
  assert.match(refuses({ title: { op: 'contains', value: true } }).message, /must be text/);
  assert.match(refuses({ title: { op: 'contains' } }).message, /must be text/);
  assert.match(refuses({ title: null }).message, /must be an object with op and value/);
  assert.match(refuses(['title']).message, /must be an object keyed by column id/);
  assert.match(refuses('title').message, /must be an object keyed by column id/);
});

test('columnFilterValueOf and contractText read one value per column', () => {
  assert.equal(columnFilterValueOf({ title: 'Analyst' }, 'title'), 'Analyst');
  assert.equal(columnFilterValueOf({ sourceBoard: '  linkedin ' }, 'board'), 'linkedin');
  assert.equal(columnFilterValueOf({ salary: '$45/hr' }, 'salary'), '$45/hr');
  assert.equal(columnFilterValueOf({}, 'salary'), '');
  assert.equal(columnFilterValueOf({}, 'minYearsExp'), null);
  assert.equal(columnFilterValueOf({ minYearsExp: 3 }, 'minYearsExp'), 3);
  assert.equal(columnFilterValueOf({ postedOn: '' }, 'posted'), null);
  assert.equal(columnFilterValueOf({ postedOn: '2026-01-10' }, 'posted'), '2026-01-10');
  assert.equal(columnFilterValueOf({ optCptStatus: 'no' }, 'optCpt'), 'No');
  assert.equal(columnFilterValueOf({ sponsorshipStatus: 'unlikely' }, 'sponsors'), 'Unlikely');
  assert.equal(columnFilterValueOf({ stage: 'interviewing' }, 'stage'), 'Interviewing');
  assert.equal(columnFilterValueOf({ stage: 'gone' }, 'stage'), 'gone');
  assert.equal(columnFilterValueOf(null, 'title'), '');
  assert.equal(columnFilterValueOf({}, 'nope'), null);

  assert.equal(contractText({ isContract: true, contractDurationMonths: 12 }), 'Yes (12m)');
  assert.equal(contractText({ isContract: true, contractDurationMonths: null }), 'Yes');
  assert.equal(contractText({ isContract: true, contractDurationMonths: 6 }), 'Yes');
  assert.equal(contractText({ isContract: false }), 'No');
  assert.equal(contractText({}), 'No');
  assert.equal(contractText(null), 'No');
});

test('the academic columns compare the values their cells show', () => {
  const rows = [
    {
      title: 'Predoc', pis: ['Jane Doe', 'John Smith'], department: 'Department of Economics',
      university: 'Harvard University', expectedStartDate: 'Summer 2026', duration: '1 year',
      extensionRange: 'Renewable', sourceFolder: 'NBER',
    },
    {
      title: 'RA', pis: 'Prof. Jane Doe', university: 'University of Chicago',
      expectedStartDate: 'July 2026', duration: '12 months',
      extensionRange: 'With possibility of extension up to 1 additional year', sourceFolder: 'NBER 2026',
    },
    { title: 'Data Analyst', sourceFolder: '' },
  ];
  const found = (raw) => {
    const conditions = normalizeColumnFilters(raw);
    return rows.filter((job) => matchesColumnFilters(job, conditions)).map((job) => job.title);
  };

  for (const id of ['pis', 'department', 'university', 'expectedStartDate', 'duration', 'extensionRange']) {
    assert.equal(columnFilterKindOf(id), 'text', `${id} compares text`);
  }
  assert.equal(columnFilterValueOf(rows[0], 'pis'), 'Jane Doe, John Smith', 'the PI cell joins the names');
  assert.equal(columnFilterValueOf(rows[1], 'pis'), 'Jane Doe', 'a list stored as text is read the same way');
  assert.equal(columnFilterValueOf(rows[2], 'duration'), '');
  assert.equal(columnFilterValueOf(rows[2], 'department'), '');

  assert.deepEqual(found({ pis: { op: 'contains', value: 'john' } }), ['Predoc']);
  assert.deepEqual(found({ university: { op: 'contains', value: 'chicago' } }), ['RA']);
  assert.deepEqual(found({ department: { op: 'isNotEmpty' } }), ['Predoc']);
  assert.deepEqual(found({ expectedStartDate: { op: 'contains', value: '2026' } }), ['Predoc', 'RA']);
  assert.deepEqual(found({ duration: { op: 'equals', value: '1 year' } }), ['Predoc']);
  assert.deepEqual(found({ extensionRange: { op: 'startsWith', value: 'with' } }), ['RA']);
  assert.deepEqual(found({ pis: { op: 'isEmpty' } }), ['Data Analyst']);
});

test('the folder is no longer a table column, so no condition can narrow on it', () => {
  assert.equal('folder' in COLUMN_FILTER_COLUMNS, false, 'the Folder column is gone');
  assert.equal(TABLE_COLUMNS.some((column) => column.id === 'folder'), false);
  assert.equal(columnFilterKindOf('folder'), null);
  assert.equal(columnFilterValueOf({ title: 'Predoc', sourceFolder: 'NBER' }, 'folder'), null);
  assert.throws(() => normalizeColumnFilters({ folder: { op: 'equals', value: 'nber' } }));
});

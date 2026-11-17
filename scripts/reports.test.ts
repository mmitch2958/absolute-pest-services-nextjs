import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JobLogFilterError } from '../src/lib/job-log-filters';
import {
  REPORT_CSV_HEADERS,
  centsToMoney,
  csvCell,
  moneyToCents,
  normalizeReportRow,
  parseReportFilters,
  reportCsvFileName,
  reportDateInRange,
  reportRowCsvValues,
  summarizeReportRows,
  toCsv,
  type ReportRow,
} from '../src/lib/reports';

/** Row as the job-log list query returns it, before report shaping. */
interface JobLogFixture {
  id: number;
  job_date: string;
  customer_name: string;
  client_name: string | null;
  client_id: number | null;
  employee_name: string | null;
  employee_id: number | null;
  site_location: string;
  serviced_area: string;
  status: string;
  amount: string | null;
  invoiced_total: string;
  paid_total: string;
}

const fixture: JobLogFixture[] = [
  {
    id: 1,
    job_date: '2026-01-01T00:00:00.000Z',
    customer_name: 'Ada Lovelace',
    client_name: 'Lovelace Holdings',
    client_id: 3,
    employee_name: 'Sam Rivera',
    employee_id: 7,
    site_location: '12 Elm St',
    serviced_area: 'Exterior',
    status: 'completed',
    amount: '200.00',
    invoiced_total: '200.00',
    paid_total: '200.00',
  },
  {
    id: 2,
    job_date: '2026-01-15T00:00:00.000Z',
    customer_name: 'Grace Hopper',
    client_name: null,
    client_id: null,
    employee_name: 'Sam Rivera',
    employee_id: 7,
    site_location: '9 Oak Ave',
    serviced_area: 'Interior',
    status: 'paid',
    amount: '199.99',
    invoiced_total: '199.99',
    paid_total: '199.99',
  },
  {
    id: 3,
    job_date: '2026-01-31T00:00:00.000Z',
    customer_name: 'Katherine Johnson',
    client_name: 'NACA',
    client_id: 12,
    employee_name: 'Dana Lee',
    employee_id: 9,
    site_location: '1 Rocket Rd',
    serviced_area: 'Perimeter',
    status: 'completed',
    amount: null,
    invoiced_total: '0',
    paid_total: '0',
  },
  {
    id: 4,
    job_date: '2025-12-31T00:00:00.000Z',
    customer_name: 'Outside Range Early',
    client_name: null,
    client_id: null,
    employee_name: 'Dana Lee',
    employee_id: 9,
    site_location: '3 Early Way',
    serviced_area: 'Exterior',
    status: 'completed',
    amount: '50.00',
    invoiced_total: '0',
    paid_total: '0',
  },
  {
    id: 5,
    job_date: '2026-02-01T00:00:00.000Z',
    customer_name: 'Outside Range Late',
    client_name: null,
    client_id: null,
    employee_name: 'Sam Rivera',
    employee_id: 7,
    site_location: '4 Late Way',
    serviced_area: 'Exterior',
    status: 'cancelled',
    amount: '75.00',
    invoiced_total: '0',
    paid_total: '0',
  },
];

function toReportRows(rows: JobLogFixture[]): ReportRow[] {
  return rows.map(row => normalizeReportRow(row as unknown as Record<string, unknown>));
}

/** Mirrors the job-log list query used by the admin list page. */
function jobLogListQuery(filters: ReturnType<typeof parseReportFilters>): JobLogFixture[] {
  return fixture.filter(row => {
    if (!reportDateInRange(row.job_date, filters.dateFrom, filters.dateTo)) return false;
    if (filters.status !== null && row.status !== filters.status) return false;
    if (filters.employeeId !== null && row.employee_id !== filters.employeeId) return false;
    if (filters.clientId !== null && row.client_id !== filters.clientId) return false;
    return true;
  });
}

test('date range includes both end dates', () => {
  const filters = parseReportFilters({ dateFrom: '2026-01-01', dateTo: '2026-01-31' });

  assert.equal(reportDateInRange('2026-01-01', filters.dateFrom, filters.dateTo), true);
  assert.equal(reportDateInRange('2026-01-31', filters.dateFrom, filters.dateTo), true);
  assert.equal(reportDateInRange('2026-01-15T18:30:00.000Z', filters.dateFrom, filters.dateTo), true);
  assert.equal(reportDateInRange('2025-12-31', filters.dateFrom, filters.dateTo), false);
  assert.equal(reportDateInRange('2026-02-01', filters.dateFrom, filters.dateTo), false);
});

test('an open date range keeps the side that was supplied', () => {
  const fromOnly = parseReportFilters({ dateFrom: '2026-01-31' });
  assert.equal(reportDateInRange('2026-01-31', fromOnly.dateFrom, fromOnly.dateTo), true);
  assert.equal(reportDateInRange('2026-02-01', fromOnly.dateFrom, fromOnly.dateTo), true);
  assert.equal(reportDateInRange('2026-01-30', fromOnly.dateFrom, fromOnly.dateTo), false);

  const toOnly = parseReportFilters({ dateTo: '2026-01-01' });
  assert.equal(reportDateInRange('2026-01-01', toOnly.dateFrom, toOnly.dateTo), true);
  assert.equal(reportDateInRange('2025-12-31', toOnly.dateFrom, toOnly.dateTo), true);
  assert.equal(reportDateInRange('2026-01-02', toOnly.dateFrom, toOnly.dateTo), false);

  const allTime = parseReportFilters({});
  assert.equal(reportDateInRange('1999-07-04', allTime.dateFrom, allTime.dateTo), true);
});

test('all filters are kept together on one report request', () => {
  const filters = parseReportFilters({
    dateFrom: '2026-01-01',
    dateTo: '2026-01-31',
    status: 'Completed',
    employeeId: '7',
    clientId: '3',
    page: '2',
    limit: '25',
  });

  assert.deepEqual(
    {
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
      status: filters.status,
      employeeId: filters.employeeId,
      clientId: filters.clientId,
      page: filters.page,
      limit: filters.limit,
      offset: filters.offset,
    },
    {
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
      status: 'completed',
      employeeId: 7,
      clientId: 3,
      page: 2,
      limit: 25,
      offset: 25,
    },
  );
});

test('blank filter values are treated as absent', () => {
  const filters = parseReportFilters({
    dateFrom: '',
    dateTo: '   ',
    status: '',
    employeeId: '',
    clientId: '',
  });
  assert.equal(filters.dateFrom, null);
  assert.equal(filters.dateTo, null);
  assert.equal(filters.status, null);
  assert.equal(filters.employeeId, null);
  assert.equal(filters.clientId, null);
});

test('bad filters are rejected with a message the page can show', () => {
  assert.throws(
    () => parseReportFilters({ dateFrom: '2026-02-30' }),
    (error: unknown) => error instanceof JobLogFilterError && /start date/.test((error as Error).message),
  );
  assert.throws(
    () => parseReportFilters({ dateFrom: '2026-03-01', dateTo: '2026-02-01' }),
    (error: unknown) => error instanceof JobLogFilterError,
  );
  assert.throws(
    () => parseReportFilters({ status: 'archived' }),
    (error: unknown) => error instanceof JobLogFilterError && /job status/.test((error as Error).message),
  );
  assert.throws(
    () => parseReportFilters({ employeeId: 'abc' }),
    (error: unknown) => error instanceof JobLogFilterError,
  );
  assert.throws(
    () => parseReportFilters({ clientId: '0' }),
    (error: unknown) => error instanceof JobLogFilterError,
  );
});

test('report totals reconcile with the job-log list query for the same filters', () => {
  const filters = parseReportFilters({ dateFrom: '2026-01-01', dateTo: '2026-01-31' });
  const listRows = jobLogListQuery(filters);
  const totals = summarizeReportRows(toReportRows(listRows));

  // The list query returns 3 jobs in January: two at each boundary and one
  // inside. A null amount is a job with no price yet, so it adds nothing.
  assert.equal(listRows.length, 3);
  assert.equal(totals.jobCount, 3);
  assert.equal(totals.jobAmount, '399.99');
  assert.equal(totals.invoicedTotal, '399.99');
  assert.equal(totals.paidTotal, '399.99');

  let naiveCents = 0;
  for (const row of listRows) naiveCents += moneyToCents(row.amount);
  assert.equal(centsToMoney(naiveCents), totals.jobAmount);
});

test('totals follow the combined filters, not the whole table', () => {
  const employeeOnly = summarizeReportRows(
    toReportRows(jobLogListQuery(parseReportFilters({ employeeId: '7' }))),
  );
  assert.equal(employeeOnly.jobCount, 3);
  assert.equal(employeeOnly.jobAmount, '474.99');

  const combined = summarizeReportRows(
    toReportRows(
      jobLogListQuery(
        parseReportFilters({ employeeId: '7', status: 'cancelled', dateFrom: '2026-01-01' }),
      ),
    ),
  );
  assert.equal(combined.jobCount, 1);
  assert.equal(combined.jobAmount, '75.00');
  assert.equal(combined.invoicedTotal, '0.00');

  const byClient = summarizeReportRows(
    toReportRows(jobLogListQuery(parseReportFilters({ clientId: '3' }))),
  );
  assert.equal(byClient.jobCount, 1);
  assert.equal(byClient.jobAmount, '200.00');
});

test('money helpers keep cents exact', () => {
  assert.equal(moneyToCents('0.1'), 10);
  assert.equal(moneyToCents('0.2'), 20);
  assert.equal(centsToMoney(moneyToCents('0.1') + moneyToCents('0.2')), '0.30');
  assert.equal(moneyToCents(null), 0);
  assert.equal(moneyToCents(''), 0);
  assert.equal(centsToMoney(-105), '-1.05');
  assert.equal(centsToMoney(5), '0.05');
});

test('CSV escaping quotes commas, quotes and newlines', () => {
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell('Smith, Jones'), '"Smith, Jones"');
  assert.equal(csvCell('He said "hi"'), '"He said ""hi"""');
  assert.equal(csvCell('line one\nline two'), '"line one\nline two"');
  assert.equal(csvCell('carriage\r\nreturn'), '"carriage\r\nreturn"');
  assert.equal(csvCell(''), '');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(12.5), '12.5');
});

test('CSV document has a header, CRLF rows and one column per value', () => {
  const rows = toReportRows(fixture.slice(0, 2));
  const csv = toCsv(REPORT_CSV_HEADERS, rows.map(reportRowCsvValues));
  const lines = csv.split('\r\n');

  assert.equal(lines[0], REPORT_CSV_HEADERS.join(','));
  assert.equal(lines[1], '2026-01-01,Ada Lovelace,Lovelace Holdings,12 Elm St,Exterior,Sam Rivera,completed,200.00,200.00,200.00');
  assert.equal(lines[2], '2026-01-15,Grace Hopper,,9 Oak Ave,Interior,Sam Rivera,paid,199.99,199.99,199.99');
  assert.equal(lines[3], '');
  for (const row of rows) {
    assert.equal(reportRowCsvValues(row).length, REPORT_CSV_HEADERS.length);
  }
});

test('CSV values that need quoting survive a round trip through the row writer', () => {
  const messy: ReportRow = {
    id: 99,
    jobDate: '2026-02-02',
    customerName: 'Doe, Jane',
    clientName: 'Doe "Family" Trust',
    employeeName: null,
    siteLocation: '5 Pine St\nRear entrance',
    servicedArea: 'Exterior',
    status: 'in_progress',
    amount: '1234.5',
    invoicedTotal: '0',
    paidTotal: '0',
  };

  const csv = toCsv(REPORT_CSV_HEADERS, [reportRowCsvValues(messy)]);
  assert.equal(
    csv,
    REPORT_CSV_HEADERS.join(',')
      + '\r\n'
      + '2026-02-02,"Doe, Jane","Doe ""Family"" Trust","5 Pine St\nRear entrance",Exterior,,in_progress,1234.50,0.00,0.00\r\n',
  );
});

test('CSV filename states the exported date range', () => {
  assert.equal(
    reportCsvFileName('2026-01-01', '2026-01-31'),
    'absolute-pest-report-2026-01-01-to-2026-01-31.csv',
  );
  assert.equal(reportCsvFileName('2026-01-01', null), 'absolute-pest-report-from-2026-01-01.csv');
  assert.equal(reportCsvFileName(null, '2026-01-31'), 'absolute-pest-report-through-2026-01-31.csv');
  assert.equal(reportCsvFileName(null, null), 'absolute-pest-report-all-dates.csv');
});

test('CSV neutralizes spreadsheet formulas in free-text cells', () => {
  assert.equal(csvCell('=SUM(A1:A9)'), "'=SUM(A1:A9)");
  assert.equal(csvCell('+1 (555) 0100'), "'+1 (555) 0100");
  assert.equal(csvCell('@SUM'), "'@SUM");
  assert.equal(csvCell('\tcmd'), "'\tcmd");
  assert.equal(
    csvCell('=HYPERLINK("http://x","y")'),
    '"\'=HYPERLINK(""http://x"",""y"")"',
  );
});

test('CSV keeps real numbers numeric, including negative amounts', () => {
  assert.equal(csvCell('-12.34'), '-12.34');
  assert.equal(csvCell(1234.5), '1234.5');
  assert.equal(csvCell('0.00'), '0.00');
});

test('a formula in a report row is neutralized end to end', () => {
  const suspicious = normalizeReportRow({
    ...fixture[0],
    customer_name: '=cmd|calc',
    amount: '-15.00',
  });
  const csv = toCsv(['Customer', 'Amount'], [
    [reportRowCsvValues(suspicious)[1], reportRowCsvValues(suspicious)[7]],
  ]);
  assert.equal(
    csv,
    "Customer,Amount\r\n'=cmd|calc,-15.00\r\n",
    'the formula is neutralized while the negative amount stays numeric',
  );
});

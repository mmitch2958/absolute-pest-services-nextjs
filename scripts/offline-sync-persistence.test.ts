import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveClientForJobLog,
  type QueryTag,
} from '../src/lib/job-log-client';
import { saveOfflineJobLog } from '../src/lib/offline-sync-persistence';
import { jobDateToIso, validateJobLogDraft } from '../src/lib/offline-queue';

interface ClientRow {
  id: number;
  name: string;
}

interface JobLogRow {
  id: number;
  employeeId: number;
  localId: string;
  customerName: string;
  clientId: number | null;
}

function createFakeSql() {
  const clients: ClientRow[] = [];
  const jobLogs: JobLogRow[] = [];
  let nextClientId = 100;
  let nextJobLogId = 200;

  const query: QueryTag = async (strings, ...values) => {
    const statement = strings.join(' ? ').replace(/\s+/g, ' ').trim().toLowerCase();

    if (statement.startsWith('select id from clients where lower(trim(name))')) {
      const name = String(values[0]).trim().toLowerCase();
      const found = clients.find((client) => client.name.trim().toLowerCase() === name);
      return found ? [{ id: found.id }] : [];
    }
    if (statement.includes("nextval(pg_get_serial_sequence('clients'")) {
      return [{ id: nextClientId++ }];
    }
    if (statement.startsWith('insert into clients (id,')) {
      clients.push({ id: Number(values[0]), name: String(values[1]) });
      return []; // Simulate Neon committing the INSERT but returning no rows.
    }
    if (statement.startsWith('select id from clients where id =')) {
      const found = clients.find((client) => client.id === Number(values[0]));
      return found ? [{ id: found.id }] : [];
    }

    if (statement.startsWith('select id from job_logs where employee_id =')) {
      const found = jobLogs.find(
        (row) => row.employeeId === Number(values[0]) && row.localId === String(values[1]),
      );
      return found ? [{ id: found.id }] : [];
    }
    if (statement.includes("nextval(pg_get_serial_sequence('job_logs'")) {
      return [{ id: nextJobLogId++ }];
    }
    if (statement.startsWith('insert into job_logs (')) {
      const [id, employeeId, customerName, clientId] = values;
      const localId = String(values[12]);
      if (!jobLogs.some((row) => row.employeeId === Number(employeeId) && row.localId === localId)) {
        jobLogs.push({
          id: Number(id),
          employeeId: Number(employeeId),
          localId,
          customerName: String(customerName),
          clientId: clientId == null || clientId === '' ? null : Number(clientId),
        });
      }
      return []; // Simulate Neon committing the INSERT but returning no rows.
    }
    if (statement.startsWith('select id from job_logs where id =')) {
      const found = jobLogs.find(
        (row) =>
          row.id === Number(values[0]) &&
          row.employeeId === Number(values[1]) &&
          row.localId === String(values[2]),
      );
      return found ? [{ id: found.id }] : [];
    }

    throw new Error(`Unexpected query in test: ${statement}`);
  };

  return { query, clients, jobLogs };
}

test('first offline save links a new client, then retry is duplicate with one row', async () => {
  const fake = createFakeSql();
  const clientId = await resolveClientForJobLog(fake.query, {
    clientId: null,
    customerName: 'APS Synthetic New Customer',
    siteAddress: '100 Test Lane',
    newCustomerAddress: '100 Test Lane',
    propertyType: 'residential',
  });
  assert.equal(clientId, 100);

  const parsed = validateJobLogDraft({
    customerName: 'APS Synthetic New Customer',
    clientId: null,
    siteLocation: 'Test Property',
    siteAddress: '100 Test Lane',
    servicedArea: 'Kitchen',
    workPerformed: 'Synthetic offline sync regression.',
    jobDate: '2026-11-19',
    amount: '125.00',
    propertyType: 'residential',
  });
  assert.ok(parsed.ok);
  const payload = { ...parsed.value, jobDate: jobDateToIso(parsed.value.jobDate) };
  const employeeId = 7;
  const localId = 'offline-regression-12345678';
  const clientCreatedAt = '2026-11-19T10:00:00.000Z';

  const first = await saveOfflineJobLog(
    fake.query,
    employeeId,
    localId,
    clientId,
    payload,
    clientCreatedAt,
    false,
  );
  assert.equal(first.status, 'created');
  assert.equal(fake.jobLogs[0]?.clientId, clientId);

  const retry = await saveOfflineJobLog(
    fake.query,
    employeeId,
    localId,
    clientId,
    payload,
    clientCreatedAt,
    false,
  );
  assert.equal(retry.status, 'duplicate');
  assert.equal(retry.id, first.id);
  assert.equal(fake.jobLogs.length, 1);
});

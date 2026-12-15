import { query, queryOne } from '../db';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));
jest.mock('../services/emailService', () => ({ sendEmailAsync: jest.fn(), sendEmail: jest.fn() }));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 'tenant-1';

const { createDriverDocumentExpiryNotifications } = require('../services/notificationService');

beforeEach(() => { jest.resetAllMocks(); });

describe('createDriverDocumentExpiryNotifications', () => {
  it('creates notifications for driver documents expiring within warning days', async () => {
    // 1. settings queryOne → { value: { licenseWarningDays: 14 } }
    mockQ1.mockResolvedValueOnce({ value: { licenseWarningDays: 14 } });
    // 2. driver documents query → one expiring doc
    mockQ.mockResolvedValueOnce([
      {
        id: 'doc-1',
        document_type: 'license',
        driver_name: 'Mohammed Ali',
        driver_employee_code: 'E101',
        expiry_date: '2026-12-10',
      },
    ]);
    // 3. recipients query → HR + Ops
    mockQ.mockResolvedValueOnce([
      { id: 'u-hr', email: 'hr@seum.com', name: 'HR Manager' },
      { id: 'u-ops', email: 'ops@seum.com', name: 'Ops Manager' },
    ]);
    // 4-9. For each of 2 recipients: preferences null, INSERT [], email prefs null
    mockQ1.mockResolvedValueOnce(null); // recipient 1 pref
    mockQ.mockResolvedValueOnce([]);    // recipient 1 insert
    mockQ1.mockResolvedValueOnce(null); // recipient 1 email pref
    mockQ1.mockResolvedValueOnce(null); // recipient 2 pref
    mockQ.mockResolvedValueOnce([]);    // recipient 2 insert
    mockQ1.mockResolvedValueOnce(null); // recipient 2 email pref

    const count = await createDriverDocumentExpiryNotifications(TID);

    expect(count).toBe(1);
    // Verify documents query used licenseWarningDays=14
    const docSql = String(mockQ.mock.calls[0][0]);
    const docParams = mockQ.mock.calls[0][1];
    expect(docSql).toContain('driver_documents');
    expect(docParams).toContain(14);
    // notifications.resource_id is varchar; compare as text (uuid = varchar fails in Postgres)
    expect(docSql).toContain('n.resource_id = d.id::text');
  });

  it('creates no notifications when no documents are expiring', async () => {
    mockQ1.mockResolvedValueOnce({ value: { licenseWarningDays: 30 } });
    mockQ.mockResolvedValueOnce([]);

    const count = await createDriverDocumentExpiryNotifications(TID);
    expect(count).toBe(0);
  });

  it('skips documents already notified within 7 days', async () => {
    mockQ1.mockResolvedValueOnce({ value: { licenseWarningDays: 30 } });
    // NOT EXISTS filters out already-notified docs → empty result
    mockQ.mockResolvedValueOnce([]);

    const count = await createDriverDocumentExpiryNotifications(TID);
    expect(count).toBe(0);
  });
});

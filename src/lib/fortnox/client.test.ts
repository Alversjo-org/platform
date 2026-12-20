import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFortnoxClient, FortnoxApiError, fortnoxRateLimiter } from './client';

describe('createFortnoxClient', () => {
  afterEach(() => {
    delete process.env.FORTNOX_CLIENT_ID;
    delete process.env.FORTNOX_CLIENT_SECRET;
    delete process.env.FORTNOX_REDIRECT_URI;
  });

  it('builds the authorization URL with the service-account scopes', () => {
    process.env.FORTNOX_CLIENT_ID = 'cid';
    process.env.FORTNOX_REDIRECT_URI = 'https://platform.alversjo.land/api/fortnox/callback';
    const client = createFortnoxClient();
    const url = new URL(client.getAuthorizationUrl('state123'));
    expect(url.searchParams.get('client_id')).toBe('cid');
    expect(url.searchParams.get('account_type')).toBe('service');
    expect(url.searchParams.get('state')).toBe('state123');
    expect(url.searchParams.get('scope')?.split(' ').sort()).toEqual(
      ['archive', 'bookkeeping', 'companyinformation', 'connectfile', 'costcenter', 'inbox', 'payment', 'project', 'settings', 'supplier', 'supplierinvoice'].sort(),
    );
  });

  it('retries once on HTTP 429 and succeeds', async () => {
    let calls = 0;
    const fakeFetch = (async (_url: string) => {
      calls++;
      if (calls === 1) return new Response('', { status: 429, headers: { 'Retry-After': '0' } });
      return new Response(JSON.stringify({ FinancialYears: [] }), { status: 200 });
    }) as typeof fetch;
    const client = createFortnoxClient(fakeFetch);
    await client.getFinancialYears('token');
    expect(calls).toBe(2);
  });

  it('keeps retrying HTTP 429 (up to 4 retries) before succeeding', async () => {
    let calls = 0;
    const fakeFetch = (async () => {
      calls++;
      if (calls <= 4) return new Response('', { status: 429, headers: { 'Retry-After': '0' } });
      return new Response(JSON.stringify({ FinancialYears: [] }), { status: 200 });
    }) as typeof fetch;
    await createFortnoxClient(fakeFetch).getFinancialYears('token');
    expect(calls).toBe(5);
  });

  it('gives up with a rate-limit error after 4 retries', async () => {
    let calls = 0;
    const fakeFetch = (async () => {
      calls++;
      return new Response('', { status: 429, headers: { 'Retry-After': '0' } });
    }) as typeof fetch;
    await expect(createFortnoxClient(fakeFetch).getFinancialYears('token')).rejects.toThrow(/rate limit exceeded after 4 retries/);
    expect(calls).toBe(5);
  });

  it('shares one rate limiter across clients by default', async () => {
    const limiterCalls: string[] = [];
    const limiter = { acquire: async () => { limiterCalls.push('x'); } };
    const ok = (async () => new Response(JSON.stringify({ FinancialYears: [] }), { status: 200 })) as typeof fetch;
    await createFortnoxClient(ok, limiter).getFinancialYears('t');
    await createFortnoxClient(ok, limiter).getFinancialYears('t');
    expect(limiterCalls).toHaveLength(2);
    expect(fortnoxRateLimiter).toBeDefined();
  });

  it('throws a FortnoxApiError carrying the status on a non-ok response', async () => {
    const fakeFetch = (async () => new Response('token revoked', { status: 401 })) as typeof fetch;
    const client = createFortnoxClient(fakeFetch);
    await expect(client.getFinancialYears('token')).rejects.toMatchObject(new FortnoxApiError(401, '/financialyears', 'token revoked'));
  });

  it('paginates /accounts across multiple pages instead of returning only page 1', async () => {
    const urls: string[] = [];
    const fakeFetch = (async (url: string) => {
      urls.push(url);
      const page = new URL(url).searchParams.get('page');
      if (page === '1') {
        return new Response(JSON.stringify({ Accounts: [{ Number: 1000, Description: 'A', Active: true }], MetaInformation: { '@TotalPages': 2 } }), { status: 200 });
      }
      return new Response(JSON.stringify({ Accounts: [{ Number: 2000, Description: 'B', Active: true }], MetaInformation: { '@TotalPages': 2 } }), { status: 200 });
    }) as typeof fetch;
    const client = createFortnoxClient(fakeFetch);
    const accounts = await client.getAccounts('token', 2027);
    expect(accounts.map((a) => a.number)).toEqual([1000, 2000]);
    expect(urls).toHaveLength(2);
  });

  it('reads an empty cost centre or project on a voucher row as none', async () => {
    const fakeFetch = (async () => new Response(JSON.stringify({ Voucher: {
      VoucherSeries: 'A', VoucherNumber: 1, TransactionDate: '2026-11-01', Description: 'x', ReferenceType: null, ReferenceNumber: null, Comments: null,
      VoucherRows: [
        { Account: 6990, Debit: 100, Credit: 0, CostCenter: '', Project: '', Transactioninformation: '', Removed: false },
        { Account: 1930, Debit: 0, Credit: 100, CostCenter: 'BAST', Project: '7', Transactioninformation: '', Removed: false },
      ],
    } }), { status: 200 })) as typeof fetch;
    const voucher = await createFortnoxClient(fakeFetch).getVoucher('token', 1, 'A', 1);
    expect(voucher.rows.map((r) => [r.costCentreCode, r.fxProjectCode])).toEqual([[null, null], ['BAST', '7']]);
  });
});

describe('temporary Fortnox failures', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const noLimit = { acquire: async () => {} };
  const years = () => new Response(JSON.stringify({ FinancialYears: [] }), { status: 200 });
  const voucher = { series: 'U', transactionDate: '2026-11-01', description: 'x', comments: 'expense:abc', rows: [] };

  /** A client whose nth request gets the nth answer; the last answer repeats. */
  function answering(...answers: (() => Response)[]) {
    const fetchImpl = vi.fn(async () => answers[Math.min(fetchImpl.mock.calls.length, answers.length) - 1]());
    return { fetchImpl, client: createFortnoxClient(fetchImpl as unknown as typeof fetch, noLimit) };
  }

  /** Runs the waits between retries and returns the value or the error. */
  async function settle<T>(promise: Promise<T>): Promise<T | Error> {
    const outcome = promise.catch((e: Error) => e);
    await vi.runAllTimersAsync();
    return outcome;
  }

  it.each([500, 502, 503, 504])('retries a read that got a %i', async (status) => {
    const { fetchImpl, client } = answering(() => new Response('', { status }), years);
    expect(await settle(client.getFinancialYears('t'))).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('retries a read when the connection drops', async () => {
    const { fetchImpl, client } = answering(() => { throw new TypeError('fetch failed'); }, years);
    expect(await settle(client.getFinancialYears('t'))).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('gives up on a read after 4 retries, keeping the status and path', async () => {
    const { fetchImpl, client } = answering(() => new Response('', { status: 500 }));
    expect(await settle(client.getFinancialYears('t'))).toMatchObject({ name: 'FortnoxApiError', status: 500, path: '/financialyears' });
    expect(fetchImpl).toHaveBeenCalledTimes(5);
  });

  it('does not retry a read that Fortnox refused', async () => {
    const { fetchImpl, client } = answering(() => new Response('', { status: 404 }));
    expect(await settle(client.getFinancialYears('t'))).toMatchObject({ status: 404 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('never repeats a write after a 500 or a dropped connection: it may have been booked', async () => {
    const failed = answering(() => new Response('', { status: 500 }));
    expect(await settle(failed.client.createVoucher('t', 7, voucher))).toMatchObject({ status: 500 });
    expect(failed.fetchImpl).toHaveBeenCalledTimes(1);

    const dropped = answering(() => { throw new TypeError('fetch failed'); });
    expect(await settle(dropped.client.createVoucher('t', 7, voucher))).toBeInstanceOf(TypeError);
    expect(dropped.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('still retries a write after a 429, which Fortnox turned away', async () => {
    const { fetchImpl, client } = answering(
      () => new Response('', { status: 429 }),
      () => new Response(JSON.stringify({ Voucher: { VoucherSeries: 'U', VoucherNumber: 12, Year: 7 } }), { status: 201 }),
    );
    expect(await settle(client.createVoucher('t', 7, voucher))).toEqual({ year: 7, series: 'U', number: 12 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe('Fortnox writes', () => {
  function recorder(responses: Record<string, () => Response>) {
    const calls: { method: string; url: string; body: unknown }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      calls.push({ method, url, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body });
      const key = Object.keys(responses).find((k) => `${method} ${url}`.includes(k));
      return key ? responses[key]() : new Response('not found', { status: 404 });
    }) as typeof fetch;
    return { calls, client: createFortnoxClient(fakeFetch) };
  }

  it('creates a voucher in the given financial year, in kronor, with dimensions on the cost row', async () => {
    const { calls, client } = recorder({
      'POST https://api.fortnox.se/3/vouchers?financialyear=7': () =>
        new Response(JSON.stringify({ Voucher: { VoucherSeries: 'U', VoucherNumber: 12, Year: 7 } }), { status: 201 }),
    });
    const key = await client.createVoucher('t', 7, {
      series: 'U', transactionDate: '2026-11-01', description: 'Utlägg', comments: 'expense:abc',
      rows: [
        { account: 6990, debitOre: 10000, creditOre: 0, costCentre: 'BYGG', project: '3' },
        { account: 2640, debitOre: 2500, creditOre: 0 },
        { account: 2890, debitOre: 0, creditOre: 12500, transactionInformation: 'Anna' },
      ],
    });
    expect(key).toEqual({ year: 7, series: 'U', number: 12 });
    expect(calls[0].body).toEqual({
      Voucher: {
        VoucherSeries: 'U', TransactionDate: '2026-11-01', Description: 'Utlägg', Comments: 'expense:abc',
        VoucherRows: [
          { Account: 6990, Debit: 100, Credit: 0, CostCenter: 'BYGG', Project: '3' },
          { Account: 2640, Debit: 25, Credit: 0 },
          { Account: 2890, Debit: 0, Credit: 125, TransactionInformation: 'Anna' },
        ],
      },
    });
  });

  it('creates a missing voucher series', async () => {
    const { calls, client } = recorder({
      'POST https://api.fortnox.se/3/voucherseries': () => new Response(JSON.stringify({ VoucherSeries: { Code: 'U' } }), { status: 201 }),
    });
    await client.ensureVoucherSeries('t', 'U', 'Utlägg');
    expect(calls.map((c) => c.method)).toEqual(['GET', 'POST']);
    expect(calls[1].body).toEqual({ VoucherSeries: { Code: 'U', Description: 'Utlägg', Manual: false } });
  });

  it('finds a voucher again by its comment', async () => {
    const { client } = recorder({
      'sublist/U': () => new Response(JSON.stringify({
        Vouchers: [{ VoucherSeries: 'U', VoucherNumber: 1, Year: 7, Comments: 'expense:x' }, { VoucherSeries: 'U', VoucherNumber: 2, Year: 7, Comments: 'expense:abc' }],
        MetaInformation: { '@TotalPages': 1 },
      }), { status: 200 }),
    });
    expect(await client.findVoucherByComment('t', 7, 'U', 'expense:abc')).toEqual({ year: 7, series: 'U', number: 2 });
    expect(await client.findVoucherByComment('t', 7, 'U', 'expense:none')).toBeNull();
  });

  it('pins the voucher year when attaching a receipt, and undoes a link to the wrong year', async () => {
    const ok = recorder({
      'POST https://api.fortnox.se/3/voucherfileconnections': () =>
        new Response(JSON.stringify({ VoucherFileConnection: { FileId: 'f1', VoucherNumber: '12', VoucherSeries: 'U', VoucherYear: 7 } }), { status: 201 }),
    });
    await ok.client.connectFileToVoucher('t', 'f1', { year: 7, series: 'U', number: 12 });
    expect(ok.calls[0].body).toEqual({ VoucherFileConnection: { FileId: 'f1', VoucherNumber: '12', VoucherSeries: 'U', VoucherYear: 7 } });

    const wrong = recorder({
      'POST https://api.fortnox.se/3/voucherfileconnections': () =>
        new Response(JSON.stringify({ VoucherFileConnection: { FileId: 'f1', VoucherNumber: '12', VoucherSeries: 'U', VoucherYear: 6 } }), { status: 201 }),
      'DELETE https://api.fortnox.se/3/voucherfileconnections/f1': () => new Response(null, { status: 204 }),
    });
    await expect(wrong.client.connectFileToVoucher('t', 'f1', { year: 7, series: 'U', number: 12 })).rejects.toThrow(/not U12 in year 7/);
    expect(wrong.calls.map((c) => c.method)).toEqual(['POST', 'DELETE']);
  });

  it('uploads a receipt to the voucher inbox', async () => {
    const { calls, client } = recorder({
      'POST https://api.fortnox.se/3/inbox?folderId=inbox_v': () => new Response(JSON.stringify({ File: { Id: 'file-1' } }), { status: 201 }),
    });
    expect(await client.uploadInboxFile('t', { fileName: 'kvitto.jpg', contentType: 'image/jpeg', data: Buffer.from('jpg') })).toEqual({ fileId: 'file-1' });
    expect(calls[0].body).toBeInstanceOf(FormData);
  });
});

describe('voucher file reads', () => {
  const noWait = { acquire: async () => {} };

  it('lists the files of one voucher, dropping other vouchers’ connections', async () => {
    const urls: string[] = [];
    const fakeFetch = (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify({
        MetaInformation: { '@TotalPages': 1 },
        VoucherFileConnections: [
          { FileId: 'f1', Name: 'kvitto.pdf', VoucherSeries: 'A', VoucherNumber: '2', VoucherYear: 1 },
          { FileId: 'f2', Name: 'other.pdf', VoucherSeries: 'A', VoucherNumber: '3', VoucherYear: 1 },
          { FileId: 'f3', Name: 'old.pdf', VoucherSeries: 'A', VoucherNumber: '2', VoucherYear: 2 },
        ],
      }), { status: 200 });
    }) as typeof fetch;
    const files = await createFortnoxClient(fakeFetch, noWait).listVoucherFiles('t', { year: 1, series: 'A', number: 2 });
    expect(files).toEqual([{ fileId: 'f1', name: 'kvitto.pdf' }]);
    expect(urls[0]).toBe('https://api.fortnox.se/3/voucherfileconnections?financialyear=1&voucherseries=A&vouchernumber=2&page=1');
  });

  it('drops connections without a year when Fortnox clearly ignored the filters', async () => {
    const answer = (items: object[]) => (async () => new Response(JSON.stringify({ VoucherFileConnections: items }), { status: 200 })) as unknown as typeof fetch;
    const key = { year: 1, series: 'A', number: 2 };
    const ignored = [{ FileId: 'f1', Name: 'a', VoucherSeries: 'A', VoucherNumber: '2' }, { FileId: 'f2', Name: 'b', VoucherSeries: 'A', VoucherNumber: '3' }];
    expect(await createFortnoxClient(answer(ignored), noWait).listVoucherFiles('t', key)).toEqual([]);
    const honoured = [{ FileId: 'f1', Name: 'a', VoucherSeries: 'A', VoucherNumber: '2' }];
    expect(await createFortnoxClient(answer(honoured), noWait).listVoucherFiles('t', key)).toEqual([{ fileId: 'f1', name: 'a' }]);
  });

  it('lists a supplier invoice’s files', async () => {
    const fakeFetch = (async () => new Response(JSON.stringify({ SupplierInvoiceFileConnections: [{ FileId: 'f9', Name: 'faktura.pdf', SupplierInvoiceNumber: '17' }, { FileId: 'f8', Name: 'x', SupplierInvoiceNumber: '18' }] }), { status: 200 })) as unknown as typeof fetch;
    expect(await createFortnoxClient(fakeFetch, noWait).listSupplierInvoiceFiles('t', '17')).toEqual([{ fileId: 'f9', name: 'faktura.pdf' }]);
  });

  it('finds the invoice a supplier payment paid, or null when Fortnox has no such payment', async () => {
    let status = 200;
    const fakeFetch = (async () => status === 200
      ? new Response(JSON.stringify({ SupplierInvoicePayment: { Number: 5, InvoiceNumber: 17 } }), { status })
      : new Response('{}', { status })) as unknown as typeof fetch;
    const client = createFortnoxClient(fakeFetch, noWait);
    expect(await client.getSupplierPaymentInvoiceNumber('t', '5')).toBe('17');
    status = 404;
    expect(await client.getSupplierPaymentInvoiceNumber('t', '5')).toBeNull();
  });

  it('downloads a file with its content type, sniffing a PDF when Fortnox says octet-stream', async () => {
    let type = 'image/jpeg';
    const body = Buffer.from('%PDF-1.4 hello');
    const urls: string[] = [];
    const fakeFetch = (async (url: string) => { urls.push(url); return new Response(new Uint8Array(body), { status: 200, headers: { 'Content-Type': type } }); }) as typeof fetch;
    const client = createFortnoxClient(fakeFetch, noWait);
    expect(await client.downloadFile('t', 'f1')).toEqual({ data: body, contentType: 'image/jpeg' });
    type = 'application/octet-stream';
    expect((await client.downloadFile('t', 'f1')).contentType).toBe('application/pdf');
    expect(urls[0]).toBe('https://api.fortnox.se/3/archive/f1');
  });
});

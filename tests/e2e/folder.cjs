/* Stage 1 customer portal: daily files (CSV/Excel) matched by project number, shared folder, customer view and isolation. */
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const ExcelJS = require('exceljs');
const fs = require('fs');
const os = require('os');
const path = require('path');
const B = process.env.BASE_URL || 'http://localhost:3100';
const OUT = process.env.OUT || 'test-results';
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`); if (!ok) failures++; };
const sql = (q) => execFileSync('psql', [process.env.DATABASE_URL, '-Atc', q]).toString().trim();

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'intake-'));
  const today = new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);
  const [y, m, d] = today.split('-');
  fs.writeFileSync(path.join(dir, 'timesheet.csv'), `Job No,Date,Emp No,Name,Trade,Hrs\nPRJ-26-004,${d}/${m}/${y},RGS-9001,Test Worker One,Insulator,10\nPRJ-26-004,${today},RGS-9002,Test Worker Two,Scaffolder,9.5\nPRJ-99-999,${today},RGS-9003,Nobody,Helper,8\nPRJ-26-004,${today},RGS-9004,Too Long,Helper,30\n`);
  fs.writeFileSync(path.join(dir, 'work.csv'), `Project No,Date,Area,Qty,Notes\nPRJ-26-004,${today},IN-K1,12,Cladding from daily file\nPRJ-26-004,${today},ZZ-9,5,\n`);
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Materials');
  ws.addRow(['Project No', 'Date', 'Item', 'Qty', 'UOM', 'Status']); ws.addRow(['PRJ-26-004', new Date(today), 'Test mineral wool 75 mm', 55, 'm2', 'On site']);
  await wb.xlsx.writeFile(path.join(dir, 'materials.xlsx'));
  fs.writeFileSync(path.join(dir, 'contract.pdf'), execFileSync('npx', ['tsx', '-e', "process.stdout.write(require('./src/lib/sample-pdf').samplePdf('Karan contract amendment 2', ['Clause 7.2 payment terms amended']).toString('latin1'))"]), 'latin1');
  fs.writeFileSync(path.join(dir, 'fake.pdf'), 'MZ this is not a pdf');
  const karan = sql("select id from projects where ref = 'PRJ-26-004'");
  const installed0 = Number(sql("select installed_qty from project_areas pa join projects p on p.id = pa.project_id where p.ref = 'PRJ-26-004' and pa.code = 'IN-K1'"));

  const b = await chromium.launch();
  const errs = [];
  async function login(who) {
    const p = await (await b.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })).newPage();
    p.on('pageerror', (e) => errs.push(`${who} ${e.message}`));
    p.on('response', (r) => { if (r.status() >= 500) errs.push(`${who} ${r.status()} ${r.url()}`); });
    await p.goto(B + '/login'); await p.locator('button', { hasText: who }).first().click(); await p.waitForLoadState('networkidle');
    return p;
  }
  const flash = async (p) => ((await p.locator('[role=status]').first().textContent().catch(() => '')) || '').trim();
  const submit = async (p, loc) => { const u0 = p.url(); await loc.click(); await p.waitForURL((u) => u.toString() !== u0, { timeout: 60000 }); await p.waitForLoadState('networkidle'); };

  const ops = await login('Imran Qureshi');
  check((await ops.locator('nav a[href="/ops/command"]').count()) === 0 && (await ops.locator('nav a[href="/ops/intake"]').count()) >= 1, 'RGS menu: no internal command centre; Daily intake present');
  await ops.goto(B + '/ops/intake');
  const tpl = await ops.evaluate(async (b) => (await fetch(b + '/api/intake/template/timesheet')).text(), B);
  check(/^Project No,Date,Employee No/.test(tpl), 'timesheet template downloads');
  await ops.locator('input[name=files]').setInputFiles(['timesheet.csv', 'work.csv', 'materials.xlsx'].map((f) => path.join(dir, f)));
  await submit(ops, ops.locator('button:has-text("Read and apply")'));
  check(/4 row\(s\) applied, 3 need fixing from 3 file/.test(await flash(ops)), `daily files applied (${await flash(ops)})`);
  const rej = await ops.locator('[data-rejects]').allTextContents();
  check(rej.join(' ').includes('No project with number, job or PO "PRJ-99-999"') && rej.join(' ').includes('Hours must be between 0 and 24') && rej.join(' ').includes('Area "ZZ-9" is not in PRJ-26-004'), 'every rejected row says why');
  check(Number(sql("select installed_qty from project_areas pa join projects p on p.id = pa.project_id where p.ref = 'PRJ-26-004' and pa.code = 'IN-K1'")) === installed0 + 12, 'work-done row moved IN-K1 progress by 12');
  check(sql(`select count(*) from site_daily where project_id = '${karan}' and day = '${today}' and ref in ('RGS-9001','RGS-9002','Test mineral wool 75 mm')`) === '3', 'timesheet (DD/MM/YYYY and ISO dates) and Excel materials stored for today');
  await ops.screenshot({ path: `${OUT}/intake.png`, fullPage: true });

  // Share documents from the project's folder
  await ops.goto(`${B}/ops/projects/${karan}?tab=folder`);
  await ops.locator('[data-share-form] select[name=category]').selectOption('contract');
  await ops.locator('[data-share-form] input[name=title]').fill('Contract amendment 2');
  await ops.locator('[data-share-form] input[name=file]').setInputFiles(path.join(dir, 'contract.pdf'));
  await submit(ops, ops.locator('[data-share-form] button:has-text("Share")'));
  check(/Contract shared with the customer/.test(await flash(ops)), 'contract amendment shared');
  await ops.locator('[data-share-form] select[name=category]').selectOption('invoice');
  await ops.locator('[data-share-form] input[name=title]').fill('Internal cost check');
  await ops.locator('[data-share-form] input[name=file]').setInputFiles(path.join(dir, 'contract.pdf'));
  await ops.locator('[data-share-form] input[name=visible]').check();
  await submit(ops, ops.locator('[data-share-form] button:has-text("Share")'));
  check(/RGS only/.test(await flash(ops)), 'a file kept RGS-only');
  await ops.locator('[data-share-form] input[name=file]').setInputFiles(path.join(dir, 'fake.pdf'));
  await submit(ops, ops.locator('[data-share-form] button:has-text("Share")'));
  check(/Share PDF, Word, Excel, CSV or image files/.test(await flash(ops)), 'renamed non-PDF refused by content');

  // Customer view
  const moh = await login('Mohammed Al-Dossary');
  await moh.goto(`${B}/client/projects/${karan}?tab=folder`);
  const onsite = await moh.locator('[data-onsite=people]').textContent();
  check(/Test Worker One/.test(onsite) && /Test Worker Two/.test(onsite), 'customer sees today\'s people on site from the timesheet');
  check(/Test mineral wool 75 mm/.test(await moh.locator('[data-onsite=materials]').textContent()), 'customer sees materials on site from the Excel file');
  check((await moh.locator('[data-group=contract] a', { hasText: 'Contract amendment 2' }).count()) === 1 && (await moh.locator('[data-group=contract] [data-file=terms]').count()) === 1, 'contract and T&Cs in the shared folder');
  check((await moh.locator('[data-group=money] [data-file=invoice]').count()) >= 1 && (await moh.locator('[data-group=money] [data-file=delivery_note]').count()) >= 1, 'invoices and delivery notes in the folder');
  check((await moh.locator('a', { hasText: 'Internal cost check' }).count()) === 0, 'RGS-only file hidden from the customer');
  const href = await moh.locator('[data-group=contract] a', { hasText: 'Contract amendment 2' }).getAttribute('href');
  const dl = await moh.evaluate(async (u) => { const r = await fetch(u); return { s: r.status, t: r.headers.get('content-type'), head: (await r.text()).slice(0, 5) }; }, B + href);
  check(dl.s === 200 && dl.t === 'application/pdf' && dl.head === '%PDF-', 'customer downloads the contract PDF');
  const tHref = await moh.locator('[data-group=contract] [data-file=terms] a').first().getAttribute('href');
  const t = await moh.evaluate(async (u) => { const r = await fetch(u); return { s: r.status, head: (await r.text()).slice(0, 5) }; }, B + tHref);
  check(t.s === 200 && t.head === '%PDF-', 'sample T&Cs render as a PDF on download');
  await moh.goto(B + '/client/notifications');
  check(/(Contract document shared for|تمت مشاركة مستند العقد - )PRJ-26-004/.test(await moh.locator('body').textContent()), 'customer notified of new shared files');
  await moh.goto(`${B}/client/projects/${karan}?tab=folder`);
  await moh.screenshot({ path: `${OUT}/folder-client.png`, fullPage: true });

  const sadara = await login('Marco Rossi');
  const other = await sadara.evaluate(async (u) => (await fetch(u)).status, B + href);
  check(other === 404, 'another customer cannot download it');

  await b.close();
  if (errs.length) { console.log('ERRORS [', errs.join('\n'), ']'); failures++; }
  console.log(failures ? `${failures} failure(s)` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

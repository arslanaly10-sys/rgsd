/* Paper on site: a photographed timesheet is read, uncertain values are highlighted, corrected and applied with source OCR. */
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const B = process.env.BASE_URL || 'http://localhost:3100';
const OUT = process.env.OUT || 'test-results';
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`); if (!ok) failures++; };
const sql = (q) => execFileSync('psql', [process.env.DATABASE_URL, '-Atc', q]).toString().trim();

(async () => {
  const b = await chromium.launch();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-'));
  const today = new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);
  // A paper timesheet, photographed.
  const paper = await (await b.newContext({ viewport: { width: 900, height: 600 } })).newPage();
  await paper.setContent(`<body style="font:18px 'Comic Sans MS',cursive;background:#f4efe2;padding:30px"><h2>RGS DAILY TIMESHEET · PRJ-26-004 · ${today}</h2>
    <table border=1 cellpadding=8 style="border-collapse:collapse"><tr><th>Emp No</th><th>Name</th><th>Trade</th><th>Hours</th></tr>
    <tr><td>RGS-2007</td><td>Ramon Cruz</td><td>Insulator</td><td>10</td></tr><tr><td>RGS-2008</td><td>Naveen Kumar</td><td>Insulator</td><td>10</td></tr>
    <tr><td>RGS-2001</td><td>Abdullah Al-Harbi</td><td>Foreman</td><td>9</td></tr></table><p>Client supervisor: ________ (signed)</p></body>`);
  const img = path.join(dir, 'timesheet_PRJ-26-004.jpg');
  await paper.screenshot({ path: img, type: 'jpeg', quality: 70 });

  const errs = [];
  const ops = await (await b.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  ops.on('response', (r) => { if (r.status() >= 500) errs.push(`${r.status()} ${r.url()}`); });
  await ops.goto(B + '/login'); await ops.locator('button', { hasText: 'Imran Qureshi' }).first().click(); await ops.waitForLoadState('networkidle');
  await ops.goto(B + '/ops/paper');
  await ops.locator('[data-ocr-form] input[type=file]').setInputFiles(img);
  const u0 = ops.url(); await ops.locator('[data-ocr-form] button').click(); await ops.waitForURL((u) => u.toString() !== u0 && /\/ops\/paper\/[0-9a-f-]{36}/.test(u.toString()), { timeout: 120000 });
  const msg = (await ops.locator('[role=status]').first().textContent()) || '';
  check(/Read as timesheet/.test(msg), `scan read as a timesheet (${msg.slice(0, 90)})`);
  const low = await ops.locator('input[data-low="1"]').count();
  check(low >= 1, `${low} uncertain value(s) highlighted for checking`);
  check(await ops.locator('select[name=project]').inputValue() !== '', 'project matched from the number on the form');
  await ops.locator('input[name=date]').fill(today);
  // Correct every highlighted value from the paper.
  const fixes = { r1_hours: '10', r2_employee_no: 'RGS-2001' };
  for (const [n, v] of Object.entries(fixes)) await ops.locator(`input[name=${n}]`).fill(v);
  await ops.screenshot({ path: `${OUT}/ocr-review.png`, fullPage: true });
  const u1 = ops.url(); await ops.locator('button:has-text("Apply to project")').click(); await ops.waitForURL((u) => u.toString() !== u1);
  check(/3 row\(s\) applied to PRJ-26-004/.test(await ops.locator('[role=status]').first().textContent()), 'three corrected rows applied');
  check(sql(`select count(*) from site_daily sd join projects p on p.id = sd.project_id where p.ref = 'PRJ-26-004' and sd.day = '${today}' and sd.source = 'ocr' and sd.kind = 'timesheet' and sd.ref in ('RGS-2007','RGS-2008','RGS-2001')`) === '3', 'timesheet rows stored with source OCR');
  check(sql(`select hours from site_daily sd join projects p on p.id = sd.project_id where p.ref = 'PRJ-26-004' and sd.day = '${today}' and sd.ref = 'RGS-2008' and sd.kind = 'timesheet'`) === '10.00', 'corrected value (1O → 10) used, not the misread one');
  check(sql("select count(*) from project_files where title like 'Scanned timesheet%'") === '1', 'scan filed in the project shared folder');
  // A non-image is refused
  fs.writeFileSync(path.join(dir, 'x.jpg'), 'not an image');
  await ops.goto(B + '/ops/paper');
  await ops.locator('[data-ocr-form] input[type=file]').setInputFiles(path.join(dir, 'x.jpg'));
  const u2 = ops.url(); await ops.locator('[data-ocr-form] button').click(); await ops.waitForURL((u) => u.toString() !== u2);
  check(/Upload a photo/.test(await ops.locator('[role=status]').first().textContent()), 'fake image refused by content');
  await b.close();
  if (errs.length) { console.log('ERRORS [', errs.join('\n'), ']'); failures++; }
  console.log(failures ? `${failures} failure(s)` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

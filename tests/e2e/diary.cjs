/* Co-signed daily site diary: build from records, RGS signs, client disputes a line, RGS settles, client re-approves. */
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const B = process.env.BASE_URL || 'http://localhost:3100';
const OUT = process.env.OUT || 'test-results';
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`); if (!ok) failures++; };
const sql = (q) => execFileSync('psql', [process.env.DATABASE_URL, '-Atc', q]).toString().trim();

(async () => {
  const karan = sql("select id from projects where ref = 'PRJ-26-004'");
  const today = new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);
  const b = await chromium.launch();
  const errs = [];
  async function login(who) {
    const p = await (await b.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
    p.on('pageerror', (e) => errs.push(`${who} ${e.message}`));
    p.on('response', (r) => { if (r.status() >= 500) errs.push(`${who} ${r.status()} ${r.url()}`); });
    await p.goto(B + '/login'); await p.locator('button', { hasText: who }).first().click(); await p.waitForLoadState('networkidle');
    return p;
  }
  const flash = async (p) => ((await p.locator('[role=status]').first().textContent().catch(() => '')) || '').trim();
  const submit = async (p, loc) => { const u0 = p.url(); await loc.click(); await p.waitForURL((u) => u.toString() !== u0, { timeout: 60000 }); await p.waitForLoadState('networkidle'); };
  const ops = await login('Imran Qureshi');
  const moh = await login('Mohammed Al-Dossary');
  const diaryUrl = (area, day) => `${B}/${area}/projects/${karan}?tab=diary${day ? `&day=${day}` : ''}`;

  // Yesterday: disputed by the client because the gate log disagrees with the timesheet
  await ops.goto(diaryUrl('ops'));
  const yesterday = sql(`select day::text from site_diaries where project_id = '${karan}' and status = 'disputed'`);
  await ops.goto(diaryUrl('ops', yesterday));
  check((await ops.locator('[data-gate=mismatch]').count()) >= 1, 'timesheet vs gate mismatch flagged on yesterday\'s diary');
  check((await ops.locator('[data-line=disputed]').count()) === 1 && /Gate log shows/.test(await ops.locator('[data-line=disputed]').textContent()), 'client\'s dispute and reason shown to RGS');

  // Today: build, add a delay, sign and send
  await submit(ops, ops.locator('form:has(input[name=day]) button'));
  check(/built from the day's records/.test(await flash(ops)), 'today\'s diary built from timesheets, materials and deliveries');
  await ops.goto(diaryUrl('ops', today));
  check((await ops.locator('[data-section=manpower] li').count()) >= 3 && (await ops.locator('[data-section=materials] li').count()) >= 1, 'manpower and materials lines present');
  await moh.goto(diaryUrl('client'));
  check((await moh.locator(`[data-day="${today}"]`).count()) === 0, 'client cannot see the draft');
  await ops.locator('select[name=cause]').selectOption('weather');
  await ops.locator('input[name=text]').fill('High wind stopped work above 20 m for two hours');
  await ops.locator('input[name=hours]').first().fill('2');
  await submit(ops, ops.locator('button:has-text("Add delay")'));
  check((await ops.locator('[data-section=delays] li', { hasText: 'High wind' }).count()) === 1, 'weather delay added with its cause');
  await ops.locator('input[name=weather]').fill('31 °C, wind 24 kn');
  await submit(ops, ops.locator('[data-submit-diary]'));
  check(/sent to the client/.test(await flash(ops)), 'RGS signs and sends');

  // Client disputes one line and signs
  await moh.goto(diaryUrl('client', today));
  check((await moh.locator('[data-diary-status=submitted]').count()) === 1, 'client sees the diary waiting for approval');
  const first = moh.locator('[data-section=manpower] li').first();
  await first.locator('input[type=checkbox]').check();
  await first.locator('input[data-dispute-reason]').fill('Not on site today, absent per our gate');
  await submit(moh, moh.locator('[data-sign-diary]'));
  check(sql(`select status from site_diaries where project_id = '${karan}' and day = '${today}'`) === 'disputed', 'client signs with one disputed line');
  check(sql(`select count(*) from diary_lines l join site_diaries d on d.id = l.diary_id where d.project_id = '${karan}' and d.day = '${today}' and l.status = 'approved'`) !== '0', 'all other lines approved');

  // RGS settles; client re-approves
  await ops.goto(diaryUrl('ops', today));
  const r = ops.locator('[data-resolve]').first();
  await r.locator('input[name=resolution]').fill('Confirmed absent; hours removed');
  await r.locator('input[name=hours]').fill('0');
  await submit(ops, r.locator('button:has-text("Settle")'));
  check(/All disputes settled/.test(await flash(ops)), 'RGS settles the line; diary goes back to the client');
  await moh.goto(diaryUrl('client', today));
  await submit(moh, moh.locator('[data-sign-diary]'));
  check(sql(`select status from site_diaries where project_id = '${karan}' and day = '${today}'`) === 'approved', 'client re-approves: diary approved by both');
  check(sql(`select hours from diary_lines l join site_diaries d on d.id = l.diary_id where d.project_id = '${karan}' and d.day = '${today}' and l.status = 'approved' and l.resolution is not null`) === '0.00', 'settled hours carried into the approved diary');
  await moh.screenshot({ path: `${OUT}/diary-client.png`, fullPage: true });

  // A viewer cannot sign
  const reem = await login('Reem Al-Saleh');
  await reem.goto(diaryUrl('client', today));
  check((await reem.locator('[data-sign-diary]').count()) === 0, 'view-only executive cannot sign');

  await b.close();
  if (errs.length) { console.log('ERRORS [', errs.join('\n'), ']'); failures++; }
  console.log(failures ? `${failures} failure(s)` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

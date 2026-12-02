/* Badge + PIN worker kiosk on a shared site device: sign-in, lockout, PIN rules, agree/query hours, diary shows the answers. */
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const B = process.env.BASE_URL || 'http://localhost:3100';
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`); if (!ok) failures++; };
const sql = (q) => execFileSync('psql', [process.env.DATABASE_URL, '-Atc', q]).toString().trim();

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const login = async (name) => {
    const p = await (await b.newContext({ viewport: { width: 420, height: 900 } })).newPage();
    p.on('response', (r) => { if (r.status() >= 500) errs.push(`${name} ${r.status()} ${r.url()}`); });
    await p.goto(B + '/login'); await p.locator('button', { hasText: name }).first().click(); await p.waitForLoadState('networkidle');
    return p;
  };
  const flash = async (p) => (await p.locator('[data-flash]').first().textContent()) ?? '';
  const signIn = async (p, badge, pin) => {
    await p.goto(B + '/field/kiosk');
    await p.fill('input[name=badge] >> nth=0', badge); await p.fill('input[name=pin] >> nth=0', pin);
    await p.locator('button', { hasText: 'Sign in' }).click(); await p.waitForURL(/msg=/);
  };

  const sup = await login('Mohammad Aslam');
  await sup.goto(B + '/field');
  check(await sup.locator('a[href="/field/kiosk"]').count() === 1, 'field app links to the worker kiosk');

  check(!sql("select pin_hash from workers where badge_uid = 'BDG-1009'").includes('4826'), 'PIN stored only as a hash');
  await signIn(sup, 'bdg-1009', '1111');
  check(/Wrong PIN. 4 tries left/.test(await flash(sup)), 'wrong PIN counted');
  for (let i = 0; i < 4; i++) await signIn(sup, 'BDG-1009', '1111');
  check(/locked/.test(await flash(sup)), 'five wrong PINs lock the badge');
  await signIn(sup, 'BDG-1009', '4826');
  check(/locked/.test(await flash(sup)), 'locked badge refuses even the right PIN');

  // Supervisor resets the PIN with the worker present; weak PINs refused.
  const setPin = async (badge, pin) => {
    await sup.goto(B + '/field/kiosk'); await sup.locator('summary', { hasText: 'Supervisor' }).click();
    await sup.fill('input[aria-label=Badge]', badge); await sup.fill('input[aria-label="New PIN"]', pin);
    await sup.locator('button', { hasText: 'Set PIN' }).click(); await sup.waitForURL(/msg=/);
  };
  await setPin('BDG-1009', '1234');
  check(/run like 1234/.test(await flash(sup)), 'weak PIN refused');
  await setPin('BDG-1009', '5071');
  check(/PIN set for/.test(await flash(sup)), 'supervisor resets the PIN, which clears the lock');

  await signIn(sup, 'BDG-1009', '5071');
  check(await sup.locator('[data-kiosk-worker="RGS-1009"]').count() === 1, 'worker signs in with badge + PIN');
  const days = await sup.locator('[data-kiosk-day]').count();
  check(days >= 3, `worker sees their own hours (${days} days)`);
  const proj = sql("select id from projects where ref = 'PRJ-26-001'");
  const day = await sup.locator('[data-agree]').first().getAttribute('data-agree');
  await sup.locator(`[data-agree="${day}"]`).first().click();
  await sup.waitForURL(/confirmed/);
  check(/hours are confirmed/.test(await flash(sup)), 'worker agrees with the hours');
  check(sql(`select response from worker_acknowledgements a join workers w on w.id = a.worker_id where w.badge_uid = 'BDG-1009' and a.day = '${day}'`) === 'agree', 'agreement recorded');
  const day2 = await sup.locator('[data-query]').last().getAttribute('data-query');
  await sup.locator(`[data-kiosk-day="${day2}"] summary`).first().click();
  await sup.fill(`[data-query-note="${day2}"]`, 'I worked 11 hours, stayed for the permit close-out');
  await sup.locator(`[data-query="${day2}"]`).first().click(); await sup.waitForURL(/supervisor/);
  check(/sent to the supervisor/.test(await flash(sup)), 'worker queries another day');
  check(Number(sql("select count(*) from notifications where role = 'site_supervisor' and title like '%queried%11 hours%'")) >= 1, 'supervisor notified of the query');
  await sup.locator('[data-kiosk-done]').click(); await sup.waitForURL(/Next/);
  check(await sup.locator('[data-kiosk-worker]').count() === 0 && /Next worker/.test(await flash(sup)), 'Done signs the worker out');

  // The kiosk session belongs to this device's supervisor; another staff login can't reuse it.
  const other = await login('Mariam Al-Shehri');
  await other.goto(B + '/field/kiosk');
  check(await other.locator('[data-kiosk-worker]').count() === 0, 'worker session does not leak to another login');

  // The diary shows each worker's answer, to RGS and to the client.
  const seeded = sql("select a.day from worker_acknowledgements a join projects p on p.id = a.project_id where p.ref = 'PRJ-26-001' and a.response = 'query' and a.device = 'site kiosk' order by a.day limit 1");
  await sup.goto(`${B}/ops/projects/${proj}?tab=diary&day=${seeded}`);
  check(await sup.locator('[data-worker-ack=agree]').count() >= 1 && await sup.locator('[data-worker-ack=query]').count() >= 1, 'diary shows worker agreed / queried');
  const cli = await login('Faris Al-Ghamdi');
  await cli.goto(`${B}/client/projects/${proj}?tab=diary&day=${seeded}`);
  check(await cli.locator('[data-worker-ack]').count() >= 1, 'client sees worker confirmations on the diary');

  if (errs.length) { console.log('ERRORS', errs); failures++; }
  await b.close();
  console.log(failures ? `${failures} failure(s)` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})();

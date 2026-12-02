import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const BASE = process.env.E2E_BASE_URL || 'http://localhost:8080';
const PASSWORD = process.env.E2E_PASSWORD || 'ProjectFlow@26';
const BROWSER_PATH = process.env.TEST_BROWSER_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const results = [];
const startTime = Date.now();

function randLetters(n) {
  let out = '';
  for (let i = 0; i < n; i++) out += String.fromCharCode(65 + Math.floor(Math.random() * 26));
  return out;
}

function addDays(isoDate, days) {
  const d = new Date(isoDate + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function currentMonday() {
  const d = new Date();
  const day = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  return addDays(day, -((d.getDay() + 6) % 7));
}

async function step(id, name, actor, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    const ms = Date.now() - t0;
    results.push({ id, name, actor, status: 'PASS', ms, detail: detail || '' });
    console.log(`✅ [${id}] ${name} (${ms}ms)${detail ? ' — ' + detail : ''}`);
  } catch (err) {
    const ms = Date.now() - t0;
    results.push({ id, name, actor, status: 'FAIL', ms, detail: err.message });
    console.error(`❌ [${id}] ${name} (${ms}ms) — ${err.message}`);
    throw err;
  }
}

async function signIn(page, username, password, expectedName) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  const userField = page.getByLabel('Username', { exact: true });
  await userField.waitFor({ state: 'visible', timeout: 15000 });
  await userField.fill(username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in →', exact: true }).click();
  await page.locator('aside').waitFor({ state: 'visible', timeout: 15000 });
  await page.locator('.welcome-greeting').getByText(expectedName).waitFor({ state: 'visible', timeout: 10000 });
}

async function navTo(page, groupLabel, itemName) {
  const navBtn = page.getByRole('button', { name: itemName, exact: true });
  if (!(await navBtn.isVisible())) {
    await page.locator('.navgrouphead').filter({ hasText: groupLabel.toUpperCase() }).click();
    await navBtn.waitFor({ state: 'visible', timeout: 5000 });
  }
  await navBtn.click();
}

async function findCleanWeeksBack() {
  const loginRes = async (username) => {
    const r = await fetch(BASE + '/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password: PASSWORD }),
    });
    const cookie = r.headers.get('set-cookie')?.split(';')[0] || '';
    const subs = await fetch(BASE + '/api/v1/timesheets', { headers: { cookie } }).then(x => x.json());
    return subs.map(s => s.week_start);
  };
  const used = new Set([...(await loginRes('manish')), ...(await loginRes('aditya'))]);
  const thisMon = currentMonday();
  let weeksBack = 1;
  let candidate = addDays(thisMon, -7);
  while (used.has(candidate)) {
    weeksBack++;
    candidate = addDays(thisMon, -7 * weeksBack);
  }
  return { weeksBack, weekStart: candidate, weekEnd: addDays(candidate, 6) };
}

async function main() {
  console.log(`\n🌐 Starting E2E Browser UI Flow against ${BASE}\n`);
  const { weeksBack, weekStart, weekEnd } = await findCleanWeeksBack();
  const suffix = randLetters(4);
  const clientName = `E2E UI Client ${suffix}`;
  const projectKey = 'U' + randLetters(5);
  const projectName = `E2E UI Project ${suffix}`;
  const manishTask = `UI Task Manish ${suffix}`;
  const adityaTask = `UI Task Aditya ${suffix}`;

  const browser = await chromium.launch({
    headless: true,
    executablePath: BROWSER_PATH,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  const consoleErrors = [];
  const ctxRohit = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxGagan = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxManish = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxAditya = await browser.newContext({ viewport: { width: 1440, height: 900 } });

  const pRohit = await ctxRohit.newPage();
  const pGagan = await ctxGagan.newPage();
  const pManish = await ctxManish.newPage();
  const pAditya = await ctxAditya.newPage();
  for (const p of [pRohit, pGagan, pManish, pAditya]) {
    p.on('pageerror', e => consoleErrors.push(e.message));
  }

  try {
    // 1. RM Rohit signs in & creates Client
    await step('UI-01', 'Rohit (RM) signs in & verifies Welcome Back banner + creates Client', 'Rohit Jain (RM)', async () => {
      await signIn(pRohit, 'rohit', PASSWORD, 'Rohit Jain');
      const roleBadge = await pRohit.locator('.welcome-role').innerText();
      assert.equal(roleBadge.trim().toUpperCase(), 'ADMINISTRATOR');

      await navTo(pRohit, 'Delivery', 'Clients');
      await pRohit.getByRole('button', { name: /New client/ }).click();
      await pRohit.getByLabel('Client name', { exact: true }).fill(clientName);
      await pRohit.getByRole('button', { name: 'Create client', exact: true }).click();
      await pRohit.locator('main').getByText(clientName, { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
      return `Created client "${clientName}" via UI`;
    });

    // 2. RM Rohit creates Private Project
    await step('UI-02', 'Rohit (RM) creates private project linked to new client', 'Rohit Jain (RM)', async () => {
      await navTo(pRohit, 'Delivery', 'Projects');
      await pRohit.getByRole('button', { name: /New project/ }).click();
      const dlg = pRohit.getByRole('dialog');
      await dlg.getByLabel('Client', { exact: true }).selectOption({ label: clientName });
      await dlg.getByLabel('Project name', { exact: true }).fill(projectName);
      await dlg.locator('select[name="visibility"]').selectOption('private');
      await dlg.getByLabel('Project key', { exact: true }).fill(projectKey);
      await dlg.getByRole('button', { name: 'Create project', exact: true }).click();
      await pRohit.locator('.projectrow').filter({ hasText: projectName }).waitFor({ state: 'visible', timeout: 10000 });
      return `Created private project ${projectKey} ("${projectName}")`;
    });

    // 3. RM Rohit opens Project Plan -> Open Board & assigns Manish, Aditya, Gagandeep using Assign Users modal
    await step('UI-03', 'Rohit opens Project Plan -> Board & assigns Manish, Aditya, Gagandeep via Assign Users modal', 'Rohit Jain (RM)', async () => {
      await pRohit.locator('.projectrow').filter({ hasText: projectName }).click();
      await pRohit.getByRole('button', { name: 'Open Board →', exact: true }).click();
      await pRohit.locator('.toolbar-assign-btn').waitFor({ state: 'visible', timeout: 10000 });
      await pRohit.locator('.toolbar-assign-btn').click();

      const dlg = pRohit.getByRole('dialog');
      await dlg.locator('.assign-member-list').waitFor({ state: 'visible', timeout: 10000 });
      for (const memberName of ['Manish', 'Aditya', 'Gagandeep Singh Walia']) {
        const row = dlg.locator('.assign-member-row').filter({ hasText: memberName });
        await row.waitFor({ state: 'visible', timeout: 5000 });
        const isSelected = await row.evaluate(el => el.classList.contains('selected'));
        if (!isSelected) await row.click();
      }
      await dlg.getByRole('button', { name: 'Apply changes', exact: true }).click();
      await pRohit.locator('.react-toast').filter({ hasText: 'updated for ' + projectName }).waitFor({ state: 'visible', timeout: 10000 });
      return `Assigned Manish, Aditya, Gagandeep to ${projectName}`;
    });

    // 4. RM Rohit creates tasks on Board for Manish & Aditya
    await step('UI-04', 'Rohit creates tasks on project Board for Manish and Aditya', 'Rohit Jain (RM)', async () => {
      for (const [title, assignee] of [[manishTask, 'Manish'], [adityaTask, 'Aditya']]) {
        await pRohit.getByRole('button', { name: /Create issue/ }).click();
        const dlg = pRohit.getByRole('dialog');
        await dlg.getByLabel('Issue title', { exact: true }).fill(title);
        await dlg.locator('select[name="assignee"]').selectOption({ label: assignee });
        await dlg.getByRole('button', { name: 'Create issue', exact: true }).click();
        await pRohit.locator('.issuecard').filter({ hasText: title }).waitFor({ state: 'visible', timeout: 10000 });
      }
      return `Created tasks "${manishTask}" (Manish) and "${adityaTask}" (Aditya)`;
    });

    // 5. Developer Manish signs in, fills Timesheet & submits
    await step('UI-05', `Manish (Developer) fills & submits timesheet for week ${weekStart}`, 'Manish (Developer)', async () => {
      await signIn(pManish, 'manish', PASSWORD, 'Manish');
      await navTo(pManish, 'People', 'Timesheets');
      await pManish.locator('.ts-header').waitFor({ state: 'visible', timeout: 10000 });
      for (let i = 0; i < weeksBack; i++) {
        await pManish.getByRole('button', { name: '‹ Prev', exact: true }).click();
      }
      await pManish.getByRole('status').filter({ hasText: /All changes saved|Unsaved/ }).waitFor({ state: 'visible', timeout: 10000 });

      await pManish.getByRole('button', { name: /Add Row/ }).click();
      await pManish.getByLabel('Client', { exact: true }).selectOption({ label: clientName });
      await pManish.getByLabel('Project', { exact: true }).selectOption(projectKey);
      const mTaskOpt = await pManish.getByLabel('Task', { exact: true }).locator('option').filter({ hasText: manishTask }).getAttribute('value');
      await pManish.getByLabel('Task', { exact: true }).selectOption(mTaskOpt);
      await pManish.getByRole('button', { name: 'Add task', exact: true }).click();

      const mon = pManish.getByLabel(`${manishTask} ${weekStart} hours`, { exact: true });
      const tue = pManish.getByLabel(`${manishTask} ${addDays(weekStart, 1)} hours`, { exact: true });
      await mon.waitFor({ state: 'visible', timeout: 5000 });
      await mon.fill('8.00');
      await tue.fill('8.00');

      await pManish.getByRole('button', { name: `Note for ${manishTask} ${weekStart}`, exact: true }).click();
      await pManish.getByLabel('Cell note', { exact: true }).fill('Browser E2E work entry');
      await pManish.getByRole('button', { name: 'Save note', exact: true }).click();

      await pManish.getByRole('button', { name: 'Save changes', exact: true }).click();
      await pManish.getByRole('status').filter({ hasText: 'All changes saved' }).waitFor({ state: 'visible', timeout: 10000 });

      await pManish.getByRole('button', { name: 'Submit this week', exact: true }).click();
      await pManish.locator('.ts-status').filter({ hasText: 'Submitted — Waiting for approval' }).waitFor({ state: 'visible', timeout: 10000 });
      await pManish.locator('.ts-status-submitted').filter({ hasText: 'Waiting for approval' }).first().waitFor({ state: 'visible', timeout: 10000 });
      assert(await mon.isDisabled(), 'Timesheet cell should be disabled after submit');
      return `Manish submitted 16.00h; status shows "Submitted — Waiting for approval"`;
    });

    // 6. Developer Aditya signs in, fills Timesheet & submits
    await step('UI-06', `Aditya (Developer) fills & submits timesheet for week ${weekStart}`, 'Aditya (Developer)', async () => {
      await signIn(pAditya, 'aditya', PASSWORD, 'Aditya');
      await navTo(pAditya, 'People', 'Timesheets');
      await pAditya.locator('.ts-header').waitFor({ state: 'visible', timeout: 10000 });
      for (let i = 0; i < weeksBack; i++) {
        await pAditya.getByRole('button', { name: '‹ Prev', exact: true }).click();
      }
      await pAditya.getByRole('status').filter({ hasText: /All changes saved|Unsaved/ }).waitFor({ state: 'visible', timeout: 10000 });

      await pAditya.getByRole('button', { name: /Add Row/ }).click();
      await pAditya.getByLabel('Client', { exact: true }).selectOption({ label: clientName });
      await pAditya.getByLabel('Project', { exact: true }).selectOption(projectKey);
      const aTaskOpt = await pAditya.getByLabel('Task', { exact: true }).locator('option').filter({ hasText: adityaTask }).getAttribute('value');
      await pAditya.getByLabel('Task', { exact: true }).selectOption(aTaskOpt);
      await pAditya.getByRole('button', { name: 'Add task', exact: true }).click();

      const mon = pAditya.getByLabel(`${adityaTask} ${weekStart} hours`, { exact: true });
      await mon.waitFor({ state: 'visible', timeout: 5000 });
      await mon.fill('7.50');

      await pAditya.getByRole('button', { name: 'Save changes', exact: true }).click();
      await pAditya.getByRole('status').filter({ hasText: 'All changes saved' }).waitFor({ state: 'visible', timeout: 10000 });

      await pAditya.getByRole('button', { name: 'Submit this week', exact: true }).click();
      await pAditya.locator('.ts-status').filter({ hasText: 'Submitted — Waiting for approval' }).waitFor({ state: 'visible', timeout: 10000 });
      assert(await mon.isDisabled(), 'Aditya timesheet cell should be disabled after submit');
      return `Aditya submitted 7.50h; status shows "Submitted — Waiting for approval"`;
    });

    // 7. RM Gagandeep returns Manish's timesheet for changes & approves Aditya's
    await step('UI-07', 'Gagandeep (RM) returns Manish timesheet with notes & approves Aditya timesheet', 'Gagandeep Singh Walia (RM)', async () => {
      await signIn(pGagan, 'gagandeep', PASSWORD, 'Gagandeep Singh Walia');
      await navTo(pGagan, 'People', 'Timesheets');
      const queue = pGagan.getByRole('region', { name: 'Timesheet approval queue' });
      await queue.waitFor({ state: 'visible', timeout: 10000 });

      // Return Manish
      const mRow = queue.locator('.resource').filter({ hasText: 'Manish' }).filter({ hasText: weekStart });
      await mRow.waitFor({ state: 'visible', timeout: 10000 });
      await mRow.getByRole('button', { name: 'Review timesheet', exact: true }).click();
      await queue.getByText('Browser E2E work entry', { exact: true }).waitFor({ state: 'visible', timeout: 5000 });
      await queue.getByLabel('Reviewer notes', { exact: true }).fill('Please log Wednesday hours too');
      await queue.getByRole('button', { name: 'Return for changes', exact: true }).click();
      await mRow.waitFor({ state: 'detached', timeout: 10000 });

      // Approve Aditya
      const aRow = queue.locator('.resource').filter({ hasText: 'Aditya' }).filter({ hasText: weekStart });
      await aRow.waitFor({ state: 'visible', timeout: 10000 });
      await aRow.getByRole('button', { name: 'Review timesheet', exact: true }).click();
      await queue.getByLabel('Reviewer notes', { exact: true }).fill('Looks good, approved!');
      await queue.getByRole('button', { name: 'Approve timesheet', exact: true }).click();
      await aRow.waitFor({ state: 'detached', timeout: 10000 });
      return `Returned Manish (${weekStart}) & approved Aditya (${weekStart})`;
    });

    // 8. Manish sees returned notes, adds Wednesday hours & resubmits
    await step('UI-08', 'Manish updates returned timesheet (+4h Wed) and resubmits', 'Manish (Developer)', async () => {
      await pManish.reload({ waitUntil: 'domcontentloaded' });
      await navTo(pManish, 'People', 'Timesheets');
      for (let i = 0; i < weeksBack; i++) {
        await pManish.getByRole('button', { name: '‹ Prev', exact: true }).click();
      }
      await pManish.locator('.ts-status').filter({ hasText: 'Returned for changes' }).waitFor({ state: 'visible', timeout: 10000 });
      await pManish.getByText('Reviewer notes: Please log Wednesday hours too').waitFor({ state: 'visible', timeout: 5000 });

      const wed = pManish.getByLabel(`${manishTask} ${addDays(weekStart, 2)} hours`, { exact: true });
      assert(await wed.isEnabled(), 'Returned week should be editable again');
      await wed.fill('4.00');
      await pManish.getByRole('button', { name: 'Save changes', exact: true }).click();
      await pManish.getByRole('status').filter({ hasText: 'All changes saved' }).waitFor({ state: 'visible', timeout: 10000 });

      await pManish.getByRole('button', { name: 'Submit this week', exact: true }).click();
      await pManish.locator('.ts-status').filter({ hasText: 'Submitted — Waiting for approval' }).waitFor({ state: 'visible', timeout: 10000 });
      return `Manish added 4.00h (20.00h total) and resubmitted`;
    });

    // 9. RM Rohit approves Manish's resubmitted timesheet in UI
    await step('UI-09', 'Rohit (RM) approves Manish resubmitted timesheet in approval queue', 'Rohit Jain (RM)', async () => {
      await navTo(pRohit, 'People', 'Timesheets');
      const queue = pRohit.getByRole('region', { name: 'Timesheet approval queue' });
      await queue.waitFor({ state: 'visible', timeout: 10000 });
      await queue.getByRole('button', { name: 'Refresh queue', exact: true }).click();
      const mRow = queue.locator('.resource').filter({ hasText: 'Manish' }).filter({ hasText: weekStart });
      await mRow.waitFor({ state: 'visible', timeout: 10000 });
      await mRow.getByRole('button', { name: 'Review timesheet', exact: true }).click();
      await queue.getByLabel('Reviewer notes', { exact: true }).fill('Approved by Rohit');
      await queue.getByRole('button', { name: 'Approve timesheet', exact: true }).click();
      await mRow.waitFor({ state: 'detached', timeout: 10000 });
      return `Rohit approved Manish (${weekStart}, 20.00h)`;
    });

    // 10. Both Manish & Aditya verify Approved state, green banner & Bell Notification
    await step('UI-10', 'Manish & Aditya verify Approved status, green banner & Notification Bell message', 'Manish & Aditya', async () => {
      for (const [label, p] of [['Manish', pManish], ['Aditya', pAditya]]) {
        await p.reload({ waitUntil: 'domcontentloaded' });
        await navTo(p, 'People', 'Timesheets');
        for (let i = 0; i < weeksBack; i++) {
          await p.getByRole('button', { name: '‹ Prev', exact: true }).click();
        }
        await p.locator('.ts-status').filter({ hasText: 'Approved' }).waitFor({ state: 'visible', timeout: 10000 });
        await p.locator('.ts-approval-notif').filter({ hasText: 'Timesheet approved!' }).first().waitFor({ state: 'visible', timeout: 10000 });

        // Open Notification Bell in top navbar
        await p.getByRole('button', { name: 'Your notifications', exact: true }).click();
        const dlg = p.getByRole('dialog');
        await dlg.getByText('Timesheet approved', { exact: true }).first().waitFor({ state: 'visible', timeout: 10000 });
        await dlg.getByText(new RegExp(`${weekStart}.*${weekEnd}.*has been approved`)).first().waitFor({ state: 'visible', timeout: 10000 });
        await dlg.getByRole('button', { name: 'Close dialog', exact: true }).click();
      }
      assert.equal(consoleErrors.length, 0, 'Unexpected page errors: ' + consoleErrors.join('; '));
      return `Verified Approved status, green banner & Bell Notification for both developers (0 browser errors)`;
    });

    const totalMs = Date.now() - startTime;
    console.log(`\n🎉 ALL ${results.length} BROWSER UI E2E TESTS PASSED in ${(totalMs / 1000).toFixed(2)}s!\n`);
    console.log('SUMMARY_JSON:' + JSON.stringify({ suite: 'Browser UI E2E Flow', base: BASE, weekStart, weekEnd, clientName, projectKey, projectName, results, totalMs, consoleErrors }));
  } finally {
    await browser.close();
  }
}

main().catch(err => {
  console.error('\n💥 Browser UI E2E Flow failed:', err);
  console.log('SUMMARY_JSON:' + JSON.stringify({ suite: 'Browser UI E2E Flow', base: BASE, results, error: err.message }));
  process.exit(1);
});

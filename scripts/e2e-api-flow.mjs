import assert from 'node:assert/strict';

const BASE = process.env.E2E_BASE_URL || 'http://localhost:8080';
const PASSWORD = process.env.E2E_PASSWORD || 'ProjectFlow@26';

const USERS = {
  rohit: { username: 'rohit', role: 'admin', label: 'Rohit Jain (RM)' },
  gagandeep: { username: 'gagandeep', role: 'admin', label: 'Gagandeep Singh Walia (RM)' },
  manish: { username: 'manish', role: 'member', label: 'Manish (Developer)' },
  aditya: { username: 'aditya', role: 'member', label: 'Aditya (Developer)' },
};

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

async function call(path, method = 'GET', body = undefined, cookie = '', expected = 200) {
  const isJson = body !== undefined;
  const res = await fetch(BASE + '/api/v1' + path, {
    method,
    headers: {
      ...(isJson ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: isJson ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  assert.equal(res.status, expected, `${method} ${path} expected ${expected}, got ${res.status}: ${text}`);
  const setCookie = res.headers.get('set-cookie')?.split(';')[0] || '';
  return { status: res.status, body: parsed, cookie: setCookie };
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

async function main() {
  console.log(`\n🚀 Starting E2E API Flow against ${BASE}\n`);
  const sessions = {};

  // 1. Authenticate all 4 users
  await step('API-01', 'Authenticate all 4 users (2 RMs + 2 Developers)', 'All Users', async () => {
    for (const [key, info] of Object.entries(USERS)) {
      const r = await call('/auth/login', 'POST', { username: info.username, password: PASSWORD }, '', 200);
      assert(r.cookie, `Missing session cookie for ${info.username}`);
      assert.equal(r.body.username, info.username);
      assert.equal(r.body.role, info.role);
      sessions[key] = { ...r.body, cookie: r.cookie };
    }
    return `Signed in: rohit(id=${sessions.rohit.id}), gagandeep(id=${sessions.gagandeep.id}), manish(id=${sessions.manish.id}), aditya(id=${sessions.aditya.id})`;
  });

  // Find a clean Monday week unused by both manish and aditya
  let testWeek = '2026-10-05';
  await step('API-02', 'Locate clean unsubmitted Monday week for developers', 'System', async () => {
    const mSubs = (await call('/timesheets', 'GET', undefined, sessions.manish.cookie)).body;
    const aSubs = (await call('/timesheets', 'GET', undefined, sessions.aditya.cookie)).body;
    const used = new Set([...mSubs.map(s => s.week_start), ...aSubs.map(s => s.week_start)]);
    let candidate = '2026-10-05';
    while (used.has(candidate)) candidate = addDays(candidate, -7);
    testWeek = candidate;
    return `Selected clean week: ${testWeek} to ${addDays(testWeek, 6)}`;
  });

  // 2. Client creation & RBAC
  let client;
  const suffix = randLetters(4);
  const clientName = `E2E API Client ${suffix}`;
  await step('API-03', 'Verify developer cannot create client (403) & RM creates client', 'Manish / Rohit', async () => {
    await call('/clients', 'POST', { name: 'Unauthorized Client' }, sessions.manish.cookie, 403);
    const created = await call('/clients', 'POST', { name: clientName }, sessions.rohit.cookie, 201);
    client = created.body;
    assert(client.id > 0);
    return `Client "${clientName}" created (id=${client.id})`;
  });

  // 3. Project creation & visibility
  const projectKey = 'E' + randLetters(5);
  const projectName = `E2E API Project ${suffix}`;
  await step('API-04', 'Verify developer cannot create project (403) & RM creates private project', 'Aditya / Rohit', async () => {
    await call('/projects', 'POST', { id: 'UNAUTH', name: 'Blocked', clientId: client.id, visibility: 'private' }, sessions.aditya.cookie, 403);
    await call('/projects', 'POST', {
      id: projectKey,
      name: projectName,
      clientId: client.id,
      visibility: 'private',
      description: 'End-to-end automated API test project',
      template: 'Kanban Software Development',
    }, sessions.rohit.cookie, 201);

    // Private project should NOT be visible to unassigned developer
    const mStateBefore = (await call('/state', 'GET', undefined, sessions.manish.cookie)).body;
    assert(!mStateBefore.projects.some(p => p.id === projectKey), 'Private project leaked before assignment');
    return `Private project ${projectKey} ("${projectName}") created`;
  });

  // 4. Assign users (manish, aditya, gagandeep) to the project
  await step('API-05', 'RM assigns developers (Manish, Aditya) & co-RM (Gagandeep) to project', 'Rohit -> Project Members', async () => {
    await call(`/projects/${projectKey}/members/${sessions.manish.id}`, 'PUT', { role: 'member' }, sessions.rohit.cookie, 200);
    await call(`/projects/${projectKey}/members/${sessions.aditya.id}`, 'PUT', { role: 'member' }, sessions.rohit.cookie, 200);
    await call(`/projects/${projectKey}/members/${sessions.gagandeep.id}`, 'PUT', { role: 'manager' }, sessions.rohit.cookie, 200);

    const membersRes = await call(`/projects/${projectKey}/members`, 'GET', undefined, sessions.rohit.cookie, 200);
    const ids = membersRes.body.map(m => m.id);
    assert(ids.includes(sessions.manish.id), 'Manish missing from project members');
    assert(ids.includes(sessions.aditya.id), 'Aditya missing from project members');
    assert(ids.includes(sessions.gagandeep.id), 'Gagandeep missing from project members');

    const mStateAfter = (await call('/state', 'GET', undefined, sessions.manish.cookie)).body;
    const aStateAfter = (await call('/state', 'GET', undefined, sessions.aditya.cookie)).body;
    assert(mStateAfter.projects.some(p => p.id === projectKey), 'Manish still cannot see assigned project');
    assert(aStateAfter.projects.some(p => p.id === projectKey), 'Aditya still cannot see assigned project');
    return `Assigned ${ids.length} members to ${projectKey}`;
  });

  // 5. Create issues for Manish and Aditya
  let manishIssueId, adityaIssueId;
  await step('API-06', 'RM creates and assigns tasks to Manish and Aditya', 'Gagandeep', async () => {
    manishIssueId = (await call('/issues', 'POST', {
      project: projectKey,
      title: 'Implement API Auth Module',
      description: 'Developer task for Manish',
      type: 'Task',
      priority: 'High',
      assignee: sessions.manish.memberId,
      points: 5,
    }, sessions.gagandeep.cookie, 201)).body.id;

    adityaIssueId = (await call('/issues', 'POST', {
      project: projectKey,
      title: 'Build Timesheet UI Widget',
      description: 'Developer task for Aditya',
      type: 'Task',
      priority: 'Medium',
      assignee: sessions.aditya.memberId,
      points: 3,
    }, sessions.gagandeep.cookie, 201)).body.id;

    return `Created ${manishIssueId} (Manish) and ${adityaIssueId} (Aditya)`;
  });

  // 6. Developers fill timesheets via weekly grid
  let manishRev, adityaRev;
  await step('API-07', 'Manish & Aditya fill and save weekly timesheet entries (with validation checks)', 'Manish & Aditya', async () => {
    const weekPath = `/timesheets/week/${testWeek}`;

    // Manish loads week and logs 8h Mon, 8h Tue, 4h Wed (billable)
    const mBefore = (await call(weekPath, 'GET', undefined, sessions.manish.cookie)).body;
    const mCells = [
      { issue: manishIssueId, project: projectKey, clientId: client.id, day: 0, hours: 8, billable: true, note: 'Auth endpoints' },
      { issue: manishIssueId, project: projectKey, clientId: client.id, day: 1, hours: 8, billable: true, note: 'Unit tests' },
      { issue: manishIssueId, project: projectKey, clientId: client.id, day: 2, hours: 4, billable: false, note: 'Code review' },
    ];
    const mAfter = (await call(weekPath, 'PUT', { revision: mBefore.revision, cells: mCells }, sessions.manish.cookie, 200)).body;
    manishRev = mAfter.revision;
    assert.equal(mAfter.entries.length, 3);

    // Stale revision check -> 409
    await call(weekPath, 'PUT', { revision: mBefore.revision, cells: mCells }, sessions.manish.cookie, 409);

    // >24h daily limit check -> 400
    await call(weekPath, 'PUT', {
      revision: manishRev,
      cells: [{ issue: manishIssueId, project: projectKey, clientId: client.id, day: 0, hours: 25 }],
    }, sessions.manish.cookie, 400);

    // Aditya loads week and logs 7.5h Mon, 8h Tue
    const aBefore = (await call(weekPath, 'GET', undefined, sessions.aditya.cookie)).body;
    const aCells = [
      { issue: adityaIssueId, project: projectKey, clientId: client.id, day: 0, hours: 7.5, billable: true, note: 'UI component' },
      { issue: adityaIssueId, project: projectKey, clientId: client.id, day: 1, hours: 8, billable: true, note: 'Integration' },
    ];
    const aAfter = (await call(weekPath, 'PUT', { revision: aBefore.revision, cells: aCells }, sessions.aditya.cookie, 200)).body;
    adityaRev = aAfter.revision;
    assert.equal(aAfter.entries.length, 2);

    // Personal isolation check
    const mCheck = (await call(weekPath, 'GET', undefined, sessions.manish.cookie)).body;
    assert(mCheck.entries.every(e => e.member === sessions.manish.memberId));
    return `Manish saved 20h, Aditya saved 15.5h for week ${testWeek}`;
  });

  // 7. Developers submit timesheets -> verify locking & RBAC
  let manishSub, adityaSub;
  await step('API-08', 'Manish & Aditya submit timesheets; verify week locks and developer queue block (403)', 'Manish & Aditya', async () => {
    await call('/timesheets', 'POST', { week: testWeek }, sessions.manish.cookie, 201);
    await call('/timesheets', 'POST', { week: testWeek }, sessions.aditya.cookie, 201);

    // Duplicate submit rejected -> 409
    await call('/timesheets', 'POST', { week: testWeek }, sessions.manish.cookie, 409);

    // Editing locked week rejected -> 409
    await call(`/timesheets/week/${testWeek}`, 'PUT', {
      revision: manishRev,
      cells: [{ issue: manishIssueId, project: projectKey, clientId: client.id, day: 3, hours: 2 }],
    }, sessions.manish.cookie, 409);

    // Developers cannot access review queue -> 403
    await call('/timesheets?scope=review', 'GET', undefined, sessions.manish.cookie, 403);
    await call('/timesheets?scope=review', 'GET', undefined, sessions.aditya.cookie, 403);

    manishSub = (await call('/timesheets', 'GET', undefined, sessions.manish.cookie)).body.find(s => s.week_start === testWeek);
    adityaSub = (await call('/timesheets', 'GET', undefined, sessions.aditya.cookie)).body.find(s => s.week_start === testWeek);
    assert.equal(manishSub.status, 'submitted');
    assert.equal(adityaSub.status, 'submitted');
    assert.equal(manishSub.hours, 20);
    assert.equal(adityaSub.hours, 15.5);
    return `Submitted IDs: Manish=#${manishSub.id} (20h), Aditya=#${adityaSub.id} (15.5h)`;
  });

  // 8. RM reviews queue: Gagandeep returns Manish's timesheet for changes
  await step('API-09', 'RM (Gagandeep) inspects queue & returns Manish timesheet with notes', 'Gagandeep (RM)', async () => {
    const queue = (await call('/timesheets?scope=review', 'GET', undefined, sessions.gagandeep.cookie)).body;
    assert(queue.some(s => s.id === manishSub.id), 'Manish submission missing from RM queue');
    assert(queue.some(s => s.id === adityaSub.id), 'Aditya submission missing from RM queue');

    const detail = (await call(`/timesheets/${manishSub.id}`, 'GET', undefined, sessions.gagandeep.cookie)).body;
    assert.equal(detail.hours, 20);
    assert.equal(detail.entries.length, 3);

    await call(`/timesheets/${manishSub.id}`, 'PATCH', {
      status: 'rejected',
      notes: 'Please add Thursday hours as well',
    }, sessions.gagandeep.cookie, 200);

    const updated = (await call('/timesheets', 'GET', undefined, sessions.manish.cookie)).body.find(s => s.id === manishSub.id);
    assert.equal(updated.status, 'rejected');
    assert.equal(updated.notes, 'Please add Thursday hours as well');
    return `Submission #${manishSub.id} returned with reviewer notes`;
  });

  // 9. Manish updates rejected week and resubmits
  await step('API-10', 'Manish updates returned timesheet (+4h Thu) and resubmits', 'Manish', async () => {
    const weekPath = `/timesheets/week/${testWeek}`;
    const grid = (await call(weekPath, 'GET', undefined, sessions.manish.cookie)).body;
    await call(weekPath, 'PUT', {
      revision: grid.revision,
      cells: [{ issue: manishIssueId, project: projectKey, clientId: client.id, day: 3, hours: 4, billable: true, note: 'Added per RM review' }],
    }, sessions.manish.cookie, 200);

    await call('/timesheets', 'POST', { week: testWeek }, sessions.manish.cookie, 201);
    const sub = (await call('/timesheets', 'GET', undefined, sessions.manish.cookie)).body.find(s => s.id === manishSub.id);
    assert.equal(sub.status, 'submitted');
    assert.equal(sub.hours, 24);
    return `Resubmitted #${manishSub.id} with updated total 24h`;
  });

  // 10. RMs approve both timesheets (Rohit approves Manish, Gagandeep approves Aditya)
  await step('API-11', 'RMs approve both timesheets (Rohit -> Manish, Gagandeep -> Aditya)', 'Rohit & Gagandeep', async () => {
    await call(`/timesheets/${manishSub.id}`, 'PATCH', { status: 'approved', notes: 'Approved by Rohit' }, sessions.rohit.cookie, 200);
    await call(`/timesheets/${adityaSub.id}`, 'PATCH', { status: 'approved', notes: 'Approved by Gagandeep' }, sessions.gagandeep.cookie, 200);

    // Verify locked after approval
    const grid = (await call(`/timesheets/week/${testWeek}`, 'GET', undefined, sessions.manish.cookie)).body;
    await call(`/timesheets/week/${testWeek}`, 'PUT', {
      revision: grid.revision,
      cells: [{ issue: manishIssueId, project: projectKey, clientId: client.id, day: 4, hours: 1 }],
    }, sessions.manish.cookie, 409);

    // Queue should no longer include approved items
    const queue = (await call('/timesheets?scope=review', 'GET', undefined, sessions.rohit.cookie)).body;
    assert(!queue.some(s => s.id === manishSub.id || s.id === adityaSub.id));
    return `Approved #${manishSub.id} (Rohit) & #${adityaSub.id} (Gagandeep); weeks permanently locked`;
  });

  // 11. Verify notifications delivered to both developers
  await step('API-12', 'Verify approval notifications delivered to Manish & Aditya and mark read', 'Manish & Aditya', async () => {
    const endWeek = addDays(testWeek, 6);
    const expectedText = `${testWeek} — ${endWeek} has been approved`;

    const mNotifs = (await call('/account/notifications', 'GET', undefined, sessions.manish.cookie)).body;
    const mHit = mNotifs.find(n => n.title === 'Timesheet approved' && n.body.includes(expectedText));
    assert(mHit, `Manish approval notification not found. Got: ${JSON.stringify(mNotifs.slice(0, 3))}`);

    const aNotifs = (await call('/account/notifications', 'GET', undefined, sessions.aditya.cookie)).body;
    const aHit = aNotifs.find(n => n.title === 'Timesheet approved' && n.body.includes(expectedText));
    assert(aHit, `Aditya approval notification not found. Got: ${JSON.stringify(aNotifs.slice(0, 3))}`);

    await call(`/account/notifications/${mHit.id}/read`, 'POST', {}, sessions.manish.cookie, 200);
    await call(`/account/notifications/${aHit.id}/read`, 'POST', {}, sessions.aditya.cookie, 200);
    return `Notifications verified & marked read (Manish=#${mHit.id}, Aditya=#${aHit.id})`;
  });

  const totalMs = Date.now() - startTime;
  console.log(`\n🎉 ALL ${results.length} API E2E TESTS PASSED in ${(totalMs / 1000).toFixed(2)}s!\n`);
  console.log('SUMMARY_JSON:' + JSON.stringify({ suite: 'API E2E Flow', base: BASE, testWeek, clientName, projectKey, projectName, results, totalMs }));
}

main().catch(err => {
  console.error('\n💥 API E2E Flow failed:', err);
  console.log('SUMMARY_JSON:' + JSON.stringify({ suite: 'API E2E Flow', base: BASE, results, error: err.message }));
  process.exit(1);
});

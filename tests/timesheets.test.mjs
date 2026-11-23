import test from 'node:test';
import assert from 'node:assert/strict';
import {base,resetTestRateLimits,call,login,createUser,newProject} from './helpers.mjs';

test('personal worklogs, manager queue, draft editing and immutable submitted weeks',async t=>{
 await resetTestRateLimits();const admin=(await login()).cookie,project=await newProject(admin,'workspace');
 const alice=await createUser(admin,'member',project),bob=await createUser(admin,'member',project),manager=await createUser(admin,'manager',project);
 const a=(await call('/issues','POST',{project,title:'Alice personal task',assignee:alice.memberId},alice.cookie,201)).body.id;
 const b=(await call('/issues','POST',{project,title:'Bob personal task',assignee:bob.memberId},bob.cookie,201)).body.id;
 await call('/worklogs','POST',{issue:a,date:'2026-12-01',hours:2,description:'Alice draft'},alice.cookie,201);
 await call('/worklogs','POST',{issue:b,date:'2026-12-01',hours:3,description:'Bob private entry'},bob.cookie,201);
 let entry,sheet;
 await t.test('each snapshot exposes only the signed-in person’s work entries',async()=>{
  const state=(await call('/state','GET',undefined,alice.cookie)).body;
  assert(state.issues.some(i=>i.id===b),'Shared project issues remain available for collaboration');
  assert(state.worklogs.length>0);assert(state.worklogs.every(w=>w.member===alice.memberId));entry=state.worklogs.find(w=>w.issue===a);
  const bobState=(await call('/state','GET',undefined,bob.cookie)).body;assert(bobState.worklogs.every(w=>w.member===bob.memberId));assert(!bobState.worklogs.some(w=>w.id===entry.id));
  const adminState=(await call('/state','GET',undefined,admin)).body;assert(!adminState.worklogs.some(w=>w.id===entry.id));
 });
 await t.test('draft owner can edit and delete entries; peers and managers cannot',async()=>{
  await call('/worklogs/'+entry.id,'PATCH',{hours:4,description:'Alice reviewed draft'},alice.cookie);
  await call('/worklogs/'+entry.id,'PATCH',{hours:10},bob.cookie,404);
  await call('/worklogs/'+entry.id,'PATCH',{hours:10},manager.cookie,404);
  await call('/worklogs/'+entry.id,'DELETE',undefined,bob.cookie,404);
  await call('/worklogs','POST',{issue:a,date:'2026-12-01',hours:21,description:'Too much'},alice.cookie,400);
  await call('/worklogs','POST',{issue:a,date:'2026-12-02',hours:1,description:'Delete draft'},alice.cookie,201);
  const extra=(await call('/state','GET',undefined,alice.cookie)).body.worklogs.find(w=>w.description==='Delete draft');await call('/worklogs/'+extra.id,'DELETE',undefined,alice.cookie,204);
 });
 await t.test('submitting adds a detailed manager queue item and locks all mutation paths',async()=>{
  await call('/timesheets','POST',{week:'2026-11-30'},alice.cookie,201);
  sheet=(await call('/timesheets','GET',undefined,alice.cookie)).body.find(s=>s.week_start==='2026-11-30');assert.equal(sheet.hours,4);
  assert((await call('/timesheets?scope=review','GET',undefined,manager.cookie)).body.some(s=>s.id===sheet.id&&s.hours===4));
  assert(!(await call('/timesheets','GET',undefined,manager.cookie)).body.some(s=>s.id===sheet.id));
  const detail=(await call('/timesheets/'+sheet.id,'GET',undefined,manager.cookie)).body;assert.equal(detail.entries.length,1);assert.equal(detail.entries[0].description,'Alice reviewed draft');
  await call('/timesheets?scope=review','GET',undefined,bob.cookie,403);
  await call('/timesheets/'+sheet.id,'GET',undefined,bob.cookie,404);
  await call('/worklogs/'+entry.id,'PATCH',{date:'2026-12-08'},alice.cookie,409);
  await call('/worklogs/'+entry.id,'DELETE',undefined,alice.cookie,409);
  await call('/worklogs','POST',{issue:a,date:'2026-12-01',hours:1,description:'Locked'},alice.cookie,409);
  await call('/timesheets','POST',{week:'2026-11-30'},alice.cookie,409);
 });
 await t.test('returned weeks reopen for edits and can be resubmitted, then approval locks them',async()=>{
  await call('/timesheets/'+sheet.id,'PATCH',{status:'rejected',notes:'Please correct the hours'},manager.cookie);
  await call('/worklogs/'+entry.id,'PATCH',{hours:5},alice.cookie);
  await call('/timesheets','POST',{week:'2026-11-30'},alice.cookie,201);
  await call('/timesheets/'+sheet.id,'PATCH',{status:'approved'},manager.cookie);
  await call('/worklogs/'+entry.id,'PATCH',{hours:1},alice.cookie,409);
  await call('/worklogs/'+entry.id,'DELETE',undefined,alice.cookie,409);
  assert(!(await call('/timesheets?scope=review','GET',undefined,manager.cookie)).body.some(s=>s.id===sheet.id));
 });
 await t.test('entries cannot be moved into another locked week and empty weeks cannot submit',async()=>{
  await call('/worklogs','POST',{issue:a,date:'2026-12-08',hours:1,description:'New week'},alice.cookie,201);
  const next=(await call('/state','GET',undefined,alice.cookie)).body.worklogs.find(w=>w.description==='New week');
  await call('/worklogs/'+next.id,'PATCH',{date:'2026-12-02'},alice.cookie,409);
  await call('/timesheets','POST',{week:'2027-01-04'},alice.cookie,400);
 });
 await t.test('weekly grid records client, project and task and rejects invalid or stale writes',async()=>{
  const path='/timesheets/week/2027-01-11';
  const {body:before}=await call(path,'GET',undefined,alice.cookie);
  const {body:state}=await call('/state','GET',undefined,alice.cookie);
  const clientId=state.projects.find(p=>p.id===project).clientId;
  const cell={issue:a,project,clientId,day:0,hours:4.35,billable:true,note:'Grid entry'};
  await call(path,'PUT',{revision:before.revision,cells:[{...cell,clientId:null}]},alice.cookie,400);
  const {body:after}=await call(path,'PUT',{revision:before.revision,cells:[cell]},alice.cookie);
  assert.equal(after.entries.length,1);
  assert.deepEqual([after.entries[0].clientId,after.entries[0].project,after.entries[0].issue,after.entries[0].hours,after.entries[0].billable,after.entries[0].description],[clientId,project,a,4.35,true,'Grid entry']);
  assert.equal((await call(path,'GET',undefined,bob.cookie)).body.entries.length,0);
  await call(path,'PUT',{revision:before.revision,cells:[cell]},alice.cookie,409);
  await call(path,'PUT',{revision:after.revision,cells:[cell,{...cell,issue:b,hours:24}]},alice.cookie,400);
  assert.equal((await call(path,'GET',undefined,alice.cookie)).body.revision,after.revision);
  await call('/timesheets','POST',{week:'2027-01-11'},alice.cookie,201);
  await call(path,'PUT',{revision:after.revision,cells:[{...cell,hours:0}]},alice.cookie,409);
  const {body:replacement}=await call('/clients','POST',{name:'Replacement client'},admin,201);
  await call('/projects/'+project+'/client','PATCH',{clientId:replacement.id},admin);
  assert.equal((await call(path,'GET',undefined,alice.cookie)).body.entries[0].clientId,clientId);
 });
 await t.test('moves and deletes keep submitted effort tied to the recording project',async()=>{
  const source=await newProject(admin,'workspace'),destination=await newProject(admin,'workspace');
  const task=(await call('/issues','POST',{project:source,title:'Historical task',assignee:alice.memberId},admin,201)).body.id;
  const week='2027-02-01',path='/timesheets/week/'+week;
  await call('/worklogs','POST',{issue:task,date:week,hours:4.25,description:'Historical effort'},alice.cookie,201);
  await call('/timesheets','POST',{week},alice.cookie,201);
  const submission=(await call('/timesheets','GET',undefined,alice.cookie)).body.find(s=>s.week_start===week);
  const report=async id=>(await call('/projects/'+id+'/reports','GET',undefined,admin)).body.effort.reduce((sum,d)=>sum+d.hours,0);

  await call('/allocations','POST',{project:source,userId:alice.id,percentage:100},admin,201);
  const capacity=async ()=>(await call('/capacity?from='+week+'&to='+week,'GET',undefined,admin)).body.find(u=>u.userId===alice.id).actualHours;

  await call('/issues/'+task,'PATCH',{project:destination,title:'Moved task'},admin);
  assert.equal(await report(source),4.25);
  assert.equal(await report(destination),0);
  assert.equal(await capacity(),4.25);
  assert.equal((await call(path,'GET',undefined,alice.cookie)).body.entries[0].project,source);

  await call('/issues/'+task,'DELETE',undefined,admin,204);
  await call('/issues/'+task,'GET',undefined,admin,404);
  const detail=(await call('/timesheets/'+submission.id,'GET',undefined,manager.cookie)).body;
  assert.equal(detail.hours,4.25);
  assert.equal(detail.entries.length,1);
  assert.equal(detail.entries[0].issue,task);
  assert.equal(detail.entries[0].task,'Historical task');
  assert.equal(await capacity(),4.25);
  assert.equal(await report(source),4.25);
  assert.equal((await call('/timesheets','GET',undefined,alice.cookie)).body.find(s=>s.id===submission.id).hours,4.25);
  const {body:grid}=await call(path,'GET',undefined,alice.cookie);
  assert.equal(grid.entries[0].hours,4.25);
  const edit={issue:task,project:source,clientId:grid.entries[0].clientId,day:0,hours:3,billable:true};
  await call(path,'PUT',{revision:grid.revision,cells:[edit]},alice.cookie,409);
  await call('/timesheets/'+submission.id,'PATCH',{status:'rejected',notes:'Correct the hours'},manager.cookie);
  const revised=(await call(path,'PUT',{revision:grid.revision,cells:[edit]},alice.cookie)).body;
  assert.equal(revised.entries[0].hours,3);
  assert.equal(revised.entries[0].task,'Historical task');
  await call(path,'PUT',{revision:revised.revision,cells:[{...edit,day:1}]},alice.cookie,404);
 });
 await t.test('submission and a simultaneous edit serialize into one frozen total',async()=>{
  await call('/worklogs','POST',{issue:a,date:'2026-12-15',hours:1,description:'Race fixture'},alice.cookie,201);
  const log=(await call('/state','GET',undefined,alice.cookie)).body.worklogs.find(w=>w.description==='Race fixture');
  const send=(path,method,body)=>fetch(base+'/api/v1'+path,{method,headers:{cookie:alice.cookie,'content-type':'application/json'},body:JSON.stringify(body)});
  const [edit,submitted]=await Promise.all([send('/worklogs/'+log.id,'PATCH',{hours:2}),send('/timesheets','POST',{week:'2026-12-14'})]);
  assert([200,409].includes(edit.status));assert.equal(submitted.status,201);
  const submittedSheet=(await call('/timesheets','GET',undefined,alice.cookie)).body.find(s=>s.week_start==='2026-12-14');assert.equal(submittedSheet.hours,edit.status===200?2:1);
  await call('/worklogs/'+log.id,'PATCH',{hours:3},alice.cookie,409);
 });

});

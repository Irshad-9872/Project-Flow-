import {createHash} from 'node:crypto';
import {Router} from 'express';
import {z} from 'zod';
import {pool,transaction} from './db.js';
import {access,audit,fail} from './security.js';
import type {PoolClient} from 'pg';

export const timesheets=Router();
const date=z.iso.date();
const entrySelect=`SELECT w.id,w.task_id AS issue,w.member_id AS member,to_char(w.work_date,'YYYY-MM-DD') AS date,w.hours::float,w.description,w.billable,w.project_id AS project,w.client_id AS "clientId",w.task_title AS task,p.name AS "projectName",client.name AS "clientName" FROM worklogs w JOIN projects p ON p.id=w.project_id LEFT JOIN clients client ON client.id=w.client_id`;
export async function lockTimesheet(c:PoolClient,user:number,member:number,day:string){
  await c.query('SELECT pg_advisory_xact_lock(728151,$1)',[member]);
  if((await c.query("SELECT id FROM timesheet_submissions WHERE user_id=$1 AND week_start=date_trunc('week',$2::date)::date AND status IN ('submitted','approved')",[user,day])).rowCount)fail('This timesheet is locked for review or approved',409);
}

timesheets.patch('/worklogs/:id',async(req,res)=>{
  const f=z.object({hours:z.number().positive().max(24).optional(),date:date.optional(),description:z.string().trim().min(1).max(2000).optional()}).strict().refine(v=>Object.keys(v).length>0).parse(req.body);
  await transaction(async c=>{
    // Serialize edits and submission using the same owner lock, before reading the entry.
    await c.query('SELECT pg_advisory_xact_lock(728151,$1)',[req.user!.memberId]);
    const old=(await c.query(entrySelect+' WHERE w.id=$1 AND w.member_id=$2 FOR UPDATE OF w',[req.params.id,req.user!.memberId])).rows[0];
    if(!old)fail('Work entry not found');
    await access(c,req.user!,old.project,true);
    await lockTimesheet(c,req.user!.id,req.user!.memberId,old.date);
    const next={...old,...f};await lockTimesheet(c,req.user!.id,req.user!.memberId,next.date);
    const total=Number((await c.query('SELECT COALESCE(sum(hours),0) AS total FROM worklogs WHERE member_id=$1 AND work_date=$2 AND id<>$3',[req.user!.memberId,next.date,old.id])).rows[0].total);
    if(total+next.hours>24)fail('Daily logged effort cannot exceed 24 hours',400);
    await c.query('UPDATE worklogs SET work_date=$1,hours=$2,description=$3 WHERE id=$4',[next.date,next.hours,next.description,old.id]);
    await audit(c,req,'worklog_updated',String(old.id));
  });res.json({ok:true});
});
timesheets.delete('/worklogs/:id',async(req,res)=>{
  await transaction(async c=>{
    await c.query('SELECT pg_advisory_xact_lock(728151,$1)',[req.user!.memberId]);
    const old=(await c.query(entrySelect+' WHERE w.id=$1 AND w.member_id=$2 FOR UPDATE OF w',[req.params.id,req.user!.memberId])).rows[0];
    if(!old)fail('Work entry not found');
    await access(c,req.user!,old.project,true);
    await lockTimesheet(c,req.user!.id,req.user!.memberId,old.date);
    await c.query('DELETE FROM worklogs WHERE id=$1',[old.id]);await audit(c,req,'worklog_deleted',String(old.id));
  });res.status(204).end();
});

timesheets.get('/timesheets',async(req,res)=>{
  const scope=z.enum(['mine','review']).parse(req.query.scope||'mine');
  if(scope==='review'&&!['admin','manager'].includes(req.user!.role))fail('Manager permission required',403);
  res.json((await pool.query(`SELECT t.id,t.user_id,to_char(t.week_start,'YYYY-MM-DD') AS week_start,t.status,t.notes,t.reviewer_id,t.notif_dismissed,COALESCE(t.approved_at,t.created_at) AS approved_at,t.created_at,u.display_name AS name,
    COALESCE((SELECT sum(w.hours)::float FROM worklogs w WHERE w.member_id=u.member_id AND w.work_date>=t.week_start AND w.work_date<t.week_start+7),0) AS hours
    FROM timesheet_submissions t JOIN auth_users u ON u.id=t.user_id
    WHERE u.organization_id=$2 AND ${scope==='mine'?'t.user_id=$1':"t.user_id<>$1 AND t.status='submitted'"} ORDER BY t.week_start DESC,t.id DESC`,[req.user!.id,req.user!.organizationId])).rows);
});
const weekDate=date.refine(value=>new Date(value+'T00:00:00Z').getUTCDay()===1,'Choose a Monday as the week start');
const cell=z.object({
  issue:z.string().min(1).max(40),project:z.string().min(1).max(8),
  clientId:z.number().int().positive().max(2147483647).nullable(),
  day:z.number().int().min(0).max(6),
  hours:z.number().min(0).max(24).multipleOf(0.01),
  billable:z.boolean().optional(),billableHours:z.number().min(0).max(24).multipleOf(0.01).optional(),note:z.string().trim().max(2000).optional()
}).refine(c=>c.billableHours===undefined||(c.billable===undefined&&c.billableHours<=c.hours),'Billable hours must be within total hours');
type Cell=z.infer<typeof cell>;
type Owner={memberId:number;id:number;role:string;organizationId:number};
type Entry={id:number;issue:string;task:string;project:string;clientId:number|null;date:string;hours:number;description:string;billable:boolean};
const cellKey=(w:Pick<Entry,'issue'|'project'|'clientId'|'date'>)=>JSON.stringify([w.issue,w.project,w.clientId,w.date]);
const revision=(entries:Entry[])=>createHash('sha256').update(JSON.stringify(entries)).digest('hex');
async function weekEntries(c:PoolClient,user:Owner,week:string){
  return (await c.query<Entry>(entrySelect+`
    WHERE w.member_id=$1 AND w.work_date >= $2::date AND w.work_date < $2::date+7
      AND p.organization_id=$3 AND ($4='admin' OR p.visibility='workspace' OR EXISTS (
        SELECT 1 FROM project_members WHERE project_id=p.id AND user_id=$5
      )) ORDER BY w.id`,[user.memberId,week,user.organizationId,user.role,user.id])).rows;
}
timesheets.get('/timesheets/week/:week',async(req,res)=>{
  const week=weekDate.parse(req.params.week);
  const entries=await transaction(c=>weekEntries(c,req.user!,week));
  res.json({entries,revision:revision(entries)});
});
timesheets.put('/timesheets/week/:week',async(req,res)=>{
  const user=req.user!,week=weekDate.parse(req.params.week);
  if(user.role==='viewer')fail('This account is read-only',403);
  const input=z.object({revision:z.string().length(64),cells:z.array(cell).min(1).max(350)}).parse(req.body);
  const result=await transaction(async c=>{
    await lockTimesheet(c,user.id,user.memberId,week);
    const entries=await weekEntries(c,user,week);
    if(input.revision!==revision(entries))fail('This week changed since you opened it. Reload it before saving.',409);
    const entriesByCell=new Map<string,Entry[]>();
    for(const entry of entries){
      const key=cellKey(entry);
      const group=entriesByCell.get(key)??[];
      group.push(entry);
      entriesByCell.set(key,group);
    }
    const keys=new Set<string>();
    for(const change of input.cells){
      const date=new Date(week+'T00:00:00Z');
      date.setUTCDate(date.getUTCDate()+change.day);
      const workDate=date.toISOString().slice(0,10);
      const key=cellKey({...change,date:workDate});
      if(keys.has(key))fail('A time cell was supplied twice',400);
      keys.add(key);
      await writeCell(c,user,change,workDate,entriesByCell.get(key)??[]);
    }
    if((await c.query('SELECT work_date FROM worklogs WHERE member_id=$1 AND work_date >= $2::date AND work_date < $2::date+7 GROUP BY work_date HAVING sum(hours)>24',[user.memberId,week])).rowCount)fail('Daily logged effort cannot exceed 24 hours',400);
    await audit(c,req,'timesheet_week_updated',week);
    const saved=await weekEntries(c,user,week);
    return {entries:saved,revision:revision(saved)};
  });
  res.json(result);
});
async function writeCell(c:PoolClient,user:Owner,change:Cell,workDate:string,previous:Entry[]){
  const task=(await c.query<{project_id:string;title:string}>('SELECT project_id,title FROM issues WHERE id=$1 FOR SHARE',[change.issue])).rows[0];
  if(!task&&!previous.length)fail('Task not found');
  await access(c,user,previous.length?change.project:task!.project_id,true);
  if(!previous.length){
    const project=(await c.query('SELECT id,client_id FROM projects WHERE id=$1 FOR SHARE',[task!.project_id])).rows[0];
    if(change.project!==project.id||change.clientId===null||change.clientId!==project.client_id)fail('Select a task from a project assigned to this client',400);
  }
  const ids=previous.map(entry=>entry.id);
  const previousHours=previous.reduce((total,entry)=>total+Math.round(entry.hours*100),0);
  if(change.hours>0&&Math.round(change.hours*100)===previousHours&&change.note===undefined&&change.billableHours===undefined){
    if(change.billable!==undefined)await c.query('UPDATE worklogs SET billable=$1 WHERE id=ANY($2::int[])',[change.billable,ids]);
    return;
  }
  await c.query('DELETE FROM worklogs WHERE id=ANY($1::int[])',[ids]);
  if(change.hours>0){
    const note=change.note??previous.map(entry=>entry.description).filter(Boolean).join('\n');
    const hours=Math.round(change.hours*100);
    const priorBillable=previous.filter(entry=>entry.billable).reduce((total,entry)=>total+Math.round(entry.hours*100),0);
    const billable=change.billable===undefined
      ? change.billableHours===undefined
        ? priorBillable===previousHours&&previousHours>0?hours:Math.min(priorBillable,hours)
        : Math.round(change.billableHours*100)
      : change.billable?hours:0;
    const parts=[{cents:billable,billable:true},{cents:hours-billable,billable:false}].filter(part=>part.cents>0);
    for(const [index,part] of parts.entries()){
      await c.query('INSERT INTO worklogs(issue_id,member_id,work_date,hours,description,project_id,client_id,billable,task_id,task_title) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [task?change.issue:null,user.memberId,workDate,part.cents/100,index===0?note:'',change.project,change.clientId,part.billable,change.issue,previous[0]?.task??task!.title]);
    }
  }
}

timesheets.get('/timesheets/:id',async(req,res)=>res.json(await transaction(async c=>{
  const sheet=(await c.query("SELECT t.id,t.user_id,to_char(t.week_start,'YYYY-MM-DD') AS week_start,t.status,t.notes,u.display_name AS name,u.member_id FROM timesheet_submissions t JOIN auth_users u ON u.id=t.user_id WHERE t.id=$1 AND u.organization_id=$2 AND (t.user_id=$3 OR $4 IN ('admin','manager'))",[req.params.id,req.user!.organizationId,req.user!.id,req.user!.role])).rows[0];
  if(!sheet)fail('Timesheet not found');
  const entries=(await c.query(entrySelect+' WHERE w.member_id=$1 AND w.work_date>=$2::date AND w.work_date<$2::date+7 ORDER BY w.work_date,w.id',[sheet.member_id,sheet.week_start])).rows;
  return{...sheet,entries,hours:entries.reduce((sum,e)=>sum+e.hours,0)};
})));
timesheets.post('/timesheets',async(req,res)=>{
  const f=z.object({week:date}).parse(req.body);
  if(new Date(f.week+'T00:00:00Z').getUTCDay()!==1)fail('Choose a Monday as the week start',400);
  await transaction(async c=>{
    await c.query('SELECT pg_advisory_xact_lock(728151,$1)',[req.user!.memberId]);
    if(!(await c.query('SELECT id FROM worklogs WHERE member_id=$1 AND work_date>=$2::date AND work_date<$2::date+7 LIMIT 1',[req.user!.memberId,f.week])).rowCount)fail('Log work for this week before submitting it',400);
    const r=await c.query("INSERT INTO timesheet_submissions(user_id,week_start,status) VALUES($1,$2,'submitted') ON CONFLICT(user_id,week_start) DO UPDATE SET status='submitted',notes='',reviewer_id=NULL,approved_at=NULL,notif_dismissed=false,created_at=now() WHERE timesheet_submissions.status='rejected' RETURNING id",[req.user!.id,f.week]);
    if(!r.rowCount)fail('This week is already submitted or approved',409);
    await audit(c,req,'timesheet_submitted',String(r.rows[0].id));
  });res.status(201).json({ok:true});
});
timesheets.patch('/timesheets/:id',async(req,res)=>{if(!['admin','manager'].includes(req.user!.role))fail('Manager permission required',403);const f=z.object({status:z.enum(['approved','rejected']),notes:z.string().max(1000).default('')}).parse(req.body);await transaction(async c=>{const r=await c.query("UPDATE timesheet_submissions SET status=$1,notes=$2,reviewer_id=$3,approved_at=CASE WHEN $1='approved' THEN now() ELSE NULL END,notif_dismissed=false WHERE id=$4 AND status='submitted' AND user_id<>$3 AND user_id IN (SELECT id FROM auth_users WHERE organization_id=$5) RETURNING id,user_id,to_char(week_start,'YYYY-MM-DD') AS week_start",[f.status,f.notes,req.user!.id,req.params.id,req.user!.organizationId]);if(!r.rowCount)fail('Submission unavailable or you cannot approve your own timesheet',409);await audit(c,req,'timesheet_'+f.status,String(r.rows[0].id));if(f.status==='approved'){const row=r.rows[0];const weekEnd=new Date(row.week_start+'T00:00:00Z');weekEnd.setUTCDate(weekEnd.getUTCDate()+6);const endStr=weekEnd.toISOString().slice(0,10);const msg='Your timesheet for '+row.week_start+' — '+endStr+' has been approved ✓';await c.query('INSERT INTO activity(action,project_id,actor_id,organization_id) VALUES($1,NULL,$2,(SELECT organization_id FROM auth_users WHERE id=$2))',[msg,row.user_id]);await c.query('INSERT INTO notifications(user_id,project_id,issue_id,title,body) VALUES($1,NULL,NULL,$2,$3)',[row.user_id,'Timesheet approved',msg]);await c.query("SELECT pg_notify('projectflow_events',$1)",[JSON.stringify({organizationId:req.user!.organizationId})])}});res.json({ok:true})});
timesheets.post('/timesheets/:id/dismiss-notification',async(req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<=0)fail('Timesheet not found');
  await transaction(async c=>{
    const r=await c.query('UPDATE timesheet_submissions SET notif_dismissed=true WHERE id=$1 AND user_id=$2 RETURNING id',[id,req.user!.id]);
    if(!r.rowCount)fail('Timesheet not found');
  });
  res.json({ok:true});
});
timesheets.post('/timesheets/dismiss-notifications',async(req,res)=>{
  await transaction(async c=>{
    await c.query("UPDATE timesheet_submissions SET notif_dismissed=true WHERE user_id=$1 AND status='approved' AND NOT notif_dismissed",[req.user!.id]);
  });
  res.json({ok:true});
});

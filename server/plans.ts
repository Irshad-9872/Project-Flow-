import {Router} from 'express';
import multer from 'multer';
import {z} from 'zod';
import {transaction} from './db.js';
import {access,audit,ensureProjectMembersForAssignees,fail} from './security.js';
import {buildSamplePlanXlsx,parseProjectPlanWorkbook,type ImportedPlan} from './xlsxImport.js';
import {WBS_DEFAULT_TEMPLATE} from './wbsDefaultTemplate.js';
import type {PoolClient} from 'pg';

export const plans=Router();

const uploadExcel=multer({
  storage:multer.memoryStorage(),
  limits:{fileSize:15*1024*1024,files:1},
}).single('file');

const planSchema=z.object({
  name:z.string().trim().min(1).max(120),
  description:z.string().trim().max(3000).default(''),
  startDate:z.iso.date().nullable().optional(),
  endDate:z.iso.date().nullable().optional(),
  templateName:z.string().trim().max(120).optional(),
  visibleStatuses:z.array(z.string().trim().min(1).max(40)).min(1,'Select at least one board column').max(20).optional(),
}).strict();

const phaseSchema=z.object({
  wbsCode:z.string().trim().max(24).default(''),
  name:z.string().trim().min(1).max(120),
  phaseTag:z.string().trim().max(60).default(''),
  description:z.string().trim().max(2000).default(''),
  startDate:z.iso.date().nullable().optional(),
  dueDate:z.iso.date().nullable().optional(),
  startWeek:z.number().int().min(1).max(200).nullable().optional(),
  endWeek:z.number().int().min(1).max(200).nullable().optional(),
  durationDays:z.number().int().min(1).max(1000).nullable().optional(),
  predecessor:z.string().trim().max(200).default(''),
  ownerResource:z.string().trim().max(160).default(''),
  visibleStatuses:z.array(z.string().trim().min(1).max(40)).min(1,'Select at least one board column').max(20).nullable().optional(),
}).strict();

const deliverableSchema=z.object({
  wbsCode:z.string().trim().max(32).default(''),
  name:z.string().trim().min(1).max(160),
  description:z.string().trim().max(2000).default(''),
  startDate:z.iso.date().nullable().optional(),
  dueDate:z.iso.date().nullable().optional(),
  workstream:z.string().trim().max(120).default(''),
  cleanCore:z.boolean().default(false),
  tags:z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  assigneeIds:z.array(z.number().int().min(0)).max(50).optional(),
  dayNumber:z.number().int().min(1).max(2000).nullable().optional(),
  startWeek:z.number().int().min(1).max(200).nullable().optional(),
  endWeek:z.number().int().min(1).max(200).nullable().optional(),
  durationDays:z.number().int().min(1).max(1000).nullable().optional(),
  predecessor:z.string().trim().max(200).default(''),
  ownerResource:z.string().trim().max(160).default(''),
  visibleStatuses:z.array(z.string().trim().min(1).max(40)).min(1,'Select at least one board column').max(20).nullable().optional(),
}).strict();

const planTaskSchema=z.object({
  wbsCode:z.string().trim().max(40).default(''),
  name:z.string().trim().min(1).max(220),
  workstream:z.string().trim().max(120).default(''),
  cleanCore:z.boolean().default(false),
  tags:z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  dayNumber:z.number().int().min(1).max(2000).nullable().optional(),
  startWeek:z.number().int().min(1).max(200).nullable().optional(),
  endWeek:z.number().int().min(1).max(200).nullable().optional(),
  durationDays:z.number().int().min(1).max(1000).nullable().optional(),
  predecessor:z.string().trim().max(200).default(''),
  ownerResource:z.string().trim().max(160).default(''),
  assigneeId:z.number().int().min(0).nullable().optional(),
}).strict();

function normalizeVisibleStatuses(projectWorkflow:{states?:{name:string}[]}|undefined,requested:string[]){
  const valid=(projectWorkflow?.states||[]).map(s=>s.name);
  if(!valid.length)return [...new Set(requested)];
  const allowed=new Set(valid);
  const filtered=[...new Set(requested)].filter(s=>allowed.has(s));
  if(!filtered.length)fail('Select at least one valid workflow column',400);
  return valid.filter(s=>filtered.includes(s));
}

function inferWorkflowCategory(name:string):'todo'|'progress'|'review'|'done'{
  const low=name.trim().toLowerCase();
  if(/^(done|completed?|closed|resolved|sign(ed)?[\s-]*off)$/.test(low))return 'done';
  if(/review|uat|qa|test|verify|approval|sign[\s-]*off/.test(low))return 'review';
  if(/^(to\s*do|todo|open|backlog|new|planned|not\s*started|pending)$/.test(low))return 'todo';
  return 'progress';
}

function collectMissingWorkflowStates(
  workflow:{states?:{name:string}[]}|undefined,
  tpl:ImportedPlan,
):{name:string;category:'todo'|'progress'|'review'|'done'}[]{
  const existing=(workflow?.states||[]).map(s=>s.name.toLowerCase());
  const seen=new Set(existing);
  const missing:{name:string;category:'todo'|'progress'|'review'|'done'}[]=[];
  const check=(list?:string[])=>{
    if(!list?.length)return;
    for(const raw of list){
      const trimmed=raw.trim().slice(0,40);
      if(!trimmed)continue;
      const low=trimmed.toLowerCase();
      if(seen.has(low))continue;
      seen.add(low);
      missing.push({name:trimmed,category:inferWorkflowCategory(trimmed)});
    }
  };
  for(const ph of tpl.phases){
    check(ph.visibleStatuses);
    for(const dl of ph.deliverables)check(dl.visibleStatuses);
  }
  return missing;
}

function resolveImportedVisibleStatuses(
  workflow:{states?:{name:string}[]}|undefined,
  requested?:string[],
):string[]|null{
  if(!requested?.length)return null;
  const byLower=new Map((workflow?.states||[]).map(s=>[s.name.toLowerCase(),s.name]));
  const mapped=requested
    .map(r=>byLower.get(r.trim().toLowerCase())||r.trim().slice(0,40))
    .filter(Boolean);
  if(!mapped.length)return null;
  return normalizeVisibleStatuses(workflow,mapped);
}

async function emitWorkspaceEvent(c:PoolClient,orgId:number,projectId:string){
  await c.query("SELECT pg_notify('projectflow_events',$1)",[JSON.stringify({organizationId:orgId,projectId})]);
}

export async function validateIssueTimelineBounds(
  c:PoolClient,
  t:{project:string;phaseId?:number|null;deliverableId?:number|null;start?:string|null;due?:string|null},
){
  if(!t.phaseId&&!t.deliverableId)return;
  const planRow=(await c.query('SELECT to_char(start_date,\'YYYY-MM-DD\') AS "startDate" FROM project_plans WHERE project_id=$1',[t.project])).rows[0];
  const planStart:string|null=planRow?.startDate||null;
  let winStart:string|null=null;
  let winEnd:string|null=null;
  let scope='Phase';
  if(t.deliverableId){
    const dl=(await c.query('SELECT to_char(start_date,\'YYYY-MM-DD\') AS "startDate",to_char(due_date,\'YYYY-MM-DD\') AS "dueDate",start_week AS "startWeek",end_week AS "endWeek",day_number AS "dayNumber",duration_days AS "durationDays",phase_id AS "phaseId" FROM project_deliverables WHERE id=$1',[t.deliverableId])).rows[0];
    if(dl){
      scope='Deliverable';
      const d=scheduleDates(planStart,dl.dayNumber,dl.durationDays,dl.startWeek,dl.endWeek,dl.startDate,dl.dueDate);
      winStart=d.start;
      winEnd=d.due;
      if((!winStart||!winEnd)&&dl.phaseId){
        const ph=(await c.query('SELECT to_char(start_date,\'YYYY-MM-DD\') AS "startDate",to_char(due_date,\'YYYY-MM-DD\') AS "dueDate",start_week AS "startWeek",end_week AS "endWeek",duration_days AS "durationDays" FROM project_phases WHERE id=$1',[dl.phaseId])).rows[0];
        if(ph){
          const pd=scheduleDates(planStart,null,ph.durationDays,ph.startWeek,ph.endWeek,ph.startDate,ph.dueDate);
          winStart=winStart||pd.start;
          winEnd=winEnd||pd.due;
        }
      }
    }
  }else if(t.phaseId){
    const ph=(await c.query('SELECT to_char(start_date,\'YYYY-MM-DD\') AS "startDate",to_char(due_date,\'YYYY-MM-DD\') AS "dueDate",start_week AS "startWeek",end_week AS "endWeek",duration_days AS "durationDays" FROM project_phases WHERE id=$1',[t.phaseId])).rows[0];
    if(ph){
      const pd=scheduleDates(planStart,null,ph.durationDays,ph.startWeek,ph.endWeek,ph.startDate,ph.dueDate);
      winStart=pd.start;
      winEnd=pd.due;
    }
  }
  if(!winStart&&!winEnd)return;
  const rangeLabel=`${winStart||'...'} to ${winEnd||'...'}`;
  for(const [lbl,val] of [['Start date',t.start],['Due date',t.due]] as const){
    if(!val)continue;
    if((winStart&&val<winStart)||(winEnd&&val>winEnd)){
      fail(`${lbl} (${val}) must stay inside the ${scope} timeline (${rangeLabel}). Update the ${scope.toLowerCase()} start/end date first.`,400);
    }
  }
}

function addWorkingDays(startIso:string,workingOffset:number):string{
  const d=new Date(startIso+'T00:00:00Z');
  let remaining=Math.max(0,workingOffset);
  while(d.getUTCDay()===0||d.getUTCDay()===6){
    d.setUTCDate(d.getUTCDate()+1);
  }
  while(remaining>0){
    d.setUTCDate(d.getUTCDate()+1);
    if(d.getUTCDay()!==0&&d.getUTCDay()!==6)remaining--;
  }
  return d.toISOString().slice(0,10);
}

function addCalendarDays(startIso:string,days:number):string{
  const d=new Date(startIso+'T00:00:00Z');
  d.setUTCDate(d.getUTCDate()+days);
  return d.toISOString().slice(0,10);
}

function scheduleDates(
  planStart:string|null|undefined,
  dayNumber:number|null|undefined,
  durationDays:number|null|undefined,
  startWeek?:number|null,
  endWeek?:number|null,
  explicitStart?:string|null,
  explicitDue?:string|null,
):{start:string|null;due:string|null}{
  let fallbackStart:string|null=null;
  let fallbackDue:string|null=null;
  if(planStart&&startWeek&&startWeek>0){
    fallbackStart=addCalendarDays(planStart,(startWeek-1)*7);
    const ew=endWeek&&endWeek>=startWeek?endWeek:startWeek;
    fallbackDue=addCalendarDays(planStart,(ew-1)*7+4);
  }else if(planStart&&dayNumber&&dayNumber>0){
    fallbackStart=addWorkingDays(planStart,dayNumber-1);
    const dur=durationDays&&durationDays>0?durationDays:1;
    fallbackDue=addWorkingDays(planStart,dayNumber-1+(dur-1));
  }
  return {
    start:explicitStart||fallbackStart,
    due:explicitDue||fallbackDue,
  };
}

async function populatePlanFromTemplate(
  c:PoolClient,
  req:any,
  projectId:string,
  workflow:any,
  tpl:ImportedPlan,
  opts:{name?:string;startDate?:string|null;replace?:boolean},
){
  const existing=await c.query('SELECT id FROM project_plans WHERE project_id=$1',[projectId]);
  if(existing.rowCount){
    if(!opts.replace)fail('Only one project plan is allowed per project',409);
    await c.query('DELETE FROM project_plans WHERE project_id=$1',[projectId]);
  }
  let activeWorkflow=workflow;
  const missingStates=collectMissingWorkflowStates(activeWorkflow,tpl).slice(0,10);
  if(missingStates.length){
    const added=await appendWorkflowStatesSafely(c,projectId,missingStates);
    activeWorkflow=added.workflow;
  }
  const visibleStatuses=normalizeVisibleStatuses(activeWorkflow,(activeWorkflow?.states||[]).map((s:{name:string})=>s.name));
  const startDate=opts.startDate||tpl.startDate||'2026-06-01';
  const planName=(opts.name||tpl.title||'WBS Delivery Plan').slice(0,120);
  const planRow=(await c.query(
    'INSERT INTO project_plans(project_id,organization_id,name,description,start_date,template_name,visible_statuses,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,project_id AS "projectId",name,description,to_char(start_date,\'YYYY-MM-DD\') AS "startDate",to_char(end_date,\'YYYY-MM-DD\') AS "endDate",template_name AS "templateName",visible_statuses AS "visibleStatuses",created_at AS "createdAt"',
    [projectId,req.user!.organizationId,planName,'',startDate,tpl.templateName,visibleStatuses,req.user!.id]
  )).rows[0];

  const tDelivIds:number[]=[];
  const tPhaseIds:number[]=[];
  const tProjIds:string[]=[];
  const tWbs:string[]=[];
  const tNames:string[]=[];
  const tWs:string[]=[];
  const tCc:boolean[]=[];
  const tTags:string[]=[];
  const tDay:(number|null)[]=[];
  const tSw:(number|null)[]=[];
  const tEw:(number|null)[]=[];
  const tDur:(number|null)[]=[];
  const tPred:string[]=[];
  const tOwner:string[]=[];
  const tSort:number[]=[];

  let pSort=0;
  for(const ph of tpl.phases){
    pSort++;
    const phVisible=resolveImportedVisibleStatuses(activeWorkflow,ph.visibleStatuses);
    const phRow=(await c.query(
      'INSERT INTO project_phases(plan_id,project_id,wbs_code,name,phase_tag,description,start_date,due_date,start_week,end_week,duration_days,predecessor,owner_resource,visible_statuses,sort) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id',
      [
        planRow.id,
        projectId,
        ph.wbsCode,
        ph.name.slice(0,120),
        ph.phaseTag||'',
        ph.description||'',
        ph.startDate||null,
        ph.dueDate||null,
        ph.startWeek??null,
        ph.endWeek??null,
        ph.durationDays??null,
        ph.predecessor||'',
        ph.ownerResource||'',
        phVisible,
        pSort,
      ]
    )).rows[0];

    let dSort=0;
    for(const dl of ph.deliverables){
      dSort++;
      const dlVisible=resolveImportedVisibleStatuses(activeWorkflow,dl.visibleStatuses);
      const dlRow=(await c.query(
        'INSERT INTO project_deliverables(phase_id,project_id,wbs_code,name,description,workstream,clean_core,tags,day_number,start_week,end_week,duration_days,start_date,due_date,predecessor,owner_resource,visible_statuses,sort) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id',
        [
          phRow.id,
          projectId,
          dl.wbsCode,
          dl.name.slice(0,160),
          '',
          dl.workstream||ph.phaseTag||'',
          !!dl.cleanCore,
          dl.tags||[],
          dl.dayNumber??null,
          dl.startWeek??null,
          dl.endWeek??null,
          dl.durationDays??null,
          dl.startDate||null,
          dl.dueDate||null,
          dl.predecessor||'',
          dl.ownerResource||'',
          dlVisible,
          dSort,
        ]
      )).rows[0];

      let tIdx=0;
      for(const tk of dl.tasks){
        tIdx++;
        tDelivIds.push(dlRow.id);
        tPhaseIds.push(phRow.id);
        tProjIds.push(projectId);
        tWbs.push(tk.wbsCode||'');
        tNames.push(tk.name.slice(0,220));
        tWs.push(tk.workstream||'');
        tCc.push(!!tk.cleanCore);
        tTags.push((tk.tags||[]).join('\u001f'));
        tDay.push(tk.dayNumber??null);
        tSw.push(tk.startWeek??null);
        tEw.push(tk.endWeek??null);
        tDur.push(tk.durationDays??null);
        tPred.push(tk.predecessor||'');
        tOwner.push(tk.ownerResource||'');
        tSort.push(tIdx);
      }
    }
  }

  if(tDelivIds.length){
    await c.query(
      `INSERT INTO project_plan_tasks(deliverable_id,phase_id,project_id,wbs_code,name,workstream,clean_core,tags,day_number,start_week,end_week,duration_days,predecessor,owner_resource,sort)
       SELECT u.d_id,u.p_id,u.proj,u.wbs,u.nm,u.ws,u.cc,CASE WHEN u.tg='' THEN ARRAY[]::text[] ELSE string_to_array(u.tg, chr(31)) END,u.dn,u.sw,u.ew,u.dd,u.pr,u.ow,u.srt
       FROM unnest($1::int[],$2::int[],$3::varchar[],$4::text[],$5::text[],$6::text[],$7::boolean[],$8::text[],$9::int[],$10::int[],$11::int[],$12::int[],$13::text[],$14::text[],$15::int[])
       AS u(d_id,p_id,proj,wbs,nm,ws,cc,tg,dn,sw,ew,dd,pr,ow,srt)`,
      [tDelivIds,tPhaseIds,tProjIds,tWbs,tNames,tWs,tCc,tTags,tDay,tSw,tEw,tDur,tPred,tOwner,tSort]
    );
  }

  await audit(c,req,'project_plan_imported',String(planRow.id),projectId,{templateName:tpl.templateName,phases:tpl.phases.length,tasks:tDelivIds.length});
  await emitWorkspaceEvent(c,req.user!.organizationId,projectId);
  return planRow;
}

plans.post('/projects/:id/plan',async(req,res)=>{
  const f=planSchema.parse(req.body);
  const projectId=String(req.params.id);
  const created=await transaction(async c=>{
    const p=await access(c,req.user!,projectId,false,true);
    const existing=await c.query('SELECT id FROM project_plans WHERE project_id=$1',[projectId]);
    if(existing.rowCount)fail('Only one project plan is allowed per project',409);
    const visibleStatuses=normalizeVisibleStatuses(p.workflow,f.visibleStatuses||(p.workflow?.states||[]).map((s:{name:string})=>s.name));
    if(f.startDate&&f.endDate&&f.endDate<f.startDate)fail('Project end date must be on or after start date',400);
    const row=(await c.query(
      'INSERT INTO project_plans(project_id,organization_id,name,description,start_date,end_date,template_name,visible_statuses,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,project_id AS "projectId",name,description,to_char(start_date,\'YYYY-MM-DD\') AS "startDate",to_char(end_date,\'YYYY-MM-DD\') AS "endDate",template_name AS "templateName",visible_statuses AS "visibleStatuses",created_at AS "createdAt"',
      [projectId,req.user!.organizationId,f.name,f.description,f.startDate||new Date().toISOString().slice(0,10),f.endDate||null,f.templateName||'Custom',visibleStatuses,req.user!.id]
    )).rows[0];
    await audit(c,req,'project_plan_created',String(row.id),projectId,{name:f.name});
    await emitWorkspaceEvent(c,req.user!.organizationId,projectId);
    return row;
  });
  res.status(201).json(created);
});

plans.post('/projects/:id/plan/template',async(req,res)=>{
  const f=z.object({
    name:z.string().trim().min(1).max(120).optional(),
    startDate:z.iso.date().nullable().optional(),
    replace:z.boolean().default(false),
  }).parse(req.body||{});
  const projectId=String(req.params.id);
  const created=await transaction(async c=>{
    const p=await access(c,req.user!,projectId,false,true);
    return populatePlanFromTemplate(c,req,projectId,p.workflow,WBS_DEFAULT_TEMPLATE,{
      name:f.name||`${p.name} — 3.5 Month WBS Plan`,
      startDate:f.startDate,
      replace:f.replace,
    });
  });
  res.status(201).json(created);
});

plans.post('/projects/:id/plan/import',(req,res,next)=>{
  uploadExcel(req,res,async err=>{
    if(err){next(err);return}
    try{
      const file=req.file;
      if(!file)fail('Select an Excel (.xlsm or .xlsx) project plan file',400);
      if(!/\.(xlsm|xlsx)$/i.test(file.originalname))fail('Only .xlsm and .xlsx Excel files are supported',400);
      const parsed=parseProjectPlanWorkbook(file.buffer,file.originalname);
      const replace=String(req.body?.replace||'')==='true';
      const customName=typeof req.body?.name==='string'&&req.body.name.trim()?req.body.name.trim():undefined;
      const customStart=typeof req.body?.startDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(req.body.startDate)?req.body.startDate:undefined;
      const projectId=String(req.params.id);
      const created=await transaction(async c=>{
        const p=await access(c,req.user!,projectId,false,true);
        return populatePlanFromTemplate(c,req,projectId,p.workflow,parsed,{
          name:customName||`${p.name} — ${parsed.templateName}`,
          startDate:parsed.startDate||customStart||'2026-06-01',
          replace,
        });
      });
      res.status(201).json(created);
    }catch(e){
      next(e);
    }
  });
});

plans.patch('/projects/:id/plan',async(req,res)=>{
  const f=planSchema.partial().refine(v=>Object.keys(v).length>0,'Provide fields to update').parse(req.body);
  const projectId=String(req.params.id);
  const updated=await transaction(async c=>{
    const p=await access(c,req.user!,projectId,false,true);
    const current=(await c.query('SELECT * FROM project_plans WHERE project_id=$1 FOR UPDATE',[projectId])).rows[0];
    if(!current)fail('Project plan not found');
    const visibleStatuses=f.visibleStatuses?normalizeVisibleStatuses(p.workflow,f.visibleStatuses):current.visible_statuses;
    const curStart=current.start_date?new Date(current.start_date).toISOString().slice(0,10):null;
    const curEnd=current.end_date?new Date(current.end_date).toISOString().slice(0,10):null;
    const nextStart=f.startDate===undefined?curStart:f.startDate;
    const nextEnd=f.endDate===undefined?curEnd:f.endDate;
    if(nextStart&&nextEnd&&nextEnd<nextStart)fail('Project end date must be on or after start date',400);
    const row=(await c.query(
      'UPDATE project_plans SET name=$1,description=$2,start_date=$3,end_date=$4,template_name=$5,visible_statuses=$6,updated_at=now() WHERE id=$7 RETURNING id,project_id AS "projectId",name,description,to_char(start_date,\'YYYY-MM-DD\') AS "startDate",to_char(end_date,\'YYYY-MM-DD\') AS "endDate",template_name AS "templateName",visible_statuses AS "visibleStatuses",created_at AS "createdAt"',
      [f.name??current.name,f.description??current.description,nextStart,nextEnd,f.templateName??current.template_name,visibleStatuses,current.id]
    )).rows[0];
    await audit(c,req,'project_plan_updated',String(row.id),projectId);
    await emitWorkspaceEvent(c,req.user!.organizationId,projectId);
    return row;
  });
  res.json(updated);
});

plans.get('/projects/:id/plan/export',async(req,res)=>{
  const projectId=String(req.params.id);
  const csvBody=await transaction(async c=>{
    await access(c,req.user!,projectId);
    const plan=(await c.query('SELECT id,name,to_char(start_date,\'YYYY-MM-DD\') AS "startDate",template_name AS "templateName" FROM project_plans WHERE project_id=$1',[projectId])).rows[0];
    if(!plan)fail('Project plan not found');
    const phRows=(await c.query('SELECT id,wbs_code AS "wbsCode",name,phase_tag AS "phaseTag",start_week AS "startWeek",end_week AS "endWeek",duration_days AS "durationDays",predecessor,owner_resource AS "ownerResource" FROM project_phases WHERE plan_id=$1 ORDER BY sort,id',[plan.id])).rows;
    const dlRows=(await c.query('SELECT id,phase_id AS "phaseId",wbs_code AS "wbsCode",name,workstream,start_week AS "startWeek",end_week AS "endWeek",day_number AS "dayNumber",duration_days AS "durationDays",to_char(start_date,\'YYYY-MM-DD\') AS "startDate",to_char(due_date,\'YYYY-MM-DD\') AS "dueDate",predecessor,owner_resource AS "ownerResource",issue_id AS "issueId" FROM project_deliverables WHERE project_id=$1 ORDER BY sort,id',[projectId])).rows;
    const tkRows=(await c.query('SELECT id,deliverable_id AS "deliverableId",wbs_code AS "wbsCode",name,workstream,start_week AS "startWeek",end_week AS "endWeek",day_number AS "dayNumber",duration_days AS "durationDays",predecessor,owner_resource AS "ownerResource",issue_id AS "issueId" FROM project_plan_tasks WHERE project_id=$1 ORDER BY sort,id',[projectId])).rows;

    const lines:unknown[][]=[
      [plan.name,'','',`Start Date: ${plan.startDate||''}`],
      ['WBS ID','Task / Deliverable','Phase','Start Wk','End Wk','Duration (Days)','Start Date','End Date','Predecessor','Owner / Resource','Board Issue'],
    ];
    for(const ph of phRows){
      const pCode=ph.wbsCode||`${phRows.indexOf(ph)+1}.0`;
      const pDates=scheduleDates(plan.startDate,null,ph.durationDays,ph.startWeek,ph.endWeek);
      lines.push([pCode,ph.name,ph.phaseTag||'',ph.startWeek??'',ph.endWeek??'',ph.durationDays??'',pDates.start||'',pDates.due||'',ph.predecessor||'',ph.ownerResource||'','']);
      for(const dl of dlRows.filter(d=>d.phaseId===ph.id)){
        const dDates=scheduleDates(plan.startDate,dl.dayNumber,dl.durationDays,dl.startWeek,dl.endWeek,dl.startDate,dl.dueDate);
        lines.push([dl.wbsCode||'',dl.name,dl.workstream||ph.phaseTag||'',dl.startWeek??'',dl.endWeek??'',dl.durationDays??'',dDates.start||'',dDates.due||'',dl.predecessor||'',dl.ownerResource||'',dl.issueId||'']);
        for(const tk of tkRows.filter(t=>t.deliverableId===dl.id)){
          const tDates=scheduleDates(plan.startDate,tk.dayNumber,tk.durationDays,tk.startWeek,tk.endWeek);
          lines.push([tk.wbsCode||'',tk.name,tk.workstream||dl.workstream||'',tk.startWeek??'',tk.endWeek??'',tk.durationDays??'',tDates.start||'',tDates.due||'',tk.predecessor||'',tk.ownerResource||'',tk.issueId||'']);
        }
      }
    }
    return lines.map(row=>row.map(v=>{
      let s=String(v??'');
      if(/^[=+@-]/.test(s))s="'"+s;
      return '"'+s.replaceAll('"','""')+'"';
    }).join(',')).join('\r\n');
  });
  res.setHeader('Content-Type','text/csv; charset=utf-8');
  res.setHeader('Content-Disposition',`attachment; filename="${projectId.toLowerCase()}-wbs-plan.csv"`);
  res.send(csvBody);
});

plans.get('/plan-sample-template',(_req,res)=>{
  const buf=buildSamplePlanXlsx(WBS_DEFAULT_TEMPLATE);
  res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition','attachment; filename="WBS-Project-Plan-Sample-Template.xlsx"');
  res.send(buf);
});

plans.post('/projects/:id/phases',async(req,res)=>{
  const f=phaseSchema.parse(req.body);
  const projectId=String(req.params.id);
  const created=await transaction(async c=>{
    await access(c,req.user!,projectId,false,true);
    const plan=(await c.query('SELECT id FROM project_plans WHERE project_id=$1',[projectId])).rows[0];
    if(!plan)fail('Create a project plan before adding phases',400);
    const sort=Number((await c.query('SELECT COALESCE(max(sort),0)+1 AS n FROM project_phases WHERE plan_id=$1',[plan.id])).rows[0].n);
    const wbsCode=f.wbsCode||`${sort}.0`;
    const row=(await c.query(
      'INSERT INTO project_phases(plan_id,project_id,wbs_code,name,phase_tag,description,start_week,end_week,duration_days,predecessor,owner_resource,sort) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id,plan_id AS "planId",project_id AS "projectId",wbs_code AS "wbsCode",name,phase_tag AS "phaseTag",description,start_week AS "startWeek",end_week AS "endWeek",duration_days AS "durationDays",predecessor,owner_resource AS "ownerResource",sort',
      [plan.id,projectId,wbsCode,f.name,f.phaseTag||'',f.description,f.startWeek??null,f.endWeek??null,f.durationDays??null,f.predecessor||'',f.ownerResource||'',sort]
    )).rows[0];
    await audit(c,req,'project_phase_created',String(row.id),projectId,{name:f.name});
    await emitWorkspaceEvent(c,req.user!.organizationId,projectId);
    return row;
  });
  res.status(201).json(created);
});

plans.patch('/phases/:id',async(req,res)=>{
  const f=phaseSchema.partial().refine(v=>Object.keys(v).length>0).parse(req.body);
  const id=Number(req.params.id);
  const updated=await transaction(async c=>{
    const current=(await c.query('SELECT * FROM project_phases WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if(!current)fail('Phase not found');
    const p=await access(c,req.user!,current.project_id,false,true);
    const nextVisible=f.visibleStatuses===undefined?current.visible_statuses:(f.visibleStatuses===null?null:normalizeVisibleStatuses(p.workflow,f.visibleStatuses));
    const curStart=current.start_date?new Date(current.start_date).toISOString().slice(0,10):null;
    const curDue=current.due_date?new Date(current.due_date).toISOString().slice(0,10):null;
    const nextStart=f.startDate===undefined?curStart:f.startDate;
    const nextDue=f.dueDate===undefined?curDue:f.dueDate;
    if(nextStart&&nextDue&&nextDue<nextStart)fail('End date must be on or after start date',400);
    const row=(await c.query(
      'UPDATE project_phases SET wbs_code=$1,name=$2,phase_tag=$3,description=$4,start_date=$5,due_date=$6,start_week=$7,end_week=$8,duration_days=$9,predecessor=$10,owner_resource=$11,visible_statuses=$12 WHERE id=$13 RETURNING id,plan_id AS "planId",project_id AS "projectId",wbs_code AS "wbsCode",name,phase_tag AS "phaseTag",description,to_char(start_date,\'YYYY-MM-DD\') AS "startDate",to_char(due_date,\'YYYY-MM-DD\') AS "dueDate",start_week AS "startWeek",end_week AS "endWeek",duration_days AS "durationDays",predecessor,owner_resource AS "ownerResource",sort,visible_statuses AS "visibleStatuses"',
      [
        f.wbsCode??current.wbs_code,
        f.name??current.name,
        f.phaseTag??current.phase_tag,
        f.description??current.description,
        nextStart,
        nextDue,
        f.startWeek===undefined?current.start_week:f.startWeek,
        f.endWeek===undefined?current.end_week:f.endWeek,
        f.durationDays===undefined?current.duration_days:f.durationDays,
        f.predecessor??current.predecessor,
        f.ownerResource??current.owner_resource,
        nextVisible,
        id,
      ]
    )).rows[0];
    await audit(c,req,'project_phase_updated',String(id),current.project_id);
    await emitWorkspaceEvent(c,req.user!.organizationId,current.project_id);
    return row;
  });
  res.json(updated);
});

plans.delete('/phases/:id',async(req,res)=>{
  const id=Number(req.params.id);
  await transaction(async c=>{
    const current=(await c.query('SELECT * FROM project_phases WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if(!current)fail('Phase not found');
    await access(c,req.user!,current.project_id,false,true);
    await c.query('DELETE FROM project_phases WHERE id=$1',[id]);
    await audit(c,req,'project_phase_deleted',String(id),current.project_id);
    await emitWorkspaceEvent(c,req.user!.organizationId,current.project_id);
  });
  res.status(204).end();
});

plans.post('/phases/:id/deliverables',async(req,res)=>{
  const f=deliverableSchema.parse(req.body);
  const phaseId=Number(req.params.id);
  const created=await transaction(async c=>{
    const phase=(await c.query('SELECT * FROM project_phases WHERE id=$1',[phaseId])).rows[0];
    if(!phase)fail('Phase not found');
    const p=await access(c,req.user!,phase.project_id,false,true);
    const vis=f.visibleStatuses?normalizeVisibleStatuses(p.workflow,f.visibleStatuses):null;
    const assignees=f.assigneeIds?[...new Set(f.assigneeIds)]:[];
    if(assignees.length)await ensureProjectMembersForAssignees(c,p,assignees);
    const sort=Number((await c.query('SELECT COALESCE(max(sort),0)+1 AS n FROM project_deliverables WHERE phase_id=$1',[phaseId])).rows[0].n);
    const major=String(phase.wbs_code||'').replace(/\.0+$/,'')||String(phase.sort||1);
    const wbsCode=f.wbsCode||`${major}.${sort}`;
    if(f.startDate&&f.dueDate&&f.dueDate<f.startDate)fail('End date must be on or after start date',400);
    const row=(await c.query(
      'INSERT INTO project_deliverables(phase_id,project_id,wbs_code,name,description,start_date,due_date,workstream,clean_core,tags,assignee_ids,day_number,start_week,end_week,duration_days,predecessor,owner_resource,sort,visible_statuses) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id,phase_id AS "phaseId",project_id AS "projectId",wbs_code AS "wbsCode",name,description,to_char(start_date,\'YYYY-MM-DD\') AS "startDate",to_char(due_date,\'YYYY-MM-DD\') AS "dueDate",workstream,clean_core AS "cleanCore",tags,assignee_ids AS "assigneeIds",day_number AS "dayNumber",start_week AS "startWeek",end_week AS "endWeek",duration_days AS "durationDays",predecessor,owner_resource AS "ownerResource",issue_id AS "issueId",sort,visible_statuses AS "visibleStatuses"',
      [phaseId,phase.project_id,wbsCode,f.name,f.description,f.startDate||null,f.dueDate||null,f.workstream||phase.phase_tag||'',!!f.cleanCore,f.tags||[],assignees,f.dayNumber??null,f.startWeek??phase.start_week??null,f.endWeek??phase.end_week??null,f.durationDays??null,f.predecessor||'',f.ownerResource||'',sort,vis]
    )).rows[0];
    await audit(c,req,'project_deliverable_created',String(row.id),phase.project_id,{name:f.name,phaseId});
    await emitWorkspaceEvent(c,req.user!.organizationId,phase.project_id);
    return row;
  });
  res.status(201).json(created);
});

plans.patch('/deliverables/:id',async(req,res)=>{
  const f=deliverableSchema.partial().refine(v=>Object.keys(v).length>0).parse(req.body);
  const id=Number(req.params.id);
  const updated=await transaction(async c=>{
    const current=(await c.query('SELECT * FROM project_deliverables WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if(!current)fail('Deliverable not found');
    const p=await access(c,req.user!,current.project_id,false,true);
    const nextVis=f.visibleStatuses===undefined?current.visible_statuses:(f.visibleStatuses===null?null:normalizeVisibleStatuses(p.workflow,f.visibleStatuses));
    const curStart=current.start_date?new Date(current.start_date).toISOString().slice(0,10):null;
    const curDue=current.due_date?new Date(current.due_date).toISOString().slice(0,10):null;
    const nextStart=f.startDate===undefined?curStart:f.startDate;
    const nextDue=f.dueDate===undefined?curDue:f.dueDate;
    if(nextStart&&nextDue&&nextDue<nextStart)fail('End date must be on or after start date',400);
    const nextAssignees=f.assigneeIds===undefined?(current.assignee_ids||[]):[...new Set(f.assigneeIds)];
    if(f.assigneeIds!==undefined&&nextAssignees.length)await ensureProjectMembersForAssignees(c,p,nextAssignees);
    const row=(await c.query(
      'UPDATE project_deliverables SET wbs_code=$1,name=$2,description=$3,start_date=$4,due_date=$5,workstream=$6,clean_core=$7,tags=$8,assignee_ids=$9,day_number=$10,start_week=$11,end_week=$12,duration_days=$13,predecessor=$14,owner_resource=$15,visible_statuses=$16 WHERE id=$17 RETURNING id,phase_id AS "phaseId",project_id AS "projectId",wbs_code AS "wbsCode",name,description,to_char(start_date,\'YYYY-MM-DD\') AS "startDate",to_char(due_date,\'YYYY-MM-DD\') AS "dueDate",workstream,clean_core AS "cleanCore",tags,assignee_ids AS "assigneeIds",day_number AS "dayNumber",start_week AS "startWeek",end_week AS "endWeek",duration_days AS "durationDays",predecessor,owner_resource AS "ownerResource",issue_id AS "issueId",sort,visible_statuses AS "visibleStatuses"',
      [
        f.wbsCode??current.wbs_code,
        f.name??current.name,
        f.description??current.description,
        nextStart,
        nextDue,
        f.workstream??current.workstream,
        f.cleanCore===undefined?current.clean_core:f.cleanCore,
        f.tags===undefined?current.tags:f.tags,
        nextAssignees,
        f.dayNumber===undefined?current.day_number:f.dayNumber,
        f.startWeek===undefined?current.start_week:f.startWeek,
        f.endWeek===undefined?current.end_week:f.endWeek,
        f.durationDays===undefined?current.duration_days:f.durationDays,
        f.predecessor??current.predecessor,
        f.ownerResource??current.owner_resource,
        nextVis,
        id,
      ]
    )).rows[0];
    if(row.issueId){
      const plan=(await c.query('SELECT to_char(start_date,\'YYYY-MM-DD\') AS "startDate" FROM project_plans WHERE project_id=$1',[current.project_id])).rows[0];
      const dates=scheduleDates(plan?.startDate,row.dayNumber,row.durationDays,row.startWeek,row.endWeek,row.startDate,row.dueDate);
      if(f.assigneeIds!==undefined&&nextAssignees.length){
        await c.query('UPDATE issues SET title=$1,start_date=$2,due_date=$3,assignee=$4,assignee_ids=$5 WHERE id=$6',[row.name.slice(0,250),dates.start,dates.due,nextAssignees[0],nextAssignees,row.issueId]);
      }else{
        await c.query('UPDATE issues SET title=$1,start_date=$2,due_date=$3 WHERE id=$4',[row.name.slice(0,250),dates.start,dates.due,row.issueId]);
      }
    }
    await audit(c,req,'project_deliverable_updated',String(id),current.project_id);
    await emitWorkspaceEvent(c,req.user!.organizationId,current.project_id);
    return row;
  });
  res.json(updated);
});

const newStateSchema=z.object({
  name:z.string().trim().min(1).max(40),
  category:z.enum(['todo','progress','review','done']).default('progress'),
});

const delivStatusesSchema=z.object({
  visibleStatuses:z.array(z.string().trim().min(1).max(40)).min(1,'Select at least one status').max(20),
  newStates:z.array(newStateSchema).max(10).default([]),
}).strict();

async function appendWorkflowStatesSafely(
  c:PoolClient,
  projectId:string,
  newStates:z.infer<typeof newStateSchema>[],
  excludeDeliverableId?:number,
){
  const projRow=(await c.query('SELECT workflow FROM projects WHERE id=$1 FOR UPDATE',[projectId])).rows[0];
  const wf:{states:{name:string;category:string;wipLimit?:number}[];transitions:unknown[]}=projRow?.workflow||{states:[],transitions:[]};
  const prevNames=wf.states.map(s=>s.name);
  const additions=newStates.filter(ns=>!wf.states.some(s=>s.name.toLowerCase()===ns.name.toLowerCase()));
  if(!additions.length)return {workflow:wf,addedNames:[] as string[]};
  if(prevNames.length){
    if(excludeDeliverableId){
      await c.query(
        'UPDATE project_deliverables SET visible_statuses=$1 WHERE project_id=$2 AND id<>$3 AND visible_statuses IS NULL',
        [prevNames,projectId,excludeDeliverableId]
      );
    }else{
      await c.query(
        'UPDATE project_deliverables SET visible_statuses=$1 WHERE project_id=$2 AND visible_statuses IS NULL',
        [prevNames,projectId]
      );
    }
  }
  const nextStates=[...wf.states];
  for(const ns of additions){
    if(ns.category==='todo'){
      let lastTodo=-1;
      for(let i=0;i<nextStates.length;i++)if(nextStates[i].category==='todo')lastTodo=i;
      nextStates.splice(lastTodo+1,0,{name:ns.name,category:ns.category});
    }else if(ns.category!=='done'){
      const doneIdx=nextStates.findIndex(s=>s.category==='done');
      if(doneIdx>=0)nextStates.splice(doneIdx,0,{name:ns.name,category:ns.category});
      else nextStates.push({name:ns.name,category:ns.category});
    }else{
      nextStates.push({name:ns.name,category:ns.category});
    }
  }
  const nextWf={...wf,states:nextStates};
  const doneNames=nextStates.filter(s=>s.category==='done').map(s=>s.name);
  await c.query('UPDATE projects SET workflow=$1,done_statuses=$2 WHERE id=$3',[JSON.stringify(nextWf),doneNames,projectId]);
  return {workflow:nextWf,addedNames:additions.map(a=>a.name)};
}

plans.post('/projects/:id/workflow/add-states',async(req,res)=>{
  const f=z.object({newStates:z.array(newStateSchema).min(1).max(10)}).strict().parse(req.body);
  const projectId=String(req.params.id);
  const out=await transaction(async c=>{
    await access(c,req.user!,projectId,false,true);
    const {workflow,addedNames}=await appendWorkflowStatesSafely(c,projectId,f.newStates);
    await audit(c,req,'workflow_states_added',projectId,projectId,{addedNames});
    await emitWorkspaceEvent(c,req.user!.organizationId,projectId);
    return {workflow,addedNames};
  });
  res.json(out);
});

plans.patch('/phases/:id/statuses',async(req,res)=>{
  const f=delivStatusesSchema.parse(req.body);
  const id=Number(req.params.id);
  const updated=await transaction(async c=>{
    const current=(await c.query('SELECT * FROM project_phases WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if(!current)fail('Phase not found');
    const p=await access(c,req.user!,current.project_id,false,true);
    const {workflow,addedNames}=await appendWorkflowStatesSafely(c,current.project_id,f.newStates);
    if(addedNames.length)p.workflow=workflow;
    const nextVis=normalizeVisibleStatuses(p.workflow,f.visibleStatuses);
    const row=(await c.query(
      'UPDATE project_phases SET visible_statuses=$1 WHERE id=$2 RETURNING id,plan_id AS "planId",project_id AS "projectId",visible_statuses AS "visibleStatuses"',
      [nextVis,id]
    )).rows[0];
    await audit(c,req,'project_phase_statuses_updated',String(id),current.project_id,{visibleStatuses:nextVis,addedStates:addedNames});
    await emitWorkspaceEvent(c,req.user!.organizationId,current.project_id);
    return row;
  });
  res.json(updated);
});

plans.patch('/deliverables/:id/statuses',async(req,res)=>{
  const f=delivStatusesSchema.parse(req.body);
  const id=Number(req.params.id);
  const updated=await transaction(async c=>{
    const current=(await c.query('SELECT * FROM project_deliverables WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if(!current)fail('Deliverable not found');
    const p=await access(c,req.user!,current.project_id,false,true);
    const {workflow,addedNames}=await appendWorkflowStatesSafely(c,current.project_id,f.newStates,id);
    if(addedNames.length)p.workflow=workflow;
    const nextVis=normalizeVisibleStatuses(p.workflow,f.visibleStatuses);
    const row=(await c.query(
      'UPDATE project_deliverables SET visible_statuses=$1 WHERE id=$2 RETURNING id,phase_id AS "phaseId",project_id AS "projectId",visible_statuses AS "visibleStatuses"',
      [nextVis,id]
    )).rows[0];
    await audit(c,req,'project_deliverable_statuses_updated',String(id),current.project_id,{visibleStatuses:nextVis,addedStates:addedNames});
    await emitWorkspaceEvent(c,req.user!.organizationId,current.project_id);
    return row;
  });
  res.json(updated);
});

plans.delete('/deliverables/:id',async(req,res)=>{
  const id=Number(req.params.id);
  await transaction(async c=>{
    const current=(await c.query('SELECT * FROM project_deliverables WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if(!current)fail('Deliverable not found');
    await access(c,req.user!,current.project_id,false,true);
    await c.query('DELETE FROM project_deliverables WHERE id=$1',[id]);
    await audit(c,req,'project_deliverable_deleted',String(id),current.project_id);
    await emitWorkspaceEvent(c,req.user!.organizationId,current.project_id);
  });
  res.status(204).end();
});

plans.post('/deliverables/:id/tasks',async(req,res)=>{
  const f=planTaskSchema.parse(req.body);
  const deliverableId=Number(req.params.id);
  const created=await transaction(async c=>{
    const dl=(await c.query('SELECT * FROM project_deliverables WHERE id=$1',[deliverableId])).rows[0];
    if(!dl)fail('Deliverable not found');
    await access(c,req.user!,dl.project_id,false,true);
    const sort=Number((await c.query('SELECT COALESCE(max(sort),0)+1 AS n FROM project_plan_tasks WHERE deliverable_id=$1',[deliverableId])).rows[0].n);
    const wbsCode=f.wbsCode||(dl.wbs_code?`${dl.wbs_code}.${sort}`:String(sort));
    const row=(await c.query(
      'INSERT INTO project_plan_tasks(deliverable_id,phase_id,project_id,wbs_code,name,workstream,clean_core,tags,day_number,start_week,end_week,duration_days,predecessor,owner_resource,assignee_id,sort) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id,deliverable_id AS "deliverableId",phase_id AS "phaseId",project_id AS "projectId",wbs_code AS "wbsCode",name,workstream,clean_core AS "cleanCore",tags,day_number AS "dayNumber",start_week AS "startWeek",end_week AS "endWeek",duration_days AS "durationDays",predecessor,owner_resource AS "ownerResource",assignee_id AS "assigneeId",issue_id AS "issueId",sort',
      [deliverableId,dl.phase_id,dl.project_id,wbsCode,f.name,f.workstream||dl.workstream||'',f.cleanCore,f.tags||[],f.dayNumber??null,f.startWeek??dl.start_week??null,f.endWeek??dl.end_week??null,f.durationDays??null,f.predecessor||'',f.ownerResource||dl.owner_resource||'',f.assigneeId??null,sort]
    )).rows[0];
    await audit(c,req,'project_plan_task_created',String(row.id),dl.project_id,{name:f.name});
    await emitWorkspaceEvent(c,req.user!.organizationId,dl.project_id);
    return row;
  });
  res.status(201).json(created);
});

plans.patch('/plan-tasks/:id',async(req,res)=>{
  const f=planTaskSchema.partial().refine(v=>Object.keys(v).length>0).parse(req.body);
  const id=Number(req.params.id);
  const updated=await transaction(async c=>{
    const cur=(await c.query('SELECT * FROM project_plan_tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if(!cur)fail('Plan task not found');
    await access(c,req.user!,cur.project_id,false,true);
    const row=(await c.query(
      'UPDATE project_plan_tasks SET wbs_code=$1,name=$2,workstream=$3,clean_core=$4,tags=$5,day_number=$6,start_week=$7,end_week=$8,duration_days=$9,predecessor=$10,owner_resource=$11,assignee_id=$12 WHERE id=$13 RETURNING id,deliverable_id AS "deliverableId",phase_id AS "phaseId",project_id AS "projectId",wbs_code AS "wbsCode",name,workstream,clean_core AS "cleanCore",tags,day_number AS "dayNumber",start_week AS "startWeek",end_week AS "endWeek",duration_days AS "durationDays",predecessor,owner_resource AS "ownerResource",assignee_id AS "assigneeId",issue_id AS "issueId",sort',
      [
        f.wbsCode??cur.wbs_code,
        f.name??cur.name,
        f.workstream??cur.workstream,
        f.cleanCore===undefined?cur.clean_core:f.cleanCore,
        f.tags===undefined?cur.tags:f.tags,
        f.dayNumber===undefined?cur.day_number:f.dayNumber,
        f.startWeek===undefined?cur.start_week:f.startWeek,
        f.endWeek===undefined?cur.end_week:f.endWeek,
        f.durationDays===undefined?cur.duration_days:f.durationDays,
        f.predecessor??cur.predecessor,
        f.ownerResource??cur.owner_resource,
        f.assigneeId===undefined?cur.assignee_id:f.assigneeId,
        id,
      ]
    )).rows[0];
    if(row.issueId){
      const plan=(await c.query('SELECT to_char(start_date,\'YYYY-MM-DD\') AS "startDate" FROM project_plans WHERE project_id=$1',[cur.project_id])).rows[0];
      const dates=scheduleDates(plan?.startDate,row.dayNumber,row.durationDays,row.startWeek,row.endWeek);
      await c.query(
        'UPDATE issues SET title=$1,start_date=$2,due_date=$3,assignee=COALESCE($4,assignee),labels=$5 WHERE id=$6',
        [row.name.slice(0,250),dates.start,dates.due,row.assigneeId,row.tags||[],row.issueId]
      );
    }
    await audit(c,req,'project_plan_task_updated',String(id),cur.project_id);
    await emitWorkspaceEvent(c,req.user!.organizationId,cur.project_id);
    return row;
  });
  res.json(updated);
});

plans.delete('/plan-tasks/:id',async(req,res)=>{
  const id=Number(req.params.id);
  await transaction(async c=>{
    const cur=(await c.query('SELECT * FROM project_plan_tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if(!cur)fail('Plan task not found');
    await access(c,req.user!,cur.project_id,false,true);
    await c.query('DELETE FROM project_plan_tasks WHERE id=$1',[id]);
    await audit(c,req,'project_plan_task_deleted',String(id),cur.project_id);
    await emitWorkspaceEvent(c,req.user!.organizationId,cur.project_id);
  });
  res.status(204).end();
});

async function createBoardIssueForTask(c:PoolClient,req:any,project:any,planStart:string|null,task:any){
  if(task.issue_id)return task.issue_id as string;
  const states:(Array<{name:string;category:string}>)=project.workflow?.states||[];
  const dlRow=task.deliverable_id?(await c.query('SELECT visible_statuses FROM project_deliverables WHERE id=$1',[task.deliverable_id])).rows[0]:null;
  const visible=Array.isArray(dlRow?.visible_statuses)&&dlRow.visible_statuses.length?dlRow.visible_statuses:null;
  const filteredStates=visible?states.filter(s=>visible.includes(s.name)):states;
  const todoState=filteredStates.find(s=>s.category==='todo')?.name||filteredStates[0]?.name||states.find(s=>s.category==='todo')?.name||states[0]?.name||'To do';
  const issueType=(project.issue_types||[]).includes('Task')?'Task':(project.issue_types?.[0]||'Task');
  const assignee=task.assignee_id??req.user!.memberId;
  await ensureProjectMembersForAssignees(c,project,[assignee]);
  const dates=scheduleDates(planStart,task.day_number,task.duration_days,task.start_week,task.end_week);
  const counter=(await c.query('UPDATE projects SET next_issue=next_issue+1 WHERE id=$1 RETURNING next_issue-1 AS n',[project.id])).rows[0];
  const issueId=`${project.id}-${counter.n}`;
  const desc=[
    task.wbs_code?`WBS ID: ${task.wbs_code}`:'',
    task.workstream?`Phase: ${task.workstream}`:'',
    task.predecessor?`Predecessor: ${task.predecessor}`:'',
    task.owner_resource?`Owner / Resource: ${task.owner_resource}`:'',
    task.clean_core?'Clean Core aligned':'',
  ].filter(Boolean).join('\n');
  await c.query(
    'INSERT INTO issues(id,project_id,title,description,type,status,priority,assignee,assignee_ids,points,due_date,labels,phase_id,deliverable_id,reporter_id,start_date,position) VALUES($1,$2,$3,$4,$5,$6,\'Medium\',$7,ARRAY[$7]::integer[],0,$8,$9,$10,$11,$12,$13,COALESCE((SELECT max(position)+1 FROM issues WHERE project_id=$2::varchar),1))',
    [issueId,project.id,task.name.slice(0,250),desc,issueType,todoState,assignee,dates.due,task.tags||[],task.phase_id,task.deliverable_id,req.user!.id,dates.start]
  );
  await c.query('INSERT INTO issue_transitions(issue_id,to_status,actor_id) VALUES($1,$2,$3)',[issueId,todoState,req.user!.id]);
  await c.query('UPDATE project_plan_tasks SET issue_id=$1 WHERE id=$2',[issueId,task.id]);
  return issueId;
}

async function createBoardIssueForDeliverable(c:PoolClient,req:any,project:any,planStart:string|null,dl:any){
  if(dl.issue_id)return dl.issue_id as string;
  const visible=Array.isArray(dl.visible_statuses)&&dl.visible_statuses.length?dl.visible_statuses:null;
  const states:(Array<{name:string;category:string}>)=project.workflow?.states||[];
  const filteredStates=visible?states.filter(s=>visible.includes(s.name)):states;
  const todoState=filteredStates.find(s=>s.category==='todo')?.name||filteredStates[0]?.name||states[0]?.name||'To do';
  const issueType=(project.issue_types||[]).includes('Task')?'Task':(project.issue_types?.[0]||'Task');
  const dlAssignees=Array.isArray(dl.assignee_ids)&&dl.assignee_ids.length?dl.assignee_ids.map(Number):[req.user!.memberId];
  await ensureProjectMembersForAssignees(c,project,dlAssignees);
  const assignee=dlAssignees[0];
  const startStr=dl.start_date?new Date(dl.start_date).toISOString().slice(0,10):null;
  const dueStr=dl.due_date?new Date(dl.due_date).toISOString().slice(0,10):null;
  const dates=scheduleDates(planStart,dl.day_number,dl.duration_days,dl.start_week,dl.end_week,startStr,dueStr);
  const counter=(await c.query('UPDATE projects SET next_issue=next_issue+1 WHERE id=$1 RETURNING next_issue-1 AS n',[project.id])).rows[0];
  const issueId=`${project.id}-${counter.n}`;
  const desc=[
    dl.wbs_code?`WBS ID: ${dl.wbs_code}`:'',
    dl.workstream?`Phase: ${dl.workstream}`:'',
    dl.predecessor?`Predecessor: ${dl.predecessor}`:'',
    dl.owner_resource?`Owner / Resource: ${dl.owner_resource}`:'',
  ].filter(Boolean).join('\n');
  await c.query(
    'INSERT INTO issues(id,project_id,title,description,type,status,priority,assignee,assignee_ids,points,due_date,labels,phase_id,deliverable_id,reporter_id,start_date,position) VALUES($1,$2,$3,$4,$5,$6,\'Medium\',$7,$8::integer[],0,$9,$10,$11,$12,$13,$14,COALESCE((SELECT max(position)+1 FROM issues WHERE project_id=$2::varchar),1))',
    [issueId,project.id,dl.name.slice(0,250),desc,issueType,todoState,assignee,dlAssignees,dates.due,dl.tags||[],dl.phase_id,dl.id,req.user!.id,dates.start]
  );
  await c.query('INSERT INTO issue_transitions(issue_id,to_status,actor_id) VALUES($1,$2,$3)',[issueId,todoState,req.user!.id]);
  await c.query('UPDATE project_deliverables SET issue_id=$1 WHERE id=$2',[issueId,dl.id]);
  return issueId;
}

plans.post('/plan-tasks/:id/push-to-board',async(req,res)=>{
  const id=Number(req.params.id);
  const result=await transaction(async c=>{
    const tk=(await c.query('SELECT * FROM project_plan_tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if(!tk)fail('Plan task not found');
    const p=await access(c,req.user!,tk.project_id,false,true);
    const plan=(await c.query('SELECT to_char(start_date,\'YYYY-MM-DD\') AS "startDate" FROM project_plans WHERE project_id=$1',[tk.project_id])).rows[0];
    const issueId=await createBoardIssueForTask(c,req,p,plan?.startDate||null,tk);
    await c.query('INSERT INTO activity(action,project_id,actor_id,organization_id) VALUES($1,$2,$3,$4)',[`${issueId} added to Board from Project Plan: ${tk.name}`,tk.project_id,req.user!.id,req.user!.organizationId]);
    await emitWorkspaceEvent(c,req.user!.organizationId,tk.project_id);
    return {issueId};
  });
  res.json(result);
});

plans.post('/deliverables/:id/push-to-board',async(req,res)=>{
  const deliverableId=Number(req.params.id);
  const result=await transaction(async c=>{
    const dl=(await c.query('SELECT * FROM project_deliverables WHERE id=$1 FOR UPDATE',[deliverableId])).rows[0];
    if(!dl)fail('Deliverable not found');
    const p=await access(c,req.user!,dl.project_id,false,true);
    const plan=(await c.query('SELECT to_char(start_date,\'YYYY-MM-DD\') AS "startDate" FROM project_plans WHERE project_id=$1',[dl.project_id])).rows[0];
    const tasks=(await c.query('SELECT * FROM project_plan_tasks WHERE deliverable_id=$1 ORDER BY sort,id FOR UPDATE',[deliverableId])).rows;
    const createdIds:string[]=[];
    if(tasks.length){
      for(const tk of tasks){
        if(!tk.issue_id){
          createdIds.push(await createBoardIssueForTask(c,req,p,plan?.startDate||null,tk));
        }
      }
    }else if(!dl.issue_id){
      createdIds.push(await createBoardIssueForDeliverable(c,req,p,plan?.startDate||null,dl));
    }
    if(createdIds.length){
      await c.query('INSERT INTO activity(action,project_id,actor_id,organization_id) VALUES($1,$2,$3,$4)',[`Pushed ${createdIds.length} WBS item(s) from "${dl.name}" to Board`,dl.project_id,req.user!.id,req.user!.organizationId]);
      await emitWorkspaceEvent(c,req.user!.organizationId,dl.project_id);
    }
    return {createdCount:createdIds.length,issueIds:createdIds};
  });
  res.json(result);
});

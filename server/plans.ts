import {Router} from 'express';
import {z} from 'zod';
import {transaction} from './db.js';
import {access,audit,fail} from './security.js';
import type {PoolClient} from 'pg';

export const plans=Router();

const planSchema=z.object({
  name:z.string().trim().min(1).max(120),
  description:z.string().trim().max(3000).default(''),
  visibleStatuses:z.array(z.string().trim().min(1).max(40)).min(1,'Select at least one board column').max(20),
}).strict();

const phaseSchema=z.object({
  name:z.string().trim().min(1).max(120),
  description:z.string().trim().max(2000).default(''),
}).strict();

const deliverableSchema=z.object({
  name:z.string().trim().min(1).max(160),
  description:z.string().trim().max(2000).default(''),
  dueDate:z.iso.date().nullable().optional(),
}).strict();

function normalizeVisibleStatuses(projectWorkflow:{states?:{name:string}[]}|undefined,requested:string[]){
  const valid=(projectWorkflow?.states||[]).map(s=>s.name);
  if(!valid.length)return [...new Set(requested)];
  const allowed=new Set(valid);
  const filtered=[...new Set(requested)].filter(s=>allowed.has(s));
  if(!filtered.length)fail('Select at least one valid workflow column',400);
  // Preserve workflow order
  return valid.filter(s=>filtered.includes(s));
}

async function emitWorkspaceEvent(c:PoolClient,orgId:number,projectId:string){
  await c.query("SELECT pg_notify('projectflow_events',$1)",[JSON.stringify({organizationId:orgId,projectId})]);
}

plans.post('/projects/:id/plan',async(req,res)=>{
  const f=planSchema.parse(req.body);
  const projectId=String(req.params.id);
  const created=await transaction(async c=>{
    const p=await access(c,req.user!,projectId,false,true);
    const existing=await c.query('SELECT id FROM project_plans WHERE project_id=$1',[projectId]);
    if(existing.rowCount)fail('Only one project plan is allowed per project',409);
    const visibleStatuses=normalizeVisibleStatuses(p.workflow,f.visibleStatuses);
    const row=(await c.query(
      'INSERT INTO project_plans(project_id,organization_id,name,description,visible_statuses,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,project_id AS "projectId",name,description,visible_statuses AS "visibleStatuses",created_at AS "createdAt"',
      [projectId,req.user!.organizationId,f.name,f.description,visibleStatuses,req.user!.id]
    )).rows[0];
    await audit(c,req,'project_plan_created',String(row.id),projectId,{name:f.name});
    await emitWorkspaceEvent(c,req.user!.organizationId,projectId);
    return row;
  });
  res.status(201).json(created);
});

plans.patch('/projects/:id/plan',async(req,res)=>{
  const f=planSchema.partial().refine(v=>Object.keys(v).length>0,'Provide fields to update').parse(req.body);
  const projectId=String(req.params.id);
  const updated=await transaction(async c=>{
    const p=await access(c,req.user!,projectId,false,true);
    const current=(await c.query('SELECT * FROM project_plans WHERE project_id=$1 FOR UPDATE',[projectId])).rows[0];
    if(!current)fail('Project plan not found');
    const visibleStatuses=f.visibleStatuses?normalizeVisibleStatuses(p.workflow,f.visibleStatuses):current.visible_statuses;
    const row=(await c.query(
      'UPDATE project_plans SET name=$1,description=$2,visible_statuses=$3,updated_at=now() WHERE id=$4 RETURNING id,project_id AS "projectId",name,description,visible_statuses AS "visibleStatuses",created_at AS "createdAt"',
      [f.name??current.name,f.description??current.description,visibleStatuses,current.id]
    )).rows[0];
    await audit(c,req,'project_plan_updated',String(row.id),projectId);
    await emitWorkspaceEvent(c,req.user!.organizationId,projectId);
    return row;
  });
  res.json(updated);
});

plans.post('/projects/:id/phases',async(req,res)=>{
  const f=phaseSchema.parse(req.body);
  const projectId=String(req.params.id);
  const created=await transaction(async c=>{
    await access(c,req.user!,projectId,false,true);
    const plan=(await c.query('SELECT id FROM project_plans WHERE project_id=$1',[projectId])).rows[0];
    if(!plan)fail('Create a project plan before adding phases',400);
    const sort=Number((await c.query('SELECT COALESCE(max(sort),0)+1 AS n FROM project_phases WHERE plan_id=$1',[plan.id])).rows[0].n);
    const row=(await c.query(
      'INSERT INTO project_phases(plan_id,project_id,name,description,sort) VALUES($1,$2,$3,$4,$5) RETURNING id,plan_id AS "planId",project_id AS "projectId",name,description,sort',
      [plan.id,projectId,f.name,f.description,sort]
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
    await access(c,req.user!,current.project_id,false,true);
    const row=(await c.query(
      'UPDATE project_phases SET name=$1,description=$2 WHERE id=$3 RETURNING id,plan_id AS "planId",project_id AS "projectId",name,description,sort',
      [f.name??current.name,f.description??current.description,id]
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
    await access(c,req.user!,phase.project_id,false,true);
    const sort=Number((await c.query('SELECT COALESCE(max(sort),0)+1 AS n FROM project_deliverables WHERE phase_id=$1',[phaseId])).rows[0].n);
    const row=(await c.query(
      'INSERT INTO project_deliverables(phase_id,project_id,name,description,due_date,sort) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,phase_id AS "phaseId",project_id AS "projectId",name,description,to_char(due_date,\'YYYY-MM-DD\') AS "dueDate",sort',
      [phaseId,phase.project_id,f.name,f.description,f.dueDate||null,sort]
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
    await access(c,req.user!,current.project_id,false,true);
    const row=(await c.query(
      'UPDATE project_deliverables SET name=$1,description=$2,due_date=$3 WHERE id=$4 RETURNING id,phase_id AS "phaseId",project_id AS "projectId",name,description,to_char(due_date,\'YYYY-MM-DD\') AS "dueDate",sort',
      [f.name??current.name,f.description??current.description,f.dueDate===undefined?current.due_date:f.dueDate,id]
    )).rows[0];
    await audit(c,req,'project_deliverable_updated',String(id),current.project_id);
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

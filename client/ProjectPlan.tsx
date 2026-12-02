import {useEffect,useState} from 'react';
import type {Client,Issue,Project,ProjectDeliverable,ProjectPhase,ProjectPlan} from './types';
import {statuses as defaultStatuses} from './types';

type Requester=<T>(path:string,method?:string,body?:unknown)=>Promise<T>;

export function ProjectPlanPage({
  project,
  plan,
  client,
  issues,
  canManage,
  request,
  refresh,
  onBackToProjects,
  onOpenBoard,
  onToast,
}:{
  project:Project|undefined;
  plan:ProjectPlan|undefined;
  client:Client|undefined;
  issues:Issue[];
  canManage:boolean;
  request:Requester;
  refresh:()=>Promise<void>;
  onBackToProjects:()=>void;
  onOpenBoard:(phaseId?:number|'',deliverableId?:number|'')=>void;
  onToast:(msg:string)=>void;
}){
  const workflowStatuses=project?.workflow?.states.map(s=>s.name)||[...defaultStatuses];
  const [name,setName]=useState('');
  const [description,setDescription]=useState('');
  const [visibleStatuses,setVisibleStatuses]=useState<string[]>(workflowStatuses);
  const [editingPlan,setEditingPlan]=useState(false);

  const [phaseName,setPhaseName]=useState('');
  const [phaseDesc,setPhaseDesc]=useState('');
  const [addingDeliverableFor,setAddingDeliverableFor]=useState<number|null>(null);
  const [delivName,setDelivName]=useState('');
  const [delivDue,setDelivDue]=useState('');

  const [editingPhase,setEditingPhase]=useState<ProjectPhase|null>(null);
  const [editingDeliv,setEditingDeliv]=useState<ProjectDeliverable|null>(null);

  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');

  useEffect(()=>{
    if(plan){
      setName(plan.name);
      setDescription(plan.description||'');
      setVisibleStatuses(plan.visibleStatuses?.length?plan.visibleStatuses:workflowStatuses);
    }else{
      setName(project?`${project.name} Plan`:'');
      setDescription('');
      setVisibleStatuses(workflowStatuses);
    }
    setEditingPlan(false);
    setAddingDeliverableFor(null);
    setEditingPhase(null);
    setEditingDeliv(null);
    setError('');
  },[project?.id,plan?.id,plan?.name,plan?.description,JSON.stringify(plan?.visibleStatuses||[])]);

  if(!project){
    return <div className="panel"><div className="empty">Select a project from Projects to view or create its Project Plan.</div></div>;
  }

  function toggleStatusTile(st:string){
    setVisibleStatuses(prev=>{
      if(prev.includes(st)){
        if(prev.length<=1)return prev;
        return prev.filter(s=>s!==st);
      }
      return workflowStatuses.filter(s=>prev.includes(s)||s===st);
    });
  }

  async function run(fn:()=>Promise<void>,toastMsg?:string){
    setBusy(true);
    setError('');
    try{
      await fn();
      await refresh();
      if(toastMsg)onToast(toastMsg);
    }catch(e){
      setError((e as Error).message);
    }finally{
      setBusy(false);
    }
  }

  const projectIssues=issues.filter(i=>i.project===project.id);

  return <div className="plan-page">
    <div className="pagehead">
      <div>
        <div className="eyebrow">
          <span>Projects</span> › <span>{project.name}</span> › <strong>Project Plan</strong>
        </div>
        <h1>{project.name} — Project Plan</h1>
        <p>{client?`${client.name} · `:''}{project.description||'Structure phases, deliverables, and customize board status tiles.'}</p>
      </div>
      <div className="actions">
        <button onClick={onBackToProjects}>← Back to Projects</button>
        <button className="primary" onClick={()=>onOpenBoard('','')}>Open Board →</button>
      </div>
    </div>

    {error&&<div className="errorbanner" role="alert">{error}<button onClick={()=>setError('')}>Dismiss</button></div>}

    {!plan?(
      canManage?(
        <section className="panel plan-card">
          <div className="panelhead">
            <h2>Create Project Plan <small>One project plan is allowed per project. Define the plan name and choose which Board tiles should appear.</small></h2>
            <span className="plan-limit-badge">1 Plan / Project</span>
          </div>
          <form className="plan-form" onSubmit={e=>{
            e.preventDefault();
            if(!busy)void run(async()=>{
              await request('/projects/'+encodeURIComponent(project.id)+'/plan','POST',{name,description,visibleStatuses});
            },'Project plan created');
          }}>
            <label>Plan name
              <input required maxLength={120} value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Phase-wise Delivery Plan"/>
            </label>
            <label>Plan overview
              <textarea rows={3} maxLength={3000} value={description} onChange={e=>setDescription(e.target.value)} placeholder="Goals, scope, or delivery notes…"/>
            </label>
            <div className="plan-tiles-box">
              <div className="plan-tiles-head">
                <strong>Customize Board Status Tiles</strong>
                <small>Choose which status columns ({workflowStatuses.join(', ')}) appear on the Board for tasks in this project.</small>
              </div>
              <div className="plan-tile-grid">
                {workflowStatuses.map(st=>{
                  const on=visibleStatuses.includes(st);
                  return <button type="button" key={st} className={'plan-tile-toggle'+(on?' on':'')} onClick={()=>toggleStatusTile(st)} aria-pressed={on}>
                    <span className={'assign-check'+(on?' on':'')}>{on?'✓':''}</span>
                    <span>{st}</span>
                  </button>;
                })}
              </div>
            </div>
            <div className="actions">
              <button className="primary" disabled={busy||!name.trim()}>{busy?'Creating…':'Create Project Plan'}</button>
            </div>
          </form>
        </section>
      ):(
        <section className="panel"><div className="empty">No project plan has been created for <strong>{project.name}</strong> yet. Ask a manager or administrator to set up the plan.</div></section>
      )
    ):(
      <>
        <section className="panel plan-card">
          <div className="panelhead">
            <div>
              <h2>{plan.name} <span className="plan-limit-badge">Active Project Plan (1 / project)</span></h2>
              <small>{plan.description||'No plan overview provided.'}</small>
            </div>
            {canManage&&<div className="actions">
              <button onClick={()=>setEditingPlan(!editingPlan)}>{editingPlan?'Cancel edit':'✎ Edit plan & Board tiles'}</button>
            </div>}
          </div>

          {editingPlan&&canManage?(
            <form className="plan-form" onSubmit={e=>{
              e.preventDefault();
              if(!busy)void run(async()=>{
                await request('/projects/'+encodeURIComponent(project.id)+'/plan','PATCH',{name,description,visibleStatuses});
                setEditingPlan(false);
              },'Project plan updated');
            }}>
              <label>Plan name
                <input required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/>
              </label>
              <label>Plan overview
                <textarea rows={2} maxLength={3000} value={description} onChange={e=>setDescription(e.target.value)}/>
              </label>
              <div className="plan-tiles-box">
                <div className="plan-tiles-head">
                  <strong>Customize Board Status Tiles</strong>
                  <small>Toggle which status tiles show on the Board ({visibleStatuses.length} of {workflowStatuses.length} selected).</small>
                </div>
                <div className="plan-tile-grid">
                  {workflowStatuses.map(st=>{
                    const on=visibleStatuses.includes(st);
                    return <button type="button" key={st} className={'plan-tile-toggle'+(on?' on':'')} onClick={()=>toggleStatusTile(st)} aria-pressed={on}>
                      <span className={'assign-check'+(on?' on':'')}>{on?'✓':''}</span>
                      <span>{st}</span>
                    </button>;
                  })}
                </div>
              </div>
              <div className="actions">
                <button type="button" disabled={busy} onClick={()=>setEditingPlan(false)}>Cancel</button>
                <button className="primary" disabled={busy||!name.trim()}>{busy?'Saving…':'Save plan changes'}</button>
              </div>
            </form>
          ):(
            <div className="plan-tile-summary">
              <span className="plan-tile-label">Visible Board tiles:</span>
              {workflowStatuses.map(st=>{
                const active=plan.visibleStatuses.includes(st);
                return <span key={st} className={'plan-tile-chip '+(active?'on':'off')}>{active?'✓ ':'✕ '}{st}</span>;
              })}
            </div>
          )}
        </section>

        <section className="panel plan-card">
          <div className="panelhead">
            <h2>Phases & Deliverables <small>{plan.phases.length} phase(s) · {plan.phases.reduce((n,p)=>n+p.deliverables.length,0)} deliverable(s)</small></h2>
          </div>

          {canManage&&<form className="plan-add-phase" onSubmit={e=>{
            e.preventDefault();
            if(!busy&&phaseName.trim())void run(async()=>{
              await request('/projects/'+encodeURIComponent(project.id)+'/phases','POST',{name:phaseName.trim(),description:phaseDesc.trim()});
              setPhaseName('');setPhaseDesc('');
            },'Phase added');
          }}>
            <input required maxLength={120} placeholder="New phase name (e.g. Phase 1: Discovery)" value={phaseName} onChange={e=>setPhaseName(e.target.value)}/>
            <input maxLength={2000} placeholder="Phase description (optional)" value={phaseDesc} onChange={e=>setPhaseDesc(e.target.value)}/>
            <button className="primary" disabled={busy||!phaseName.trim()}>＋ Add Phase</button>
          </form>}

          {!plan.phases.length&&<div className="empty">No phases yet. Add Phase 1 above to start organizing deliverables.</div>}

          <div className="phase-list">
            {plan.phases.map((phase,idx)=>{
              const phaseIssues=projectIssues.filter(i=>i.phaseId===phase.id);
              const isEditingThisPhase=editingPhase?.id===phase.id;
              return <div className="phase-card" key={phase.id}>
                <div className="phase-head">
                  {isEditingThisPhase?(
                    <form className="phase-edit-inline" onSubmit={e=>{
                      e.preventDefault();
                      if(!busy)void run(async()=>{
                        await request('/phases/'+phase.id,'PATCH',{name:editingPhase.name,description:editingPhase.description});
                        setEditingPhase(null);
                      },'Phase updated');
                    }}>
                      <input required maxLength={120} value={editingPhase.name} onChange={e=>setEditingPhase({...editingPhase,name:e.target.value})}/>
                      <input maxLength={2000} placeholder="Description" value={editingPhase.description} onChange={e=>setEditingPhase({...editingPhase,description:e.target.value})}/>
                      <button className="primary" disabled={busy}>Save</button>
                      <button type="button" onClick={()=>setEditingPhase(null)}>Cancel</button>
                    </form>
                  ):(
                    <>
                      <div>
                        <span className="phase-index">Phase {idx+1}</span>
                        <h3>{phase.name}</h3>
                        {phase.description&&<p>{phase.description}</p>}
                      </div>
                      <div className="actions">
                        <span className="plan-count-pill">{phaseIssues.length} task(s)</span>
                        <button onClick={()=>onOpenBoard(phase.id,'')}>View in Board →</button>
                        {canManage&&<>
                          <button onClick={()=>{setAddingDeliverableFor(addingDeliverableFor===phase.id?null:phase.id);setDelivName('');setDelivDue('')}}>＋ Deliverable</button>
                          <button className="textbtn" onClick={()=>setEditingPhase(phase)}>Edit</button>
                          <button className="textbtn danger" disabled={busy} onClick={()=>{if(window.confirm(`Delete phase "${phase.name}" and its deliverables?`))void run(async()=>{await request('/phases/'+phase.id,'DELETE')},'Phase deleted')}}>Delete</button>
                        </>}
                      </div>
                    </>
                  )}
                </div>

                {addingDeliverableFor===phase.id&&canManage&&<form className="deliv-add-form" onSubmit={e=>{
                  e.preventDefault();
                  if(!busy&&delivName.trim())void run(async()=>{
                    await request('/phases/'+phase.id+'/deliverables','POST',{name:delivName.trim(),dueDate:delivDue||null});
                    setDelivName('');setDelivDue('');setAddingDeliverableFor(null);
                  },'Deliverable added');
                }}>
                  <input required maxLength={160} placeholder="Deliverable name (e.g. API Specification)" value={delivName} onChange={e=>setDelivName(e.target.value)}/>
                  <input type="date" aria-label="Deliverable due date" value={delivDue} onChange={e=>setDelivDue(e.target.value)}/>
                  <button className="primary" disabled={busy||!delivName.trim()}>Add Deliverable</button>
                  <button type="button" onClick={()=>setAddingDeliverableFor(null)}>Cancel</button>
                </form>}

                <div className="deliv-list">
                  {phase.deliverables.map(deliv=>{
                    const delivIssues=phaseIssues.filter(i=>i.deliverableId===deliv.id);
                    const isEditingThisDeliv=editingDeliv?.id===deliv.id;
                    return <div className="deliv-row" key={deliv.id}>
                      {isEditingThisDeliv?(
                        <form className="phase-edit-inline" onSubmit={e=>{
                          e.preventDefault();
                          if(!busy)void run(async()=>{
                            await request('/deliverables/'+deliv.id,'PATCH',{name:editingDeliv.name,dueDate:editingDeliv.dueDate||null});
                            setEditingDeliv(null);
                          },'Deliverable updated');
                        }}>
                          <input required maxLength={160} value={editingDeliv.name} onChange={e=>setEditingDeliv({...editingDeliv,name:e.target.value})}/>
                          <input type="date" value={editingDeliv.dueDate||''} onChange={e=>setEditingDeliv({...editingDeliv,dueDate:e.target.value||null})}/>
                          <button className="primary" disabled={busy}>Save</button>
                          <button type="button" onClick={()=>setEditingDeliv(null)}>Cancel</button>
                        </form>
                      ):(
                        <>
                          <div className="deliv-info">
                            <strong>📦 {deliv.name}</strong>
                            <small>{deliv.dueDate?`Due ${deliv.dueDate} · `:''}{delivIssues.length} task(s)</small>
                          </div>
                          <div className="actions">
                            <button className="textbtn" onClick={()=>onOpenBoard(phase.id,deliv.id)}>Open tasks →</button>
                            {canManage&&<>
                              <button className="textbtn" onClick={()=>setEditingDeliv(deliv)}>Edit</button>
                              <button className="textbtn danger" disabled={busy} onClick={()=>void run(async()=>{await request('/deliverables/'+deliv.id,'DELETE')},'Deliverable deleted')}>Delete</button>
                            </>}
                          </div>
                        </>
                      )}
                    </div>;
                  })}
                  {!phase.deliverables.length&&<div className="deliv-empty">No deliverables in this phase yet.</div>}
                </div>
              </div>;
            })}
          </div>
        </section>
      </>
    )}
  </div>;
}

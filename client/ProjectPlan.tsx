import {useEffect,useMemo,useRef,useState} from 'react';
import type {Client,Issue,Member,Project,ProjectDeliverable,ProjectPhase,ProjectPlan,ProjectPlanTask} from './types';

type Requester=<T>(path:string,method?:string,body?:unknown)=>Promise<T>;

export interface WorkflowDraftContext{
  projectId:string;
  phaseId:number|null;
  deliverableId?:number|null;
  deliverableName:string;
  deliverableDue:string;
  draftVisibleStatuses?:string[]|null;
}

const SHORT_MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'] as const;

function addCalDays(startIso:string,days:number):string{
  const d=new Date(startIso+'T00:00:00Z');
  d.setUTCDate(d.getUTCDate()+days);
  return d.toISOString().slice(0,10);
}

function formatDmy(iso:string|null|undefined):string{
  if(!iso||!/^\d{4}-\d{2}-\d{2}/.test(iso))return '';
  const y=iso.slice(2,4);
  const m=Number(iso.slice(5,7))-1;
  const d=iso.slice(8,10);
  return `${d}-${SHORT_MONTHS[m]||'Jan'}-${y}`;
}

export function computeRowDates(
  planStart:string|null|undefined,
  startWeek?:number|null,
  endWeek?:number|null,
  explicitStart?:string|null,
  explicitDue?:string|null,
  dayNumber?:number|null,
  durationDays?:number|null,
):{startIso:string|null;endIso:string|null}{
  const base=planStart||'2026-06-01';
  let fbStart:string|null=null;
  let fbEnd:string|null=null;
  if(startWeek&&startWeek>0){
    const ew=endWeek&&endWeek>=startWeek?endWeek:startWeek;
    fbStart=addCalDays(base,(startWeek-1)*7);
    fbEnd=addCalDays(base,(ew-1)*7+4);
  }else if(dayNumber&&dayNumber>0){
    const dur=durationDays&&durationDays>0?durationDays:1;
    fbStart=addCalDays(base,dayNumber-1);
    fbEnd=addCalDays(base,dayNumber-1+(dur-1));
  }
  return {
    startIso:explicitStart||fbStart,
    endIso:explicitDue||fbEnd,
  };
}

export function getPlanTimelineWindow(
  plan:ProjectPlan|undefined,
  phase:ProjectPhase|undefined,
  deliv:ProjectDeliverable|undefined,
):{start:string|null;end:string|null;scope:'deliverable'|'phase'|'plan'|'none'}{
  if(!plan)return {start:null,end:null,scope:'none'};
  if(deliv){
    const dDates=computeRowDates(plan.startDate,deliv.startWeek,deliv.endWeek,deliv.startDate,deliv.dueDate,deliv.dayNumber,deliv.durationDays);
    if(dDates.startIso||dDates.endIso){
      const pSpan=phase?phaseSpanFromChildren(phase):{startWk:null,endWk:null};
      const pDates=phase?computeRowDates(plan.startDate,pSpan.startWk,pSpan.endWk,phase.startDate,phase.dueDate):{startIso:null,endIso:null};
      return {start:dDates.startIso||pDates.startIso,end:dDates.endIso||pDates.endIso,scope:'deliverable'};
    }
  }
  if(phase){
    const pSpan=phaseSpanFromChildren(phase);
    const pDates=computeRowDates(plan.startDate,pSpan.startWk,pSpan.endWk,phase.startDate,phase.dueDate);
    if(pDates.startIso||pDates.endIso)return {start:pDates.startIso,end:pDates.endIso,scope:'phase'};
  }
  const base=plan.startDate||null;
  let maxEnd:string|null=plan.endDate||null;
  if(!maxEnd){
    for(const ph of plan.phases){
      const sp=phaseSpanFromChildren(ph);
      const pd=computeRowDates(plan.startDate,sp.startWk,sp.endWk,ph.startDate,ph.dueDate);
      if(pd.endIso&&(!maxEnd||pd.endIso>maxEnd))maxEnd=pd.endIso;
    }
  }
  return {start:base,end:maxEnd,scope:'plan'};
}

function phaseSpanFromChildren(phase:ProjectPhase):{startWk:number|null;endWk:number|null}{
  if(phase.startWeek&&phase.startWeek>0){
    return {startWk:phase.startWeek,endWk:phase.endWeek&&phase.endWeek>=phase.startWeek?phase.endWeek:phase.startWeek};
  }
  let minW=Infinity,maxW=0;
  for(const dl of phase.deliverables){
    if(dl.startWeek&&dl.startWeek>0){
      minW=Math.min(minW,dl.startWeek);
      maxW=Math.max(maxW,dl.endWeek&&dl.endWeek>=dl.startWeek?dl.endWeek:dl.startWeek);
    }
  }
  return Number.isFinite(minW)&&maxW>=minW?{startWk:minW,endWk:maxW}:{startWk:null,endWk:null};
}

function phaseColorKey(phase:ProjectPhase,idx:number):string{
  const tag=(phase.phaseTag||phase.name||'').toLowerCase();
  if(tag.includes('init'))return 'init';
  if(tag.includes('design')||tag.includes('blue'))return 'design';
  if(tag.includes('sprint1')||tag.includes('sprint 1'))return 'sprint1';
  if(tag.includes('sprint2')||tag.includes('sprint 2'))return 'sprint2';
  if(tag.includes('sit'))return 'sit';
  if(tag.includes('uat'))return 'uat';
  if(tag.includes('golive')||tag.includes('go-live'))return 'golive';
  if(tag.includes('handover'))return 'handover';
  const keys=['init','design','sprint1','sprint2','sit','uat','golive','handover'];
  return keys[idx%keys.length];
}

export function ProjectPlanPage({
  project,
  plan,
  client,
  issues,
  members=[],
  canManage,
  request,
  refresh,
  onBackToProjects,
  onOpenBoard,
  onOpenIssue,
  onCustomizeWorkflow,
  initialDraft,
  onClearDraft,
  onToast,
}:{
  project:Project|undefined;
  plan:ProjectPlan|undefined;
  client:Client|undefined;
  issues:Issue[];
  members?:Member[];
  canManage:boolean;
  request:Requester;
  refresh:()=>Promise<void>;
  onBackToProjects:()=>void;
  onOpenBoard:(phaseId?:number|'',deliverableId?:number|'')=>void;
  onOpenIssue?:(id:string)=>void;
  onCustomizeWorkflow:(ctx:WorkflowDraftContext)=>void;
  initialDraft?:WorkflowDraftContext|null;
  onClearDraft?:()=>void;
  onToast:(msg:string)=>void;
}){
  const [name,setName]=useState('');
  const [startDate,setStartDate]=useState('2026-06-01');
  const [selectedFile,setSelectedFile]=useState<File|null>(null);
  const [editingPlanName,setEditingPlanName]=useState(false);

  // Filters & view controls
  const [search,setSearch]=useState('');
  const [phaseFilter,setPhaseFilter]=useState('');
  const [ownerFilter,setOwnerFilter]=useState('');
  const [showTimeline,setShowTimeline]=useState(true);
  const [expandedPhases,setExpandedPhases]=useState<Record<number,boolean>>({});
  const [expandedDelivs,setExpandedDelivs]=useState<Record<number,boolean>>({});

  // Quick add forms inside WBS
  const [addingPhase,setAddingPhase]=useState(false);
  const [newPhaseName,setNewPhaseName]=useState('');
  const [newPhaseTag,setNewPhaseTag]=useState('');
  const [addingDelivFor,setAddingDelivFor]=useState<number|null>(null);
  const [delivName,setDelivName]=useState('');
  const [delivStartWk,setDelivStartWk]=useState('');
  const [delivEndWk,setDelivEndWk]=useState('');
  const [delivDue,setDelivDue]=useState('');
  const [delivOwner,setDelivOwner]=useState('');
  const [draftVisibleStatuses,setDraftVisibleStatuses]=useState<string[]|null>(null);
  const [addingTaskFor,setAddingTaskFor]=useState<number|null>(null);
  const [newTaskName,setNewTaskName]=useState('');
  const [assigningTeam,setAssigningTeam]=useState<{dl:ProjectDeliverable;ids:number[]}|null>(null);

  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const replaceInputRef=useRef<HTMLInputElement>(null);
  const prevPlanIdRef=useRef<number|null>(null);

  useEffect(()=>{
    if(plan){
      setName(plan.name);
      setStartDate(plan.startDate||'2026-06-01');
      if(prevPlanIdRef.current!==plan.id){
        prevPlanIdRef.current=plan.id;
        const initExpanded:Record<number,boolean>={};
        for(const ph of plan.phases)initExpanded[ph.id]=true;
        setExpandedPhases(initExpanded);
        setExpandedDelivs({});
      }
    }else{
      prevPlanIdRef.current=null;
      setName(project?`${project.name} — 3.5 Month WBS Plan`:'');
      setStartDate('2026-06-01');
      setExpandedPhases({});
      setExpandedDelivs({});
    }
    setSelectedFile(null);
    setEditingPlanName(false);
    setAddingPhase(false);
    setAddingTaskFor(null);
    setError('');
    if(initialDraft&&project&&initialDraft.projectId===project.id&&initialDraft.phaseId&&!initialDraft.deliverableId){
      setAddingDelivFor(initialDraft.phaseId);
      setExpandedPhases(prev=>({...prev,[initialDraft.phaseId!]:true}));
      setDelivName(initialDraft.deliverableName||'');
      setDelivDue(initialDraft.deliverableDue||'');
      setDraftVisibleStatuses(initialDraft.draftVisibleStatuses??null);
    }else{
      setAddingDelivFor(null);
      setDelivName('');
      setDelivStartWk('');
      setDelivEndWk('');
      setDelivDue('');
      setDelivOwner('');
      setDraftVisibleStatuses(null);
    }
  },[project?.id,plan?.id,plan?.name,plan?.startDate,initialDraft?.projectId,initialDraft?.phaseId,initialDraft?.deliverableId,JSON.stringify(initialDraft?.draftVisibleStatuses||null)]);

  const allStats=useMemo(()=>{
    if(!plan)return {phases:0,delivs:0,tasks:0,onBoard:0,owners:[] as string[],maxWeek:15};
    let delivs=0,tasks=0,onBoard=0,maxWeek=15;
    const ownerSet=new Set<string>();
    for(const ph of plan.phases){
      if(ph.ownerResource)ownerSet.add(ph.ownerResource);
      if(ph.endWeek)maxWeek=Math.max(maxWeek,ph.endWeek);
      for(const dl of ph.deliverables){
        delivs++;
        if(dl.ownerResource)ownerSet.add(dl.ownerResource);
        if(dl.endWeek)maxWeek=Math.max(maxWeek,dl.endWeek);
        if(dl.issueId)onBoard++;
        for(const tk of dl.tasks||[]){
          tasks++;
          if(tk.ownerResource)ownerSet.add(tk.ownerResource);
          if(tk.endWeek)maxWeek=Math.max(maxWeek,tk.endWeek);
          if(tk.issueId)onBoard++;
        }
      }
    }
    return {
      phases:plan.phases.length,
      delivs,
      tasks,
      onBoard,
      owners:[...ownerSet].sort(),
      maxWeek:Math.min(Math.max(maxWeek,15),30),
    };
  },[plan]);

  const weekNumbers=useMemo(
    ()=>Array.from({length:allStats.maxWeek},(_,i)=>i+1),
    [allStats.maxWeek],
  );

  if(!project){
    return <div className="panel"><div className="empty">Select a project from Projects to view or create its Project Plan.</div></div>;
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

  async function handleImportFile(file:File,replace:boolean){
    const fd=new FormData();
    fd.append('file',file);
    fd.append('replace',String(replace));
    if(name.trim()&&!replace)fd.append('name',name.trim());
    if(startDate&&!replace)fd.append('startDate',startDate);
    await run(async()=>{
      await request('/projects/'+encodeURIComponent(project!.id)+'/plan/import','POST',fd);
      setSelectedFile(null);
    },replace?'Project plan replaced from Excel':'Excel WBS project plan imported');
  }

  const projectIssues=issues.filter(i=>i.project===project.id);
  const filtersActive=Boolean(search.trim()||phaseFilter||ownerFilter);
  const q=search.trim().toLowerCase();
  const planWindow=getPlanTimelineWindow(plan,undefined,undefined);

  const matchesTask=(t:ProjectPlanTask)=>{
    if(ownerFilter&&t.ownerResource!==ownerFilter)return false;
    if(q&&!(t.name.toLowerCase().includes(q)||t.wbsCode.toLowerCase().includes(q)||(t.predecessor||'').toLowerCase().includes(q)||(t.ownerResource||'').toLowerCase().includes(q)))return false;
    return true;
  };

  const matchesDeliv=(d:ProjectDeliverable)=>{
    const taskHits=(d.tasks||[]).some(matchesTask);
    if(taskHits)return true;
    if(ownerFilter&&d.ownerResource!==ownerFilter)return false;
    if(q&&!(d.name.toLowerCase().includes(q)||(d.wbsCode||'').toLowerCase().includes(q)||(d.predecessor||'').toLowerCase().includes(q)||(d.ownerResource||'').toLowerCase().includes(q)))return false;
    return true;
  };

  function renderWeekCells(startWk:number|null|undefined,endWk:number|null|undefined,colorClass:string,level:'phase'|'deliv'|'task',onSelectWeek?:(wk:number)=>void){
    if(!showTimeline)return null;
    const sw=startWk&&startWk>0?startWk:null;
    const ew=sw?(endWk&&endWk>=sw?endWk:sw):null;
    return weekNumbers.map(wk=>{
      const inSpan=Boolean(sw&&ew&&wk>=sw&&wk<=ew);
      const isStart=Boolean(inSpan&&wk===sw);
      const isEnd=Boolean(inSpan&&wk===ew);
      return <td
        key={wk}
        className={`wbs-wk-cell${onSelectWeek?' clickable':''}`}
        title={onSelectWeek?`Week ${wk} — Click to set Start Wk ${wk}`:`Week ${wk}`}
        onClick={()=>{if(onSelectWeek&&canManage&&!busy)onSelectWeek(wk)}}
      >
        {inSpan&&<div className={`wbs-wk-bar ${level} ${colorClass}${isStart?' start':''}${isEnd?' end':''}`}/>}
      </td>;
    });
  }

  return <div className="plan-page sap-plan-page">
    <div className="pagehead">
      <div>
        <div className="eyebrow">
          <span>Projects</span> › <span>{project.name}</span> › <strong>Work Breakdown Structure (WBS)</strong>
        </div>
        <h1>{project.name} — Project Plan</h1>
        <p>{client?`${client.name} · `:''}{project.description||'3.5-month WBS delivery plan with Phases, Tasks/Deliverables, Week schedule, Predecessors, Owners & Board integration.'}</p>
      </div>
      <div className="actions">
        <button onClick={onBackToProjects}>← Back to Projects</button>
        <button className="primary" onClick={()=>onOpenBoard('','')}>Open Board →</button>
      </div>
    </div>

    {error&&<div className="errorbanner" role="alert">{error}<button onClick={()=>setError('')}>Dismiss</button></div>}

    {!plan?(
      canManage?(
        <section className="panel plan-card sap-setup-card">
          <div className="panelhead">
            <h2>Activate WBS Project Plan <small>One project plan per project. Activate the 3.5-month WBS delivery plan template or import your Excel WBS sheet.</small></h2>
            <span className="plan-limit-badge">1 Plan / Project</span>
          </div>

          <div className="sap-setup-shared">
            <label>Plan name
              <input maxLength={120} value={name} onChange={e=>setName(e.target.value)} placeholder={`${project.name} — 3.5 Month WBS Plan`}/>
            </label>
            <label>Project Start Date
              <input type="date" value={startDate} onChange={e=>setStartDate(e.target.value)}/>
            </label>
          </div>

          <div className="sap-setup-grid">
            <div className="sap-option-box primary-opt">
              <div className="sap-opt-badge">BUILT-IN TEMPLATE</div>
              <h3>WBS — 3.5 Month Delivery Plan</h3>
              <p>Pre-loaded from your Work Breakdown Structure Excel sheet with all 8 Phases (Initiation → Handover), 43 Tasks/Deliverables, Start/End Weeks, Predecessors, and Owners.</p>
              <div className="sap-opt-metrics">
                <span>8 Phases (1.0 → 8.0)</span>
                <span>43 Deliverables / Tasks</span>
                <span>15-Week Schedule</span>
                <span>Predecessors & Owners</span>
              </div>
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={()=>void run(async()=>{
                  await request('/projects/'+encodeURIComponent(project.id)+'/plan/template','POST',{
                    name:name.trim()||`${project.name} — 3.5 Month WBS Plan`,
                    startDate:startDate||'2026-06-01',
                  });
                },'WBS Project Plan activated')}
              >
                {busy?'Activating template…':'⚡ Activate WBS Delivery Plan'}
              </button>
            </div>

            <div className="sap-option-box">
              <div className="sap-opt-badge">IMPORT EXCEL (.XLSX / .XLSM)</div>
              <h3>Import Custom WBS Excel Plan</h3>
              <p>Files must use the WBS columns (<strong>WBS ID, Task / Deliverable, Phase, Start Wk, End Wk, Duration (Days), Start Date, End Date, Predecessor, Owner / Resource</strong>). Download the sample template to create or customize your Excel plan.</p>
              <label className="sap-file-drop">
                <input
                  type="file"
                  accept=".xlsm,.xlsx"
                  onChange={e=>setSelectedFile(e.target.files?.[0]||null)}
                />
                <span>{selectedFile?`📄 ${selectedFile.name}`:'Choose .xlsx or .xlsm workbook…'}</span>
              </label>
              <div className="actions" style={{display:'flex',gap:8,flexWrap:'wrap'}}>
                <button
                  type="button"
                  className="customize-wf-btn"
                  disabled={busy||!selectedFile}
                  onClick={()=>{if(selectedFile)void handleImportFile(selectedFile,false)}}
                >
                  {busy?'Importing workbook…':'↑ Import & Create Plan'}
                </button>
                <a className="sap-export-btn" href="/api/v1/plan-sample-template" download="WBS-Project-Plan-Sample-Template.xlsx">
                  ⬇ Download Sample Template
                </a>
              </div>
            </div>
          </div>

          <div className="sap-blank-footer">
            <button
              type="button"
              className="textbtn"
              disabled={busy}
              onClick={()=>void run(async()=>{
                await request('/projects/'+encodeURIComponent(project.id)+'/plan','POST',{
                  name:name.trim()||`${project.name} Plan`,
                  startDate:startDate||'2026-06-01',
                  templateName:'Custom',
                });
              },'Blank plan created')}
            >
              Or start with an empty blank schedule
            </button>
          </div>
        </section>
      ):(
        <section className="panel"><div className="empty">No project plan has been created for <strong>{project.name}</strong> yet. Ask a manager or administrator to activate or import the plan.</div></section>
      )
    ):(
      <>
        <section className="panel sap-top-bar wbs-header-card">
          <div className="sap-title-row">
            <div className="sap-title-left">
              {editingPlanName&&canManage?(
                <form className="sap-inline-rename" onSubmit={e=>{
                  e.preventDefault();
                  if(!busy&&name.trim())void run(async()=>{
                    await request('/projects/'+encodeURIComponent(project.id)+'/plan','PATCH',{name:name.trim()});
                    setEditingPlanName(false);
                  },'Plan name updated');
                }}>
                  <input required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/>
                  <button className="primary" disabled={busy}>Save</button>
                  <button type="button" onClick={()=>{setName(plan.name);setEditingPlanName(false)}}>Cancel</button>
                </form>
              ):(
                <h2>
                  {plan.name}
                  {canManage&&<button type="button" className="wbs-rename-btn" title="Rename plan" aria-label="Rename plan" onClick={()=>setEditingPlanName(true)}>✎</button>}
                </h2>
              )}
              <div className="sap-summary-pills">
                <span><strong>{allStats.phases}</strong> Phases</span>
                <span><strong>{allStats.delivs}</strong> Deliverables / Tasks</span>
                {allStats.tasks>0&&<span><strong>{allStats.tasks}</strong> Sub-tasks</span>}
                <span><strong>{allStats.maxWeek}</strong> Weeks</span>
                <span><strong>{allStats.onBoard}</strong> on Board</span>
              </div>
            </div>
          </div>

          <div className="wbs-controls-divider"/>

          <div className="sap-title-controls">
            <label className="sap-start-field">
              <span>Project Start Date</span>
              <input
                type="date"
                aria-label="Project Start Date"
                disabled={!canManage||busy}
                value={plan.startDate||'2026-06-01'}
                max={planWindow.end||undefined}
                onChange={e=>{
                  const v=e.target.value;
                  if(v)void run(async()=>{
                    await request('/projects/'+encodeURIComponent(project.id)+'/plan','PATCH',{startDate:v});
                  },'Project start date updated');
                }}
              />
            </label>

            <label className="sap-start-field">
              <span>Project End Date</span>
              <input
                type="date"
                aria-label="Project End Date"
                disabled={!canManage||busy}
                value={planWindow.end||''}
                min={plan.startDate||undefined}
                onChange={e=>{
                  const v=e.target.value;
                  if(v)void run(async()=>{
                    await request('/projects/'+encodeURIComponent(project.id)+'/plan','PATCH',{endDate:v});
                  },'Project end date updated');
                }}
              />
            </label>

            {canManage&&<>
              <input
                ref={replaceInputRef}
                type="file"
                accept=".xlsm,.xlsx"
                style={{display:'none'}}
                onChange={e=>{
                  const f=e.target.files?.[0];
                  e.target.value='';
                  if(f&&window.confirm(`Replace "${plan.name}" with "${f.name}"? Existing plan phases, deliverables, and unpushed tasks will be replaced.`)){
                    void handleImportFile(f,true);
                  }
                }}
              />
              <button type="button" disabled={busy} onClick={()=>replaceInputRef.current?.click()}>↑ Import / Replace Excel</button>
            </>}
            <a className="sap-export-btn" href="/api/v1/plan-sample-template" download="WBS-Project-Plan-Sample-Template.xlsx">⬇ Download Sample Template</a>
            <a className="sap-export-btn" href={`/api/v1/projects/${encodeURIComponent(project.id)}/plan/export`}>↓ Export CSV</a>
          </div>
        </section>

        <section className="panel wbs-filter-card">
          <div className="sap-filter-bar wbs-single-line-bar">
            <div className="wbs-search-wrap">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
              <input
                className="wbs-search-input"
                placeholder="Search WBS, task…"
                aria-label="Search plan activities"
                value={search}
                onChange={e=>setSearch(e.target.value)}
              />
            </div>

            <div className="wbs-select-pill">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 12 12 17 22 12"/><polyline points="2 17 12 22 22 17"/></svg>
              <select aria-label="Filter plan by phase" value={phaseFilter} onChange={e=>setPhaseFilter(e.target.value)}>
                <option value="">All Phases</option>
                {plan.phases.map(ph=><option key={ph.id} value={String(ph.id)}>{ph.wbsCode?`${ph.wbsCode} · `:''}{ph.phaseTag||ph.name}</option>)}
              </select>
            </div>

            {allStats.owners.length>0&&<div className="wbs-select-pill wbs-owner-pill">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
              <select aria-label="Filter plan by owner" value={ownerFilter} onChange={e=>setOwnerFilter(e.target.value)}>
                <option value="">All Owners / Resources</option>
                {allStats.owners.map(ow=><option key={ow} value={ow}>{ow}</option>)}
              </select>
            </div>}

            <div className="wbs-right-tools">
              <div className="wbs-icon-seg" role="group" aria-label="Plan view controls">
                <button
                  type="button"
                  title="Expand All"
                  aria-label="Expand All"
                  onClick={()=>{
                    const nextPh:Record<number,boolean>={};
                    const nextDl:Record<number,boolean>={};
                    for(const ph of plan.phases){nextPh[ph.id]=true;for(const dl of ph.deliverables)if((dl.tasks||[]).length)nextDl[dl.id]=true;}
                    setExpandedPhases(nextPh);setExpandedDelivs(nextDl);
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/></svg>
                </button>
                <button
                  type="button"
                  title="Collapse All"
                  aria-label="Collapse All"
                  onClick={()=>{setExpandedPhases({});setExpandedDelivs({});}}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m7 20 5-5 5 5"/><path d="m7 4 5 5 5-5"/></svg>
                </button>
                <button
                  type="button"
                  title={showTimeline?'Hide Weeks':'Show Weeks'}
                  aria-label={showTimeline?'Hide Weeks':'Show Weeks'}
                  aria-pressed={showTimeline}
                  className={showTimeline?'active':''}
                  onClick={()=>setShowTimeline(!showTimeline)}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/><path d="M15 3v18"/></svg>
                </button>
              </div>
              {canManage&&<button type="button" className="primary wbs-add-phase-btn" onClick={()=>setAddingPhase(!addingPhase)}>＋ Phase</button>}
            </div>
          </div>

          {addingPhase&&canManage&&<form className="sap-quick-add" onSubmit={e=>{
            e.preventDefault();
            if(!busy&&newPhaseName.trim())void run(async()=>{
              await request('/projects/'+encodeURIComponent(project.id)+'/phases','POST',{
                name:newPhaseName.trim(),
                phaseTag:newPhaseTag.trim()||newPhaseName.trim().split(/\s+/)[0].slice(0,24),
              });
              setNewPhaseName('');setNewPhaseTag('');setAddingPhase(false);
            },'Phase added');
          }}>
            <input required maxLength={120} placeholder="New Phase title (e.g. POST GO-LIVE OPTIMIZATION)" value={newPhaseName} onChange={e=>setNewPhaseName(e.target.value)}/>
            <input maxLength={40} placeholder="Short Phase label (e.g. Support)" value={newPhaseTag} onChange={e=>setNewPhaseTag(e.target.value)} style={{maxWidth:180}}/>
            <button className="primary" disabled={busy}>Add Phase</button>
            <button type="button" onClick={()=>setAddingPhase(false)}>Cancel</button>
          </form>}
        </section>

        <section className="panel sap-sheet-panel">
          <div className="sap-sheet-scroll">
            <table className="sap-wbs-table wbs-modern-table">
              <thead>
                <tr className="sap-hdr-top wbs-navy-hdr">
                  <th className="wbs-col-id">WBS ID</th>
                  <th className="wbs-col-task">Task / Deliverable</th>
                  <th className="wbs-col-phase">Phase</th>
                  <th className="wbs-col-num">Start Wk</th>
                  <th className="wbs-col-num">End Wk</th>
                  <th className="wbs-col-num">Duration (Days)</th>
                  <th className="wbs-col-date">Start Date</th>
                  <th className="wbs-col-date">End Date</th>
                  <th className="wbs-col-pred">Predecessor</th>
                  <th className="wbs-col-owner">Owner / Resource</th>
                  <th className="col-actions">Board & Workflow</th>
                  {showTimeline&&weekNumbers.map(wk=>(
                    <th key={`wk-${wk}`} className="wbs-wk-hdr">W{wk}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {plan.phases
                  .filter(ph=>!phaseFilter||String(ph.id)===phaseFilter)
                  .map((phase,pIdx)=>{
                    const visibleDeliverables=filtersActive?phase.deliverables.filter(matchesDeliv):phase.deliverables;
                    if(filtersActive&&!visibleDeliverables.length&&!phase.name.toLowerCase().includes(q))return null;
                    const phExpanded=filtersActive||Boolean(expandedPhases[phase.id]);
                    const phaseWbs=phase.wbsCode||`${pIdx+1}.0`;
                    const colorKey=phaseColorKey(phase,pIdx);
                    const phSpan=phaseSpanFromChildren(phase);
                    const phDates=computeRowDates(plan.startDate,phSpan.startWk,phSpan.endWk,phase.startDate,phase.dueDate);
                    const phDur=phase.durationDays||(phSpan.startWk&&phSpan.endWk?phSpan.endWk-phSpan.startWk+1:null);
                    const phaseIssueCount=projectIssues.filter(i=>i.phaseId===phase.id).length;

                    return [
                      <tr className={`sap-row wbs-phase-row wbs-color-${colorKey}`} key={`ph-${phase.id}`}>
                        <td className="wbs-col-id">{phaseWbs}</td>
                        <td className="wbs-col-task">
                          <div className="sap-act-cell">
                            <button
                              type="button"
                              className="sap-chev"
                              aria-label={phExpanded?`Collapse ${phase.name}`:`Expand ${phase.name}`}
                              onClick={()=>setExpandedPhases(s=>({...s,[phase.id]:!phExpanded}))}
                            >
                              {phExpanded?'▾':'▸'}
                            </button>
                            <strong>{phase.name}</strong>
                            <span className="sap-mini-pill">{phase.deliverables.length} items · {phaseIssueCount} Board</span>
                          </div>
                        </td>
                        <td className="wbs-col-phase"><span className="wbs-phase-badge">{phase.phaseTag||phase.name.split(/\s+/)[0]}</span></td>
                        <td className="wbs-col-num">{phSpan.startWk??''}</td>
                        <td className="wbs-col-num">{phSpan.endWk??''}</td>
                        <td className="wbs-col-num">{phDur??''}</td>
                        <td className="wbs-col-date">{formatDmy(phDates.startIso)}</td>
                        <td className="wbs-col-date">{formatDmy(phDates.endIso)}</td>
                        <td className="wbs-col-pred">{phase.predecessor||''}</td>
                        <td className="wbs-col-owner">{phase.ownerResource||''}</td>
                        <td className="col-actions">
                          <div className="sap-row-actions">
                            <button type="button" className="textbtn" onClick={()=>onOpenBoard(phase.id,'')}>Board →</button>
                            {canManage&&<>
                              <button type="button" className="textbtn" onClick={()=>{
                                setExpandedPhases(s=>({...s,[phase.id]:true}));
                                setAddingDelivFor(addingDelivFor===phase.id?null:phase.id);
                                setDelivName('');
                                setDelivStartWk(phSpan.startWk?String(phSpan.startWk):'1');
                                setDelivEndWk(phSpan.endWk?String(phSpan.endWk):'1');
                                setDelivDue('');
                                setDelivOwner(phase.ownerResource||'');
                                setDraftVisibleStatuses(null);
                              }}>＋ Item</button>
                              <button type="button" className="textbtn danger" disabled={busy} onClick={()=>{
                                if(window.confirm(`Delete phase "${phase.name}" and all its tasks/deliverables?`))
                                  void run(async()=>{await request('/phases/'+phase.id,'DELETE')},'Phase deleted');
                              }}>×</button>
                            </>}
                          </div>
                        </td>
                        {renderWeekCells(phSpan.startWk,phSpan.endWk,`wbs-bar-${colorKey}`,'phase')}
                      </tr>,

                      addingDelivFor===phase.id&&canManage&&<tr className="sap-add-row" key={`add-dl-${phase.id}`}>
                        <td colSpan={11+(showTimeline?weekNumbers.length:0)}>
                          <form className="deliv-add-form wbs-add-deliv-form" onSubmit={e=>{
                            e.preventDefault();
                            if(!busy&&delivName.trim())void run(async()=>{
                              const sw=delivStartWk?Number(delivStartWk):null;
                              const ew=delivEndWk?Number(delivEndWk):sw;
                              const dur=sw&&ew&&ew>=sw?ew-sw+1:1;
                              await request('/phases/'+phase.id+'/deliverables','POST',{
                                name:delivName.trim(),
                                dueDate:delivDue||null,
                                workstream:phase.phaseTag||'',
                                startWeek:sw,
                                endWeek:ew,
                                durationDays:dur,
                                ownerResource:delivOwner.trim(),
                                ...(draftVisibleStatuses?.length?{visibleStatuses:draftVisibleStatuses}:{}),
                              });
                              setDelivName('');setDelivStartWk('');setDelivEndWk('');setDelivDue('');setDelivOwner('');setDraftVisibleStatuses(null);setAddingDelivFor(null);onClearDraft?.();
                            },'Deliverable added');
                          }}>
                            <input required maxLength={160} placeholder="New Task / Deliverable name" value={delivName} onChange={e=>setDelivName(e.target.value)}/>
                            <input type="number" min={1} max={100} placeholder="Start Wk" value={delivStartWk} onChange={e=>setDelivStartWk(e.target.value)} style={{width:82}}/>
                            <input type="number" min={1} max={100} placeholder="End Wk" value={delivEndWk} onChange={e=>setDelivEndWk(e.target.value)} style={{width:82}}/>
                            <input maxLength={120} placeholder="Owner / Resource" value={delivOwner} onChange={e=>setDelivOwner(e.target.value)}/>
                            <button type="button" className="customize-wf-btn" onClick={()=>onCustomizeWorkflow({projectId:project.id,phaseId:phase.id,deliverableId:null,deliverableName:delivName,deliverableDue:delivDue,draftVisibleStatuses})}>⚙ Customize workflow</button>
                            <button className="primary" disabled={busy||!delivName.trim()}>Add Item</button>
                            <button type="button" onClick={()=>{setAddingDelivFor(null);setDraftVisibleStatuses(null);onClearDraft?.()}}>Cancel</button>
                          </form>
                          {draftVisibleStatuses&&draftVisibleStatuses.length>0&&<div className="phase-tiles-note">Customized Board tiles: {draftVisibleStatuses.join(', ')}</div>}
                        </td>
                      </tr>,

                      ...(phExpanded?visibleDeliverables.flatMap((dl,dIdx)=>{
                        const childTasks=filtersActive?(dl.tasks||[]).filter(matchesTask):(dl.tasks||[]);
                        const dlExpanded=filtersActive||Boolean(expandedDelivs[dl.id]);
                        const dDates=computeRowDates(plan.startDate,dl.startWeek,dl.endWeek,dl.startDate,dl.dueDate,dl.dayNumber,dl.durationDays);
                        const unpushedCount=childTasks.length?childTasks.filter(t=>!t.issueId).length:(dl.issueId?0:1);
                        const dlBoardIssues=projectIssues.filter(i=>i.deliverableId===dl.id).length;

                        return [
                          <tr className="sap-row wbs-item-row" key={`dl-${dl.id}`}>
                            <td className="wbs-col-id">{dl.wbsCode||`${phaseWbs.replace(/\.0$/,'')}.${dIdx+1}`}</td>
                            <td className="wbs-col-task">
                              <div className="sap-act-cell indent-1">
                                {(dl.tasks||[]).length>0&&<button
                                  type="button"
                                  className="sap-chev"
                                  aria-label={dlExpanded?`Collapse ${dl.name}`:`Expand ${dl.name}`}
                                  onClick={()=>setExpandedDelivs(s=>({...s,[dl.id]:!dlExpanded}))}
                                >
                                  {dlExpanded?'▾':'▸'}
                                </button>}
                                <span className="sap-deliv-name" title={dl.name}>{dl.name}</span>
                                {dl.visibleStatuses?.length?<span className="sap-tile-pill" title={`Board tiles: ${dl.visibleStatuses.join(', ')}`}>{dl.visibleStatuses.length} tiles</span>:null}
                                {dlBoardIssues>0&&<span className="sap-board-pill">{dlBoardIssues} on Board</span>}
                              </div>
                            </td>
                            <td className="wbs-col-phase">{dl.workstream||phase.phaseTag||'—'}</td>
                            <td className="wbs-col-num">
                              {canManage?(
                                <input
                                  type="number"
                                  min={1}
                                  max={200}
                                  className="sap-num-input"
                                  defaultValue={dl.startWeek??''}
                                  key={`d-sw-${dl.id}-${dl.startWeek}`}
                                  onBlur={e=>{
                                    const raw=e.target.value.trim();
                                    const next=raw?Number(raw):null;
                                    if(next!==(dl.startWeek??null))
                                      void run(()=>request('/deliverables/'+dl.id,'PATCH',{startWeek:next}));
                                  }}
                                />
                              ):(dl.startWeek??'')}
                            </td>
                            <td className="wbs-col-num">
                              {canManage?(
                                <input
                                  type="number"
                                  min={1}
                                  max={200}
                                  className="sap-num-input"
                                  defaultValue={dl.endWeek??''}
                                  key={`d-ew-${dl.id}-${dl.endWeek}`}
                                  onBlur={e=>{
                                    const raw=e.target.value.trim();
                                    const next=raw?Number(raw):null;
                                    if(next!==(dl.endWeek??null))
                                      void run(()=>request('/deliverables/'+dl.id,'PATCH',{endWeek:next}));
                                  }}
                                />
                              ):(dl.endWeek??'')}
                            </td>
                            <td className="wbs-col-num">
                              {canManage?(
                                <input
                                  type="number"
                                  min={1}
                                  max={1000}
                                  className="sap-num-input"
                                  defaultValue={dl.durationDays??''}
                                  key={`d-dur-${dl.id}-${dl.durationDays}`}
                                  onBlur={e=>{
                                    const raw=e.target.value.trim();
                                    const next=raw?Number(raw):null;
                                    if(next!==(dl.durationDays??null))
                                      void run(()=>request('/deliverables/'+dl.id,'PATCH',{durationDays:next}));
                                  }}
                                />
                              ):(dl.durationDays??'')}
                            </td>
                            <td className="wbs-col-date">{formatDmy(dDates.startIso)}</td>
                            <td className="wbs-col-date">{formatDmy(dDates.endIso)}</td>
                            <td className="wbs-col-pred">
                              {canManage?(
                                <input
                                  className="sap-inline-input wbs-pred-input"
                                  defaultValue={dl.predecessor||''}
                                  placeholder="—"
                                  key={`d-pr-${dl.id}-${dl.predecessor}`}
                                  onBlur={e=>{
                                    const next=e.target.value.trim();
                                    if(next!==(dl.predecessor||''))
                                      void run(()=>request('/deliverables/'+dl.id,'PATCH',{predecessor:next}));
                                  }}
                                />
                              ):(dl.predecessor||'')}
                            </td>
                            <td className="wbs-col-owner">
                              {canManage?(
                                <input
                                  className="sap-inline-input wbs-owner-input"
                                  defaultValue={dl.ownerResource||''}
                                  placeholder="Owner…"
                                  key={`d-ow-${dl.id}-${dl.ownerResource}`}
                                  onBlur={e=>{
                                    const next=e.target.value.trim();
                                    if(next!==(dl.ownerResource||''))
                                      void run(()=>request('/deliverables/'+dl.id,'PATCH',{ownerResource:next}));
                                  }}
                                />
                              ):(dl.ownerResource||'')}
                            </td>
                            <td className="col-actions">
                              <div className="sap-row-actions">
                                <button type="button" className="textbtn" onClick={()=>onOpenBoard(phase.id,dl.id)}>Board →</button>
                                {(dl.assigneeIds||[]).length>0&&(
                                  <span className="avatar-stack wbs-team-avatars" title={(dl.assigneeIds||[]).map(id=>members.find(m=>m.id===id)?.name||'Member').join(', ')}>
                                    {(dl.assigneeIds||[]).map(id=>{
                                      const mem=members.find(m=>m.id===id);
                                      return <i key={id} className={'avatar '+(mem?.color||'lavender')}>{mem?.initials||'?'}</i>;
                                    })}
                                  </span>
                                )}
                                {canManage&&<>
                                  <button
                                    type="button"
                                    className="wbs-team-btn"
                                    title="Assign resource to this deliverable"
                                    onClick={()=>setAssigningTeam({dl,ids:dl.assigneeIds?[...dl.assigneeIds]:[]})}
                                  >👥 {(dl.assigneeIds||[]).length?`Resource (${(dl.assigneeIds||[]).length})`:'Assign Resource'}</button>
                                  <button
                                    type="button"
                                    className="textbtn"
                                    title="Customize Board Status Tiles for this deliverable"
                                    onClick={()=>onCustomizeWorkflow({projectId:project.id,phaseId:phase.id,deliverableId:dl.id,deliverableName:dl.name,deliverableDue:dl.dueDate||'',draftVisibleStatuses:dl.visibleStatuses??null})}
                                  >⚙ Workflow</button>
                                  {dl.issueId?(
                                    <button type="button" className="sap-issue-chip" onClick={()=>onOpenIssue?onOpenIssue(dl.issueId!):onOpenBoard(phase.id,dl.id)}>
                                      {dl.issueId} ↗
                                    </button>
                                  ):(
                                    unpushedCount>0&&<button
                                      type="button"
                                      className="textbtn"
                                      disabled={busy}
                                      title="Push to Kanban Board"
                                      onClick={()=>void run(async()=>{await request('/deliverables/'+dl.id+'/push-to-board','POST')},'Added to Board')}
                                    >{childTasks.length?`↗ Push (${unpushedCount})`:'＋ Board'}</button>
                                  )}
                                  <button type="button" className="textbtn" title="Add sub-task" onClick={()=>{
                                    setExpandedDelivs(s=>({...s,[dl.id]:true}));
                                    setAddingTaskFor(addingTaskFor===dl.id?null:dl.id);
                                    setNewTaskName('');
                                  }}>＋ Sub</button>
                                  <button type="button" className="textbtn danger" disabled={busy} onClick={()=>{
                                    if(window.confirm(`Delete "${dl.name}"?`))
                                      void run(async()=>{await request('/deliverables/'+dl.id,'DELETE')},'Item deleted');
                                  }}>×</button>
                                </>}
                              </div>
                            </td>
                            {renderWeekCells(dl.startWeek,dl.endWeek,`wbs-bar-${colorKey}`,'deliv',wk=>{
                              const span=dl.startWeek&&dl.endWeek&&dl.endWeek>=dl.startWeek?(dl.endWeek-dl.startWeek):0;
                              void run(()=>request('/deliverables/'+dl.id,'PATCH',{startWeek:wk,endWeek:wk+span}));
                            })}
                          </tr>,

                          addingTaskFor===dl.id&&canManage&&<tr className="sap-add-row" key={`add-tk-${dl.id}`}>
                            <td colSpan={11+(showTimeline?weekNumbers.length:0)}>
                              <form className="sap-quick-add" onSubmit={e=>{
                                e.preventDefault();
                                if(!busy&&newTaskName.trim())void run(async()=>{
                                  await request('/deliverables/'+dl.id+'/tasks','POST',{name:newTaskName.trim(),workstream:dl.workstream||''});
                                  setNewTaskName('');setAddingTaskFor(null);
                                },'Sub-task added');
                              }}>
                                <input required maxLength={220} placeholder={`New sub-task under ${dl.wbsCode||''} ${dl.name}`} value={newTaskName} onChange={e=>setNewTaskName(e.target.value)}/>
                                <button className="primary" disabled={busy}>Add Sub-task</button>
                                <button type="button" onClick={()=>setAddingTaskFor(null)}>Cancel</button>
                              </form>
                            </td>
                          </tr>,

                          ...(dlExpanded?childTasks.map((tk,tIdx)=>{
                            const tDates=computeRowDates(plan.startDate,tk.startWeek??dl.startWeek,tk.endWeek??dl.endWeek,null,null,tk.dayNumber,tk.durationDays);
                            return <tr className="sap-row sap-l3" key={`tk-${tk.id}`}>
                              <td className="wbs-col-id">{tk.wbsCode||`${dl.wbsCode}.${tIdx+1}`}</td>
                              <td className="wbs-col-task">
                                <div className="sap-act-cell indent-2">
                                  <span className="sap-task-name" title={tk.name}>{tk.name}</span>
                                </div>
                              </td>
                              <td className="wbs-col-phase">{tk.workstream||dl.workstream||'—'}</td>
                              <td className="wbs-col-num">{tk.startWeek??dl.startWeek??''}</td>
                              <td className="wbs-col-num">{tk.endWeek??dl.endWeek??''}</td>
                              <td className="wbs-col-num">{tk.durationDays??''}</td>
                              <td className="wbs-col-date">{formatDmy(tDates.startIso)}</td>
                              <td className="wbs-col-date">{formatDmy(tDates.endIso)}</td>
                              <td className="wbs-col-pred">{tk.predecessor||''}</td>
                              <td className="wbs-col-owner">{tk.ownerResource||''}</td>
                              <td className="col-actions">
                                <div className="sap-row-actions">
                                  {canManage&&members.length>0&&(
                                    <select
                                      className="sap-assignee-select"
                                      aria-label={`Assignee for ${tk.name}`}
                                      value={tk.assigneeId??''}
                                      disabled={busy}
                                      onChange={e=>void run(()=>request('/plan-tasks/'+tk.id,'PATCH',{assigneeId:e.target.value?Number(e.target.value):null}))}
                                    >
                                      <option value="">Assignee</option>
                                      {members.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
                                    </select>
                                  )}
                                  {tk.issueId?(
                                    <button type="button" className="sap-issue-chip" onClick={()=>onOpenIssue?onOpenIssue(tk.issueId!):onOpenBoard(phase.id,dl.id)}>
                                      {tk.issueId} ↗
                                    </button>
                                  ):(
                                    canManage&&<button
                                      type="button"
                                      className="textbtn"
                                      disabled={busy}
                                      onClick={()=>void run(async()=>{await request('/plan-tasks/'+tk.id+'/push-to-board','POST')},'Added to Board')}
                                    >＋ Board</button>
                                  )}
                                  {canManage&&<button
                                    type="button"
                                    className="textbtn danger"
                                    disabled={busy}
                                    onClick={()=>void run(async()=>{await request('/plan-tasks/'+tk.id,'DELETE')},'Sub-task deleted')}
                                  >×</button>}
                                </div>
                              </td>
                              {renderWeekCells(tk.startWeek??dl.startWeek,tk.endWeek??dl.endWeek,`wbs-bar-${colorKey}`,'task')}
                            </tr>;
                          }):[]),
                        ];
                      }):[]),
                    ];
                  })}
              </tbody>
            </table>
            {!plan.phases.length&&<div className="empty">No phases in this plan yet. Use ＋ Phase or Import Excel above.</div>}
          </div>
        </section>
      </>
    )}

    {assigningTeam&&(
      <div className="overlay" onClick={e=>{if(e.target===e.currentTarget&&!busy)setAssigningTeam(null)}}>
        <div className="modal" role="dialog" aria-modal="true" aria-label="Assign Resource to Deliverable">
          <div className="modalhead">
            <h2>👥 Assign Resource to Deliverable</h2>
            <button type="button" className="close" disabled={busy} onClick={()=>setAssigningTeam(null)} aria-label="Close dialog">×</button>
          </div>
          <p className="detaildesc">
            <strong>{assigningTeam.dl.wbsCode?`${assigningTeam.dl.wbsCode} · `:''}{assigningTeam.dl.name}</strong>
          </p>
          <div className="assign-member-list">
            {members.map(m=>{
              const selected=assigningTeam.ids.includes(m.id);
              return <div
                key={m.id}
                role="button"
                tabIndex={0}
                className={'assign-member-row'+(selected?' selected':'')}
                onClick={()=>setAssigningTeam(prev=>prev?{...prev,ids:selected?prev.ids.filter(id=>id!==m.id):[...prev.ids,m.id]}:null)}
                onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setAssigningTeam(prev=>prev?{...prev,ids:selected?prev.ids.filter(id=>id!==m.id):[...prev.ids,m.id]}:null)}}}
              >
                <span className={'assign-check'+(selected?' on':'')}>{selected?'✓':''}</span>
                <i className={'avatar '+(m.color||'lavender')}>{m.initials}</i>
                <div>
                  <span>{m.name}</span>
                  <small>{[m.designation,m.department,m.role].filter(Boolean).join(' · ')||'Team member'}</small>
                </div>
                {selected&&<span className="assign-badge">Assigned</span>}
              </div>;
            })}
            {!members.length&&<div className="empty">No resources found yet.</div>}
          </div>
          <div className="modalfoot">
            <button type="button" disabled={busy} onClick={()=>setAssigningTeam(null)}>Cancel</button>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={()=>void run(async()=>{
                const target=assigningTeam;
                await request('/deliverables/'+target.dl.id,'PATCH',{assigneeIds:target.ids});
                setAssigningTeam(null);
              },'Deliverable resource updated')}
            >{busy?'Saving…':'Save Resource'}</button>
          </div>
        </div>
      </div>
    )}
  </div>;
}

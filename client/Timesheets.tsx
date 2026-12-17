import {useEffect,useState} from 'react';
import type {Client,Issue,Project,Worklog} from './types';
import './timesheets.css';

type Requester=<T>(path:string,method?:string,body?:unknown)=>Promise<T>;
interface Sheet{id:number;name:string;week_start:string;status:'submitted'|'approved'|'rejected';notes:string;hours:number;notif_dismissed?:boolean;approved_at?:string|null;created_at?:string}
interface Entry extends Worklog{project:string;clientId:number|null;clientName:string|null;projectName:string;task:string;billable:boolean}
interface Review extends Sheet{entries:Entry[]}
interface WeekData{entries:Entry[];revision:string}
interface Cell{hours:string;note:string;billableHours:number;loggedHours:number}
interface Row{issue:string;project:string;clientId:number|null;projectName:string;clientName:string|null;task:string;billable?:boolean;cells:Cell[]}
const weekDays=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const blankCells=()=>weekDays.map(()=>({hours:'',note:'',billableHours:0,loggedHours:0}));
const identity=(row:Pick<Row,'issue'|'project'|'clientId'>)=>JSON.stringify([row.issue,row.project,row.clientId]);
const dayObject=(day:string)=>new Date(day+'T00:00:00Z');
function offset(day:string,days:number){const d=dayObject(day);d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)}
function currentWeek(){const d=new Date();const day=[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');return offset(day,-((d.getDay()+6)%7))}
const weekLabel=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
const weekPill=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
const hoursText=(hours:number)=>hours.toFixed(2);
const rounded=(hours:number)=>Math.round(hours*100)/100;
function groupEntries(entries:Entry[],week:string){
  const groups=new Map<string,Row>();
  for(const entry of entries){
    const key=identity(entry);
    let row=groups.get(key);
    if(!row){row={...entry,billable:undefined,cells:blankCells()};groups.set(key,row)}
    const day=Math.round((dayObject(entry.date).getTime()-dayObject(week).getTime())/86400000);
    const cell=row.cells[day];
    cell.loggedHours=rounded(cell.loggedHours+entry.hours);
    cell.hours=hoursText(cell.loggedHours);
    if(entry.billable)cell.billableHours=rounded(cell.billableHours+entry.hours);
    if(entry.description)cell.note=[cell.note,entry.description].filter(Boolean).join('\n');
  }
  return [...groups.values()];
}
function billableHours(row:Row,cell:Cell){
  const hours=Number(cell.hours);
  if(row.billable!==undefined)return row.billable?hours:0;
  if(cell.loggedHours>0&&cell.billableHours===cell.loggedHours)return hours;
  return Math.min(hours,cell.billableHours);
}
function changes(rows:Row[],original:Row[]){
  const before=new Map(original.map(row=>[identity(row),row]));
  const after=new Map(rows.map(row=>[identity(row),row]));
  return [...new Set([...before.keys(),...after.keys()])].flatMap(key=>{
    const old=before.get(key),next=after.get(key),row=(next??old)!;
    return weekDays.flatMap((_,day)=>{
      const prior=old?.cells[day],value=next?.cells[day];
      const hours=Number(value?.hours||0);
      const note=value?.note||'';
      const billable=next?.billable;
      const copiedBillable=!prior&&value&&billable===undefined?billableHours(row,value):0;
      const oldHours=Number(prior?.hours||0);
      const billChanged=billable!==undefined&&prior&&prior.billableHours!==(billable?oldHours:0);
      const noteChanged=hours>0&&note!==(prior?.note||'');
      if(hours===oldHours&&!noteChanged&&!billChanged)return [];
      return [{issue:row.issue,project:row.project,clientId:row.clientId,day,hours,...(noteChanged?{note}:{}),...(billable===undefined?{}:{billable}),...(copiedBillable?{billableHours:copiedBillable}:{})}];
    });
  });
}
export function Timesheets({request,clients,projects,issues,user,refresh}:{request:Requester;clients:Client[];projects:Project[];issues:Issue[];user:{id:number;role:string};refresh:()=>Promise<void>}){
  const [week,setWeek]=useState(currentWeek),[mine,setMine]=useState<Sheet[]>([]),[queue,setQueue]=useState<Sheet[]>([]),[review,setReview]=useState<Review|null>(null);
  const [data,setData]=useState<WeekData|null>(null),[rows,setRows]=useState<Row[]>([]),[loading,setLoading]=useState(true);
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const [adding,setAdding]=useState(false),[clientId,setClientId]=useState(''),[projectId,setProjectId]=useState(''),[taskId,setTaskId]=useState('');
  const [note,setNote]=useState<{row:number;day:number;text:string}|null>(null);
  const manager=['admin','manager'].includes(user.role);
  const weekPath='/timesheets/week/'+week;
  const original=data?groupEntries(data.entries,week):[];
  const edits=changes(rows,original);
  const unsaved=edits.length>0;
  const sheet=mine.find(s=>s.week_start===week);
  const locked=sheet?.status==='submitted'||sheet?.status==='approved'||user.role==='viewer';
  const readOnly=locked||busy||loading||!data;
  const days=weekDays.map((_,i)=>offset(week,i));
  const daily=days.map((_,i)=>rounded(rows.reduce((sum,row)=>sum+Number(row.cells[i].hours),0)));
  const total=rounded(daily.reduce((sum,hours)=>sum+hours,0));
  const billable=rounded(rows.reduce((sum,row)=>sum+row.cells.reduce((hours,cell)=>hours+billableHours(row,cell),0),0));
  const utilization=total?Math.round(billable/total*100):0;
  const variance=rounded(total-40);
  const status=sheet?.status==='rejected'?'Returned for changes':sheet?.status==='submitted'?'Submitted \u2014 Waiting for approval':sheet?.status==='approved'?'Approved':'Draft';
  const canLog=(project:Project)=>project.clientId!==null&&project.accessRole!=='viewer';
  const selectable=projects.filter(canLog);
  const unassignedProjects=projects.filter(p=>p.clientId===null&&p.accessRole!=='viewer');
  const twoWeeksAgoMs=Date.now()-14*24*60*60*1000;
  const activeApprovalNotifs=mine.filter(s=>{
    if(s.status!=='approved'||s.notif_dismissed)return false;
    const weekEndMs=dayObject(offset(s.week_start,6)).getTime()+86400_000;
    return weekEndMs>=twoWeeksAgoMs;
  });
  async function load(){setMine(await request<Sheet[]>('/timesheets'));if(manager)setQueue(await request<Sheet[]>('/timesheets?scope=review'))}
  useEffect(()=>{void load().catch(e=>setError(e.message))},[user.id]);
  useEffect(()=>{
    let active=true;
    setLoading(true);
    void request<WeekData>(weekPath).then(result=>{
      if(active){setData(result);setRows(groupEntries(result.entries,week))}
    }).catch(e=>{if(active){setData(null);setRows([]);setError(e.message)}}).finally(()=>{if(active)setLoading(false)});
    return ()=>{active=false};
  },[week]);
  async function run(action:()=>Promise<void>){
    setBusy(true);setError('');setMessage('');
    try{await action()}catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  async function save(){
    if(!data||!unsaved)return;
    const result=await request<WeekData>(weekPath,'PUT',{revision:data.revision,cells:edits});
    setData(result);setRows(groupEntries(result.entries,week));setMessage('All changes saved');
  }
  function selectWeek(next:string){
    if(next===week)return;
    if(unsaved&&!window.confirm('Discard unsaved timesheet changes?'))return;
    setData(null);setRows([]);setWeek(next);setAdding(false);setNote(null);setMessage('');setError('');
  }
  function updateCell(row:number,day:number,patch:Partial<Cell>){
    setRows(current=>current.map((r,i)=>i===row?{...r,cells:r.cells.map((c,j)=>j===day?{...c,...patch}:c)}:r));
  }
  function addRow(){
    const project=selectable.find(p=>p.id===projectId&&String(p.clientId)===clientId);
    const task=issues.find(i=>i.id===taskId&&i.project===projectId);
    if(!project||!task)return;
    const row:Row={issue:task.id,project:project.id,projectName:project.name,clientId:project.clientId,clientName:clients.find(c=>c.id===project.clientId)?.name??null,task:task.title,billable:false,cells:blankCells()};
    if(rows.some(r=>identity(r)===identity(row))){setError('This task already has a row for this client and project.');return}
    setRows([...rows,row]);setAdding(false);setError('');
  }
  async function copyLastWeek(){
    const previous=offset(week,-7);
    const result=await request<WeekData>('/timesheets/week/'+previous);
    const previousRows=groupEntries(result.entries,previous);
    const copied=previousRows.filter(row=>selectable.some(p=>p.id===row.project&&p.clientId===row.clientId)&&issues.some(i=>i.id===row.issue&&i.project===row.project));
    if(!copied.length){setMessage('No eligible rows to copy from last week.');return}
    setRows(copied.map(row=>({...row,cells:row.cells.map(cell=>({...cell,note:''}))})));
    if(copied.length<previousRows.length)setMessage('Some rows could not be copied because their client, project, or task is unavailable.');
  }
  function exportEntries(){
    const records=data?.entries??[];
    const values=[['Date','Client','Project','Task ID','Task','Billable','Note','Hours'],...records.map(w=>[w.date,w.clientName||'',w.projectName,w.issue,w.task,w.billable?'Yes':'No',w.description,w.hours])];
    const body=values.map(row=>row.map(v=>'"'+(/^[=+@\-\t\r\n]/.test(String(v))?"'":'')+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([body],{type:'text/csv'}));
    const link=document.createElement('a');link.href=url;link.download='my-timesheet-'+week+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <div className="timesheet">
    <div className="ts-header panel">
      <h1>Timesheet</h1>
      <div className="ts-week"><button disabled={busy} onClick={()=>selectWeek(offset(week,-7))}>‹ Prev</button><strong>{weekLabel.formatRange(dayObject(week),dayObject(days[6]))}</strong><button disabled={busy} onClick={()=>selectWeek(offset(week,7))}>Next ›</button></div>
      <button disabled={busy} onClick={()=>selectWeek(currentWeek())}>Today</button>
      <div className="ts-actions">
        <span className="ts-status">{status}</span>
        <span role="status">{loading?'Loading week…':unsaved?'Unsaved changes':message||'All changes saved'}</span>
        <button disabled={readOnly||rows.length>0} onClick={()=>void run(copyLastWeek)}>Copy Last Week</button>
        <button className="primary" disabled={readOnly} onClick={()=>{setAdding(!adding);setClientId('');setProjectId('');setTaskId('')}}>＋ Add Row</button>
      </div>
    </div>
    {error&&<p className="errorbanner" role="alert">{error}</p>}
    {unsaved&&message&&<p role="status">{message}</p>}
    {sheet?.notes&&<p>Reviewer notes: {sheet.notes}</p>}
    {adding&&!readOnly&&<form className="panel ts-add" onSubmit={e=>{e.preventDefault();addRow()}}>
      <label>Client<select aria-label="Client" required value={clientId} onChange={e=>{setClientId(e.target.value);setProjectId('');setTaskId('')}}><option value="">Select client</option>{clients.filter(c=>selectable.some(p=>p.clientId===c.id)).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Project<select aria-label="Project" required disabled={!clientId} value={projectId} onChange={e=>{setProjectId(e.target.value);setTaskId('')}}><option value="">Select project</option>{selectable.filter(p=>String(p.clientId)===clientId).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>Task<select aria-label="Task" required disabled={!projectId} value={taskId} onChange={e=>setTaskId(e.target.value)}><option value="">Select task</option>{issues.filter(i=>i.project===projectId).map(i=><option key={i.id} value={i.id}>{i.id} · {i.title}</option>)}</select></label>
      <button className="primary" disabled={!taskId}>Add task</button><button type="button" onClick={()=>setAdding(false)}>Cancel</button>
      {!selectable.length&&<p>Assign a project to a client and add a task to start logging time.</p>}
      {selectable.length>0&&unassignedProjects.length>0&&<p style={{fontSize:12,color:'#6b5a8e'}}>Note: {unassignedProjects.map(p=>p.name).join(', ')} {unassignedProjects.length===1?'is':'are'} not linked to a client yet — assign a client on the Projects page to log time against {unassignedProjects.length===1?'it':'them'}.</p>}
    </form>}
    <div className="ts-stats">
      <section className="panel"><h2>Total hours <small>{Math.round(total/40*100)}%</small></h2><strong>{hoursText(total)}</strong> <span>/ 40.00 hrs</span><progress value={Math.min(total,40)} max={40} aria-label="Weekly hours target"/></section>
      <section className="panel"><h2>Billable utilization <small>Target 80%</small></h2><strong>{utilization}%</strong> <span>({hoursText(billable)} billable hrs)</span><p>Calculated from time marked billable.</p></section>
      <section className="panel"><h2>Overtime / variance</h2><strong>{variance>0?'+':''}{hoursText(variance)} hrs</strong> <span>{variance>0?'above':variance<0?'below':'at'} the 40-hour target</span><p>Tab moves through cells. Shift+Enter opens a note.</p></section>
    </div>
    {note&&<form className="panel ts-add" onSubmit={e=>{e.preventDefault();updateCell(note.row,note.day,{note:note.text});setNote(null)}}>
      <label>Cell note<textarea aria-label="Cell note" autoFocus maxLength={2000} value={note.text} disabled={readOnly} onChange={e=>setNote({...note,text:e.target.value})}/></label>
      {!readOnly&&<button className="primary" disabled={!Number(rows[note.row]?.cells[note.day].hours)}>Save note</button>}<button type="button" onClick={()=>setNote(null)}>Close</button>
    </form>}
    <section className="panel">
      <div className="tablewrap"><table className="table ts-grid">
        <thead><tr><th>Project / Client</th><th>Task / Activity</th>{days.map((date,day)=><th className={day===0?'ts-week-start':day>=5?'ts-weekend':''} key={date}>{weekDays[day]}<br/>{date.slice(8)}</th>)}<th>Total</th><th aria-label="Row actions"/></tr></thead>
        <tbody>{rows.map((row,index)=>{
          const rowTotal=rounded(row.cells.reduce((sum,cell)=>sum+Number(cell.hours),0));
          return <tr key={identity(row)}>
            <td><strong>{row.projectName}</strong><small>{row.clientName||'Unassigned client'}</small></td>
            <td>{row.task}<small>{row.issue}</small></td>
            {row.cells.map((cell,day)=><td className={'ts-cell '+(day>=5?'ts-weekend':'')} key={days[day]}>
              <input type="number" step="0.01" min="0" max="24" inputMode="decimal" aria-label={row.task+' '+days[day]+' hours'} placeholder="0.00" disabled={readOnly} value={cell.hours} onChange={e=>updateCell(index,day,{hours:e.target.value})} onKeyDown={e=>{
                if(e.key!=='Enter')return;
                e.preventDefault();
                if(e.shiftKey){setNote({row:index,day,text:cell.note});return}
                const next=e.currentTarget.closest('tr')?.nextElementSibling;
                next?.querySelectorAll('input')[day]?.focus();
              }}/>
              {(cell.note||(!readOnly&&Number(cell.hours)>0))&&<button className={'ts-note '+(cell.note?'ts-has-note':'')} tabIndex={readOnly?0:-1} aria-label={'Note for '+row.task+' '+days[day]} onClick={()=>setNote({row:index,day,text:cell.note})}>✎</button>}
            </td>)}
            <td><strong>{hoursText(rowTotal)}</strong></td><td>{!locked&&<button disabled={readOnly} aria-label={'Remove '+row.task} onClick={()=>{setRows(rows.filter((_,i)=>i!==index));setNote(null)}}>×</button>}</td>
          </tr>;
        })}</tbody>
        <tfoot><tr><th colSpan={2}>Daily totals <small>8.0h target/day</small></th>{daily.map((value,i)=><td key={days[i]}><span className={value>12?'ts-warning':value>=8?'ts-bill':''}>{hoursText(value)}</span></td>)}<td><strong>{hoursText(total)}</strong></td><td/></tr></tfoot>
      </table></div>
      {!rows.length&&!loading&&<div className="empty">No time entries this week.</div>}
      <div className="ts-footer"><span>≥ 8h target met · &gt; 12h daily warning · ▲ cell note</span>
        <button disabled={!data?.entries.length||busy} onClick={exportEntries}>Export my week</button>
        <button disabled={readOnly||!unsaved} onClick={()=>void run(async()=>{await save();await refresh()})}>Save changes</button>
        <button className="primary" disabled={readOnly||!total} onClick={()=>void run(async()=>{await save();await request('/timesheets','POST',{week});await load();await refresh();setMessage('Week submitted')})}>Submit this week</button>
      </div>
    </section>
    <div className="panel"><div className="panelhead"><h2>My submissions</h2>{activeApprovalNotifs.length>0&&<button type="button" className="textbtn" disabled={busy} onClick={()=>void run(async()=>{await request('/timesheets/dismiss-notifications','POST');await load();await refresh()})}>Clear notifications</button>}</div>{activeApprovalNotifs.map(s=><div key={'notif-'+s.id} className="ts-approval-notif" role="status"><span className="ts-notif-icon">🎉</span><div className="ts-notif-body"><strong>Timesheet approved!</strong><p>Your timesheet for <b>{weekPill.formatRange(dayObject(s.week_start),dayObject(offset(s.week_start,6)))}</b> has been approved by your manager.</p></div><button type="button" className="ts-notif-close" aria-label={`Remove notification for ${s.week_start}`} title="Remove notification" disabled={busy} onClick={()=>void run(async()=>{await request('/timesheets/'+s.id+'/dismiss-notification','POST');await load();await refresh()})}>×</button></div>)}{mine.map(s=><div className="ts-submission" key={s.id}><div className="ts-subweek"><span className="ts-sublabel">Week</span><span className="ts-weekpill">📅 {weekPill.formatRange(dayObject(s.week_start),dayObject(offset(s.week_start,6)))}</span></div><div className="ts-subhours"><strong>{hoursText(s.hours)} h</strong><small className={'ts-status-badge ts-status-'+s.status}>{s.status==='rejected'?'Returned for changes':s.status==='approved'?'✓ Approved':s.status==='submitted'?'⏳ Waiting for approval':'Draft'}</small></div><div className="ts-subactions"><button disabled={busy} onClick={()=>selectWeek(s.week_start)}>View my week</button><button className="primary" disabled={busy||s.status!=='rejected'} title={s.status==='rejected'?'Resubmit this week':'Already submitted'} onClick={()=>void run(async()=>{await request('/timesheets','POST',{week:s.week_start});await load();await refresh();setMessage('Week submitted')})}>Submit</button></div></div>)}{!mine.length&&<div className="empty">No timesheets submitted yet.</div>}</div>
    {manager&&<section className="panel" aria-label="Timesheet approval queue">
      <div className="panelhead"><h2>Timesheet approval queue <small>{queue.length} awaiting review</small></h2><button disabled={busy} onClick={()=>void run(load)}>Refresh queue</button></div>
      {queue.map(s=><div className="resource" key={s.id}><div>{s.name}<small>{s.week_start} · {s.hours} h</small></div><button disabled={busy} onClick={()=>void run(async()=>setReview(await request<Review>('/timesheets/'+s.id)))}>Review timesheet</button></div>)}
      {!queue.length&&<div className="empty">No timesheets awaiting your review.</div>}
      {review&&queue.some(s=>s.id===review.id)&&<div className="ops-form"><h3>{review.name} · {review.week_start} · {review.hours} h</h3>
        <div className="tablewrap"><table className="table"><thead><tr><th>Date</th><th>Client</th><th>Project</th><th>Task</th><th>Billable</th><th>Note</th><th>Hours</th></tr></thead>
        <tbody>{review.entries.map(w=><tr key={w.id}><td>{w.date}</td><td>{w.clientName||'Unassigned'}</td><td>{w.projectName}</td><td>{w.issue} · {w.task}</td><td>{w.billable?'Yes':'No'}</td><td>{w.description}</td><td>{hoursText(w.hours)}</td></tr>)}</tbody></table></div>
        <label>Reviewer notes<textarea aria-label="Reviewer notes" maxLength={1000} value={review.notes} onChange={e=>setReview({...review,notes:e.target.value})}/></label>
        {(['approved','rejected'] as const).map(status=><button key={status} className={status==='approved'?'primary':''} disabled={busy} onClick={()=>void run(async()=>{await request('/timesheets/'+review.id,'PATCH',{status,notes:review.notes});setReview(null);await load()})}>{status==='approved'?'Approve timesheet':'Return for changes'}</button>)}
      </div>}
    </section>}
  </div>;
}

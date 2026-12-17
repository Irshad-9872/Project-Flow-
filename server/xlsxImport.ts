import {inflateRawSync} from 'node:zlib';

export interface ImportedTask{
  wbsCode:string;
  name:string;
  workstream:string;
  cleanCore:boolean;
  tags:string[];
  dayNumber:number|null;
  durationDays:number|null;
  startWeek?:number|null;
  endWeek?:number|null;
  predecessor?:string;
  ownerResource?:string;
}

export interface ImportedDeliverable{
  wbsCode:string;
  name:string;
  workstream:string;
  cleanCore:boolean;
  tags:string[];
  dayNumber:number|null;
  durationDays:number|null;
  startWeek?:number|null;
  endWeek?:number|null;
  startDate?:string|null;
  dueDate?:string|null;
  predecessor?:string;
  ownerResource?:string;
  visibleStatuses?:string[];
  tasks:ImportedTask[];
}

export interface ImportedPhase{
  wbsCode:string;
  name:string;
  phaseTag?:string;
  description:string;
  startDate?:string|null;
  dueDate?:string|null;
  startWeek?:number|null;
  endWeek?:number|null;
  durationDays?:number|null;
  predecessor?:string;
  ownerResource?:string;
  visibleStatuses?:string[];
  colorHex?:string;
  deliverables:ImportedDeliverable[];
}

export interface ImportedPlan{
  title:string;
  templateName:string;
  startDate:string|null;
  phases:ImportedPhase[];
}

function readZipEntries(buf:Buffer):Map<string,Buffer>{
  let eocd=-1;
  const minOffset=Math.max(0,buf.length-65557);
  for(let i=buf.length-22;i>=minOffset;i--){
    if(buf.readUInt32LE(i)===0x06054b50){
      eocd=i;
      break;
    }
  }
  if(eocd<0)throw new Error('Invalid Excel workbook (.xlsx/.xlsm ZIP archive expected)');
  const totalEntries=buf.readUInt16LE(eocd+10);
  let cdOffset=buf.readUInt32LE(eocd+16);
  const files=new Map<string,Buffer>();

  for(let i=0;i<totalEntries&&cdOffset+46<=buf.length;i++){
    if(buf.readUInt32LE(cdOffset)!==0x02014b50)break;
    const method=buf.readUInt16LE(cdOffset+10);
    const compSize=buf.readUInt32LE(cdOffset+20);
    const nameLen=buf.readUInt16LE(cdOffset+28);
    const extraLen=buf.readUInt16LE(cdOffset+30);
    const commentLen=buf.readUInt16LE(cdOffset+32);
    const localOffset=buf.readUInt32LE(cdOffset+42);
    const name=buf.subarray(cdOffset+46,cdOffset+46+nameLen).toString('utf8');
    cdOffset+=46+nameLen+extraLen+commentLen;

    if(name.endsWith('/'))continue;
    if(localOffset+30>buf.length||buf.readUInt32LE(localOffset)!==0x04034b50)continue;
    const lNameLen=buf.readUInt16LE(localOffset+26);
    const lExtraLen=buf.readUInt16LE(localOffset+28);
    const dataStart=localOffset+30+lNameLen+lExtraLen;
    const slice=buf.subarray(dataStart,dataStart+compSize);
    if(method===0){
      files.set(name,slice);
    }else if(method===8){
      files.set(name,inflateRawSync(slice));
    }
  }
  return files;
}

function decodeXml(s:string):string{
  return s
    .replace(/&lt;/g,'<')
    .replace(/&gt;/g,'>')
    .replace(/&quot;/g,'"')
    .replace(/&apos;/g,"'")
    .replace(/&#x([0-9a-fA-F]+);/g,(_,h)=>String.fromCodePoint(parseInt(h,16)))
    .replace(/&#([0-9]+);/g,(_,d)=>String.fromCodePoint(parseInt(d,10)))
    .replace(/&amp;/g,'&');
}

function parseSharedStrings(xml:string):string[]{
  const out:string[]=[];
  const siRegex=/<si\b[^>]*>([\s\S]*?)<\/si>/g;
  const tRegex=/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g;
  let m:RegExpExecArray|null;
  while((m=siRegex.exec(xml))!==null){
    const inner=m[1];
    let text='';
    let tm:RegExpExecArray|null;
    tRegex.lastIndex=0;
    while((tm=tRegex.exec(inner))!==null){
      if(tm[1])text+=decodeXml(tm[1]);
    }
    out.push(text);
  }
  return out;
}

function colRefToIndex(ref:string):number{
  let col=0;
  for(let i=0;i<ref.length;i++){
    const code=ref.charCodeAt(i);
    if(code>=65&&code<=90)col=col*26+(code-64);
    else if(code>=97&&code<=122)col=col*26+(code-96);
    else break;
  }
  return col-1;
}

const MONTHS:Record<string,string>={jan:'01',feb:'02',mar:'03',apr:'04',may:'05',jun:'06',jul:'07',aug:'08',sep:'09',oct:'10',nov:'11',dec:'12'};

function parseExcelDateCell(raw:string|undefined):string|null{
  if(!raw)return null;
  const trimmed=raw.trim();
  if(!trimmed||trimmed.startsWith('#'))return null;
  if(/^\d{4}-\d{2}-\d{2}$/.test(trimmed))return trimmed;
  const dmyNum=/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(trimmed);
  if(dmyNum){
    const d=Number(dmyNum[1]),m=Number(dmyNum[2]),y=Number(dmyNum[3]);
    if(m>=1&&m<=12&&d>=1&&d<=31)return `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  }
  const dmy=/^(\d{1,2})[-/\s]([A-Za-z]{3})[-/\s](\d{2,4})$/.exec(trimmed);
  if(dmy){
    const day=dmy[1].padStart(2,'0');
    const mon=MONTHS[dmy[2].toLowerCase()];
    const yr=dmy[3].length===2?`20${dmy[3]}`:dmy[3];
    if(mon)return `${yr}-${mon}-${day}`;
  }
  const n=Number(trimmed);
  if(!Number.isFinite(n)||n<20000||n>80000)return null;
  const ms=Date.UTC(1899,11,30)+Math.round(n)*86400000;
  return new Date(ms).toISOString().slice(0,10);
}

function parseRows(sheetXml:string,sst:string[],maxCols=14):{rowNum:number;cells:Map<number,string>}[]{
  const rows:{rowNum:number;cells:Map<number,string>}[]=[];
  const rowRegex=/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  const cellRegex=/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let rm:RegExpExecArray|null;
  while((rm=rowRegex.exec(sheetXml))!==null){
    const body=rm[2];
    if(!body)continue;
    const rAttr=rm[1];
    const rNumMatch=/\br="(\d+)"/.exec(rAttr);
    const rowNum=rNumMatch?Number(rNumMatch[1]):rows.length+1;
    const cells=new Map<number,string>();
    let cm:RegExpExecArray|null;
    cellRegex.lastIndex=0;
    while((cm=cellRegex.exec(body))!==null){
      const inner=cm[2];
      if(!inner)continue;
      const cAttr=cm[1];
      const refMatch=/\br="([A-Za-z]+\d+)"/.exec(cAttr);
      if(!refMatch)continue;
      const ci=colRefToIndex(refMatch[1]);
      if(ci<0||ci>maxCols)continue;
      const tMatch=/\bt="([^"]+)"/.exec(cAttr);
      const t=tMatch?tMatch[1]:'';
      let val='';
      if(t==='inlineStr'){
        const tRegex=/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g;
        let tm:RegExpExecArray|null;
        while((tm=tRegex.exec(inner))!==null){if(tm[1])val+=decodeXml(tm[1]);}
      }else if(t==='e'){
        continue;
      }else{
        const vMatch=/<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
        if(vMatch){
          const raw=decodeXml(vMatch[1]);
          if(t==='s'){
            const idx=Number(raw);
            val=Number.isInteger(idx)&&idx>=0&&idx<sst.length?sst[idx]:raw;
          }else{
            val=raw;
          }
        }
      }
      const cleaned=val.replace(/\s+/g,' ').trim();
      if(cleaned&&!/^#(NAME|REF|VALUE|N\/A|DIV\/0)!\*?$/i.test(cleaned))cells.set(ci,cleaned);
    }
    if(cells.size>0)rows.push({rowNum,cells});
  }
  return rows;
}

interface WorkbookSheetInfo{
  name:string;
  path:string;
  visible:boolean;
}

function listWorkbookSheets(entries:Map<string,Buffer>):WorkbookSheetInfo[]{
  const wbXml=entries.get('xl/workbook.xml')?.toString('utf8')||'';
  const relsXml=entries.get('xl/_rels/workbook.xml.rels')?.toString('utf8')||'';
  const relMap=new Map<string,string>();
  const relRegex=/<Relationship\b([^>]*)/g;
  let m:RegExpExecArray|null;
  while((m=relRegex.exec(relsXml))!==null){
    const id=/\bId="([^"]+)"/.exec(m[1])?.[1];
    const target=/\bTarget="([^"]+)"/.exec(m[1])?.[1];
    if(id&&target){
      relMap.set(id,target.startsWith('xl/')?target:'xl/'+target.replace(/^\/+/,''));
    }
  }
  const sheetRegex=/<sheet\b([^>]*)/g;
  const candidates:WorkbookSheetInfo[]=[];
  while((m=sheetRegex.exec(wbXml))!==null){
    const name=decodeXml(/\bname="([^"]+)"/.exec(m[1])?.[1]||'Sheet1');
    const rid=/\br:id="([^"]+)"/.exec(m[1])?.[1]||'';
    const state=/\bstate="([^"]+)"/.exec(m[1])?.[1]||'visible';
    const path=relMap.get(rid)||'xl/worksheets/sheet1.xml';
    if(entries.has(path))candidates.push({name,path,visible:state==='visible'});
  }
  return candidates;
}

function findTargetSheetPath(entries:Map<string,Buffer>):{sheetPath:string;sheetName:string;sheets:WorkbookSheetInfo[]}{
  const candidates=listWorkbookSheets(entries);
  const preferred=candidates.find(c=>/^wbs$/i.test(c.name.trim()))
    ||candidates.find(c=>/\bwbs\b|delivery\s*plan|project\s*schedule|sap\s*activate/i.test(c.name))
    ||candidates.find(c=>c.visible)
    ||candidates[0];
  if(!preferred)throw new Error('No readable worksheet found in Excel file');
  return {sheetPath:preferred.path,sheetName:preferred.name,sheets:candidates};
}

function appendUniqueStatus(target:string[],raw:string){
  for(const part of raw.split(/[,;|]+/).map(s=>s.trim()).filter(Boolean)){
    if(!target.some(existing=>existing.toLowerCase()===part.toLowerCase())){
      target.push(part.slice(0,60));
    }
  }
}

function parseWbsStatusMap(entries:Map<string,Buffer>,sst:string[],sheets:WorkbookSheetInfo[],primarySheetPath:string):Map<string,string[]>{
  const statusMap=new Map<string,string[]>();
  const secondary=sheets
    .filter(s=>s.path!==primarySheetPath)
    .sort((a,b)=>{
      const aScore=/^(sheet1|status(es)?|workflow)$/i.test(a.name.trim())?0:1;
      const bScore=/^(sheet1|status(es)?|workflow)$/i.test(b.name.trim())?0:1;
      return aScore-bScore;
    });

  for(const s of secondary){
    const xml=entries.get(s.path)?.toString('utf8');
    if(!xml)continue;
    const rows=parseRows(xml,sst,10);
    if(!rows.length)continue;

    let colWbs=-1;
    let colStatus=-1;
    let headerRowNum=0;
    for(const r of rows.slice(0,10)){
      const entriesList=[...r.cells.entries()];
      const wCol=entriesList.find(([,v])=>/^wbs(\s*id)?$/i.test(v.trim()));
      const sCol=entriesList.find(([,v])=>/^(status(es)?|board\s*status(es)?)$/i.test(v.trim()));
      if(wCol&&sCol){
        colWbs=wCol[0];
        colStatus=sCol[0];
        headerRowNum=r.rowNum;
        break;
      }
    }

    if(headerRowNum>0){
      for(const r of rows){
        if(r.rowNum<=headerRowNum)continue;
        const wbs=(r.cells.get(colWbs)||'').trim();
        const st=(r.cells.get(colStatus)||'').trim();
        if(!wbs||!st||!/^\d+(?:\.\d+)*$/.test(wbs))continue;
        const list=statusMap.get(wbs)||[];
        appendUniqueStatus(list,st);
        if(list.length)statusMap.set(wbs,list);
      }
    }else{
      // Support headerless 2-column sheets (e.g. Sheet1: Col A = 1.1, Col B = In progress)
      for(const r of rows){
        const entriesList=[...r.cells.entries()].sort((a,b)=>a[0]-b[0]);
        if(entriesList.length<2)continue;
        const wbs=entriesList[0][1].trim();
        const st=entriesList[1][1].trim();
        if(!/^\d+(?:\.\d+)+$/.test(wbs)||!st)continue;
        const list=statusMap.get(wbs)||[];
        appendUniqueStatus(list,st);
        if(list.length)statusMap.set(wbs,list);
      }
    }
  }
  return statusMap;
}

function parseIntOpt(s:string|undefined):number|null{
  if(!s)return null;
  const n=Number(s);
  if(!Number.isFinite(n)||n<=0)return null;
  return Math.round(n);
}

function parseWbsSheet(rows:{rowNum:number;cells:Map<number,string>}[],title:string,templateName:string,statusMap:Map<string,string[]>):ImportedPlan|null{
  let headerRowNum=0;
  let colWbs=0,colTask=1,colPhase=2,colStartWk=3,colEndWk=4,colDur=5,colStartDate=6,colEndDate=7,colPred=8,colOwner=9,colStatuses=-1;

  for(const r of rows){
    const entriesList=[...r.cells.entries()];
    const hasWbs=entriesList.find(([,v])=>/^wbs(\s*id)?$/i.test(v));
    const hasTask=entriesList.find(([,v])=>/^(task(\s*\/\s*deliverable)?|deliverable|activity)$/i.test(v));
    const hasPhase=entriesList.find(([,v])=>/^phase$/i.test(v));
    const hasStartWk=entriesList.find(([,v])=>/^start\s*w(ee)?k$/i.test(v));
    if(hasWbs&&(hasTask||hasPhase||hasStartWk)){
      headerRowNum=r.rowNum;
      colWbs=hasWbs[0];
      colTask=hasTask?.[0]??colWbs+1;
      colPhase=hasPhase?.[0]??colTask+1;
      colStartWk=hasStartWk?.[0]??colPhase+1;
      colEndWk=entriesList.find(([,v])=>/^end\s*w(ee)?k$/i.test(v))?.[0]??colStartWk+1;
      colDur=entriesList.find(([,v])=>/duration/i.test(v))?.[0]??colEndWk+1;
      colStartDate=entriesList.find(([,v])=>/^start\s*date$/i.test(v))?.[0]??colDur+1;
      colEndDate=entriesList.find(([,v])=>/^end\s*date$/i.test(v))?.[0]??colStartDate+1;
      colPred=entriesList.find(([,v])=>/predecessor/i.test(v))?.[0]??colEndDate+1;
      colOwner=entriesList.find(([,v])=>/owner|resource/i.test(v))?.[0]??colPred+1;
      colStatuses=entriesList.find(([,v])=>/^(status(es)?|workflow\s*status(es)?)$/i.test(v))?.[0]??-1;
      break;
    }
  }

  if(!headerRowNum)return null;

  const phases:ImportedPhase[]=[];
  const phaseByKey=new Map<string,ImportedPhase>();
  let currentPhase:ImportedPhase|null=null;
  let detectedStartDate:string|null=null;

  for(const r of rows){
    if(r.rowNum<=headerRowNum)continue;
    const wbsRaw=(r.cells.get(colWbs)||'').trim();
    const taskName=(r.cells.get(colTask)||'').trim();
    const phaseTag=(r.cells.get(colPhase)||'').trim();
    if(!wbsRaw&&!taskName)continue;

    const startWeek=parseIntOpt(r.cells.get(colStartWk));
    const endWeek=parseIntOpt(r.cells.get(colEndWk));
    const durationDays=parseIntOpt(r.cells.get(colDur));
    const startDate=parseExcelDateCell(r.cells.get(colStartDate));
    const dueDate=parseExcelDateCell(r.cells.get(colEndDate));
    if(!detectedStartDate&&startDate)detectedStartDate=startDate;
    const predecessor=(r.cells.get(colPred)||'').trim().slice(0,200);
    const ownerResource=(r.cells.get(colOwner)||'').trim().slice(0,160);
    const rowStatuses:string[]=[];
    if(wbsRaw){
      const fromSheet=statusMap.get(wbsRaw)||(wbsRaw.includes('.')?undefined:statusMap.get(`${wbsRaw}.0`));
      if(fromSheet?.length)for(const st of fromSheet)appendUniqueStatus(rowStatuses,st);
    }
    if(colStatuses>=0){
      const inline=(r.cells.get(colStatuses)||'').trim();
      if(inline)appendUniqueStatus(rowStatuses,inline);
    }

    const isZeroSummary=/^\d+\.0+$/.test(wbsRaw);
    const parts=wbsRaw.split('.').filter(Boolean);
    const major=parts[0]||'';
    const isPhaseRow=isZeroSummary||(parts.length===1&&!currentPhase)||(!wbsRaw&&Boolean(phaseTag)&&!phaseByKey.has(phaseTag));

    if(isPhaseRow){
      const key=major||phaseTag||String(phases.length+1);
      const ph:ImportedPhase={
        wbsCode:wbsRaw||`${phases.length+1}.0`,
        name:(taskName||phaseTag||`Phase ${phases.length+1}`).slice(0,120),
        phaseTag:phaseTag||taskName.slice(0,40),
        description:'',
        startDate,
        dueDate,
        startWeek,
        endWeek,
        durationDays,
        predecessor,
        ownerResource,
        ...(rowStatuses.length?{visibleStatuses:rowStatuses}:{}),
        deliverables:[],
      };
      phases.push(ph);
      if(major)phaseByKey.set(major,ph);
      if(phaseTag)phaseByKey.set(phaseTag.toLowerCase(),ph);
      currentPhase=ph;
      continue;
    }

    let ph:ImportedPhase|undefined=(major?phaseByKey.get(major):undefined)||(phaseTag?phaseByKey.get(phaseTag.toLowerCase()):undefined)||(currentPhase??undefined);
    if(!ph){
      const fallbackCode=major?`${major}.0`:`${phases.length+1}.0`;
      ph={
        wbsCode:fallbackCode,
        name:(phaseTag||`Phase ${phases.length+1}`).slice(0,120),
        phaseTag:phaseTag||`Phase ${phases.length+1}`,
        description:'',
        startWeek,
        endWeek,
        durationDays,
        predecessor:'',
        ownerResource:'',
        deliverables:[],
      };
      phases.push(ph);
      if(major)phaseByKey.set(major,ph);
      if(phaseTag)phaseByKey.set(phaseTag.toLowerCase(),ph);
      currentPhase=ph;
    }

    if(parts.length>=3&&ph.deliverables.length>0){
      const dlWbs=`${parts[0]}.${parts[1]}`;
      const targetDl=ph.deliverables.find(d=>d.wbsCode===dlWbs)||ph.deliverables[ph.deliverables.length-1];
      targetDl.tasks.push({
        wbsCode:wbsRaw,
        name:(taskName||`Task ${wbsRaw}`).slice(0,220),
        workstream:phaseTag||ph.phaseTag||'',
        cleanCore:false,
        tags:[],
        dayNumber:null,
        durationDays,
        startWeek,
        endWeek,
        predecessor,
        ownerResource,
      });
    }else{
      const dlWbs=wbsRaw||`${ph.wbsCode.replace(/\.0$/,'')}.${ph.deliverables.length+1}`;
      const dlStatuses=rowStatuses.length?[...rowStatuses]:(statusMap.get(dlWbs)||undefined);
      ph.deliverables.push({
        wbsCode:dlWbs,
        name:(taskName||`Deliverable ${wbsRaw}`).slice(0,160),
        workstream:phaseTag||ph.phaseTag||'',
        cleanCore:false,
        tags:[],
        dayNumber:null,
        durationDays,
        startWeek,
        endWeek,
        startDate,
        dueDate,
        predecessor,
        ownerResource,
        ...(dlStatuses?.length?{visibleStatuses:[...dlStatuses]}:{}),
        tasks:[],
      });
    }
  }

  if(!phases.length){
    throw new Error('No WBS phases or deliverables were found under the WBS header row.');
  }

  return {
    title,
    templateName,
    startDate:detectedStartDate,
    phases,
  };
}

export function parseProjectPlanWorkbook(buffer:Buffer,filename='Imported Plan'):ImportedPlan{
  const entries=readZipEntries(buffer);
  const sst=entries.has('xl/sharedStrings.xml')
    ?parseSharedStrings(entries.get('xl/sharedStrings.xml')!.toString('utf8'))
    :[];
  const {sheetPath,sheets}=findTargetSheetPath(entries);
  const statusMap=parseWbsStatusMap(entries,sst,sheets,sheetPath);
  const sheetXml=entries.get(sheetPath)!.toString('utf8');
  const rows=parseRows(sheetXml,sst,14);

  let title=filename.replace(/\.(xlsm|xlsx)$/i,'').trim()||'WBS Project Plan';
  for(const r of rows){
    if(r.rowNum===1){
      const t=[...r.cells.values()].find(v=>v.length>3);
      if(t)title=t.slice(0,120);
      break;
    }
  }

  const templateName=filename.replace(/\.(xlsm|xlsx)$/i,'').trim()||'WBS Excel Import';
  const wbsPlan=parseWbsSheet(rows,title,templateName,statusMap);
  if(wbsPlan)return wbsPlan;

  // Fallback for legacy SAP Activate L1/L2/L3 workbooks
  let startDate:string|null=null;
  let headerRowNum=0;
  let colL1=1,colL2=2,colL3=3,colActivity=4,colWorkstream=5,colCleanCore=6,colTags=7,colDay=8,colDur=9;

  for(const r of rows){
    for(const [ci,val] of r.cells){
      if(/project\s*start\s*date/i.test(val)){
        const nextVal=r.cells.get(ci+1)||r.cells.get(ci+2)||'';
        const parsed=parseExcelDateCell(nextVal);
        if(parsed)startDate=parsed;
      }
    }
    const entriesList=[...r.cells.entries()];
    const hasL1=entriesList.find(([,v])=>/^l1$/i.test(v));
    const hasL2=entriesList.find(([,v])=>/^l2$/i.test(v));
    const hasL3=entriesList.find(([,v])=>/^l3$/i.test(v));
    const hasAct=entriesList.find(([,v])=>/^activity/i.test(v));
    if(hasL1&&hasL2&&hasL3&&hasAct){
      headerRowNum=r.rowNum;
      colL1=hasL1[0];
      colL2=hasL2[0];
      colL3=hasL3[0];
      colActivity=hasAct[0];
      const sameWorkstream=entriesList.find(([,v])=>/workstream/i.test(v));
      const sameTags=entriesList.find(([,v])=>/^tags?$/i.test(v));
      colWorkstream=sameWorkstream?.[0]??colActivity+1;
      colCleanCore=entriesList.find(([,v])=>/clean\s*core/i.test(v))?.[0]??colActivity+2;
      colTags=sameTags?.[0]??colActivity+3;
      colDay=entriesList.find(([,v])=>/day\s*number/i.test(v))?.[0]??colActivity+4;
      colDur=entriesList.find(([,v])=>/duration/i.test(v))?.[0]??colActivity+5;
      const nextRow=rows.find(nr=>nr.rowNum===r.rowNum+1);
      if(nextRow){
        const nextEntries=[...nextRow.cells.entries()];
        const nextWs=nextEntries.find(([,v])=>/workstream/i.test(v));
        const nextTg=nextEntries.find(([,v])=>/^tags?$/i.test(v));
        if(nextWs||nextTg){
          if(nextWs)colWorkstream=nextWs[0];
          if(nextTg)colTags=nextTg[0];
          headerRowNum=nextRow.rowNum;
        }
      }
      break;
    }
  }

  if(!headerRowNum){
    throw new Error('Invalid Excel template format. Use "Download Sample Template" and keep the required columns: WBS ID, Task / Deliverable, Phase, Start Wk, End Wk, Duration (Days), Start Date, End Date, Predecessor, Owner / Resource.');
  }

  const phases:ImportedPhase[]=[];
  const phaseByWbs=new Map<string,ImportedPhase>();
  let currentPhase:ImportedPhase|null=null;
  let currentDeliv:ImportedDeliverable|null=null;

  const ensurePhase=(rawL1:string):ImportedPhase=>{
    const key:string=rawL1||(currentPhase?currentPhase.wbsCode:'1');
    const found=phaseByWbs.get(key)||currentPhase;
    if(found)return found;
    const created:ImportedPhase={wbsCode:key,name:`Phase ${key}`,description:'',deliverables:[]};
    phases.push(created);
    phaseByWbs.set(key,created);
    currentPhase=created;
    return created;
  };

  for(const r of rows){
    if(r.rowNum<=headerRowNum)continue;
    const l1=r.cells.get(colL1)||'';
    const l2=r.cells.get(colL2)||'';
    const l3=r.cells.get(colL3)||'';
    const activity=(r.cells.get(colActivity)||'').slice(0,220);
    if(!activity)continue;

    const workstream=(r.cells.get(colWorkstream)||'').slice(0,120);
    const cleanCore=/^x$/i.test(r.cells.get(colCleanCore)||'')||/^true|yes|1$/i.test(r.cells.get(colCleanCore)||'');
    const rawTags=r.cells.get(colTags)||'';
    const tags=rawTags?rawTags.split(/[,;]+/).map(s=>s.trim()).filter(Boolean).slice(0,10):[];
    const dayNumber=parseIntOpt(r.cells.get(colDay));
    const durationDays=parseIntOpt(r.cells.get(colDur));

    if(l1&&!l2&&!l3){
      const ph:ImportedPhase={wbsCode:l1,name:activity.slice(0,120),description:'',deliverables:[]};
      phases.push(ph);
      phaseByWbs.set(l1,ph);
      currentPhase=ph;
      currentDeliv=null;
    }else if(l2&&!l3){
      const ph=ensurePhase(l1);
      const wbsCode=`${ph.wbsCode}.${l2}`.replace(/^\.+/,'');
      const dl:ImportedDeliverable={
        wbsCode,
        name:activity.slice(0,160),
        workstream,
        cleanCore,
        tags,
        dayNumber,
        durationDays,
        tasks:[],
      };
      ph.deliverables.push(dl);
      currentDeliv=dl;
    }else{
      const ph=ensurePhase(l1);
      let dl:ImportedDeliverable|null=currentDeliv;
      if(!dl||(l2&&dl.wbsCode!==`${ph.wbsCode}.${l2}`)){
        const dlWbs=l2?`${ph.wbsCode}.${l2}`:`${ph.wbsCode}.1`;
        const existing=ph.deliverables.find(d=>d.wbsCode===dlWbs);
        if(existing){
          dl=existing;
        }else{
          dl={
            wbsCode:dlWbs,
            name:`Deliverable ${dlWbs}`,
            workstream,
            cleanCore,
            tags:[],
            dayNumber:null,
            durationDays:null,
            tasks:[],
          };
          ph.deliverables.push(dl);
        }
        currentDeliv=dl;
      }
      const tWbs=l3?`${dl.wbsCode}.${l3}`:`${dl.wbsCode}.${dl.tasks.length+1}`;
      dl.tasks.push({
        wbsCode:tWbs,
        name:activity,
        workstream,
        cleanCore,
        tags,
        dayNumber,
        durationDays,
      });
    }
  }

  if(!phases.length){
    throw new Error('Could not find readable WBS phases/tasks in this Excel file.');
  }

  return {
    title,
    templateName,
    startDate,
    phases,
  };
}

export const parseSapActivateWorkbook=parseProjectPlanWorkbook;

const CRC32_TABLE=(()=>{
  const t=new Uint32Array(256);
  for(let i=0;i<256;i++){
    let c=i;
    for(let j=0;j<8;j++)c=(c&1)?(0xedb88320^(c>>>1)):(c>>>1);
    t[i]=c>>>0;
  }
  return t;
})();

function crc32(buf:Buffer):number{
  let c=0xffffffff;
  for(let i=0;i<buf.length;i++)c=CRC32_TABLE[(c^buf[i])&0xff]^(c>>>8);
  return (c^0xffffffff)>>>0;
}

function buildStoredZip(files:{name:string;data:Buffer}[]):Buffer{
  const locals:Buffer[]=[];
  const centrals:Buffer[]=[];
  let offset=0;
  for(const f of files){
    const nameBuf=Buffer.from(f.name,'utf8');
    const crc=crc32(f.data);
    const local=Buffer.alloc(30+nameBuf.length);
    local.writeUInt32LE(0x04034b50,0);
    local.writeUInt16LE(20,4);
    local.writeUInt16LE(0,6);
    local.writeUInt16LE(0,8);
    local.writeUInt16LE(0,10);
    local.writeUInt16LE(0,12);
    local.writeUInt32LE(crc,14);
    local.writeUInt32LE(f.data.length,18);
    local.writeUInt32LE(f.data.length,22);
    local.writeUInt16LE(nameBuf.length,26);
    local.writeUInt16LE(0,28);
    nameBuf.copy(local,30);

    const central=Buffer.alloc(46+nameBuf.length);
    central.writeUInt32LE(0x02014b50,0);
    central.writeUInt16LE(20,4);
    central.writeUInt16LE(20,6);
    central.writeUInt16LE(0,8);
    central.writeUInt16LE(0,10);
    central.writeUInt16LE(0,12);
    central.writeUInt16LE(0,14);
    central.writeUInt32LE(crc,16);
    central.writeUInt32LE(f.data.length,20);
    central.writeUInt32LE(f.data.length,24);
    central.writeUInt16LE(nameBuf.length,28);
    central.writeUInt16LE(0,30);
    central.writeUInt16LE(0,32);
    central.writeUInt16LE(0,34);
    central.writeUInt16LE(0,36);
    central.writeUInt32LE(0,38);
    central.writeUInt32LE(offset,42);
    nameBuf.copy(central,46);

    locals.push(local,f.data);
    centrals.push(central);
    offset+=local.length+f.data.length;
  }
  const cdBuf=Buffer.concat(centrals);
  const eocd=Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50,0);
  eocd.writeUInt16LE(0,4);
  eocd.writeUInt16LE(0,6);
  eocd.writeUInt16LE(files.length,8);
  eocd.writeUInt16LE(files.length,10);
  eocd.writeUInt32LE(cdBuf.length,12);
  eocd.writeUInt32LE(offset,16);
  eocd.writeUInt16LE(0,20);
  return Buffer.concat([...locals,cdBuf,eocd]);
}

function xmlEsc(s:string):string{
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function idxToCol(idx:number):string{
  let n=idx+1,out='';
  while(n>0){
    const r=(n-1)%26;
    out=String.fromCharCode(65+r)+out;
    n=Math.floor((n-1)/26);
  }
  return out;
}

function isoToExcelSerial(iso:string):number{
  const ms=Date.UTC(Number(iso.slice(0,4)),Number(iso.slice(5,7))-1,Number(iso.slice(8,10)));
  return Math.round((ms-Date.UTC(1899,11,30))/86400000);
}

function addCalDays(startIso:string,days:number):string{
  const d=new Date(startIso+'T00:00:00Z');
  d.setUTCDate(d.getUTCDate()+days);
  return d.toISOString().slice(0,10);
}

const SAMPLE_STATUS_PRESETS:string[][]=[
  ['To do','In progress','In Review','Done'],
  ['To do','In progress','Done'],
  ['In progress','In Review','Done'],
  ['To do','In Review','Done'],
  ['In progress','Done'],
];

function defaultStatusesForDeliverable(wbsCode:string,seqIdx:number):string[]{
  if(wbsCode==='1.1')return ['In progress','Done'];
  if(wbsCode==='1.2')return ['To do','In progress','In Review','Done'];
  if(wbsCode==='1.3')return ['To do','In Review','Done'];
  return SAMPLE_STATUS_PRESETS[seqIdx%SAMPLE_STATUS_PRESETS.length];
}

export function buildSamplePlanXlsx(plan?:ImportedPlan):Buffer{
  const startBase=plan?.startDate||'2026-06-01';
  const title=plan?.title||'WORK BREAKDOWN STRUCTURE (WBS) - 3.5 MONTH DELIVERY PLAN';
  const rows:(string|number)[][]=[
    [title],
    ['WBS ID','Task / Deliverable','Phase','Start Wk','End Wk','Duration (Days)','Start Date','End Date','Predecessor','Owner / Resource'],
  ];
  const rowStyles:number[]=[1,1];
  const statusSheetPairs:[string,string][]=[];

  const sourcePhases=plan?.phases||[];
  const phaseColorStyle=(idx:number)=>2+(idx%4);
  let delivSeq=0;

  for(let pIdx=0;pIdx<sourcePhases.length;pIdx++){
    const ph=sourcePhases[pIdx];
    const sw=ph.startWeek??1;
    const ew=ph.endWeek??sw;
    const dur=ph.durationDays??Math.max(1,ew-sw+1);
    const sDate=isoToExcelSerial(addCalDays(startBase,(sw-1)*7));
    const eDate=isoToExcelSerial(addCalDays(startBase,(ew-1)*7+4));
    rows.push([
      ph.wbsCode||`${pIdx+1}.0`,
      ph.name,
      ph.phaseTag||ph.name.split(/\s+/)[0]||'Phase',
      sw,
      ew,
      dur,
      sDate,
      eDate,
      ph.predecessor||'',
      ph.ownerResource||'',
    ]);
    rowStyles.push(phaseColorStyle(pIdx));

    for(const dl of ph.deliverables){
      const dSw=dl.startWeek??sw;
      const dEw=dl.endWeek??dSw;
      const dDur=dl.durationDays??Math.max(1,dEw-dSw+1);
      const dStart=isoToExcelSerial(dl.startDate||addCalDays(startBase,(dSw-1)*7));
      const dEnd=isoToExcelSerial(dl.dueDate||addCalDays(startBase,(dEw-1)*7+4));
      rows.push([
        dl.wbsCode,
        dl.name,
        dl.workstream||ph.phaseTag||'',
        dSw,
        dEw,
        dDur,
        dStart,
        dEnd,
        dl.predecessor||'',
        dl.ownerResource||'',
      ]);
      rowStyles.push(0);

      const stList=dl.visibleStatuses?.length?dl.visibleStatuses:defaultStatusesForDeliverable(dl.wbsCode,delivSeq);
      delivSeq++;
      for(const st of stList){
        statusSheetPairs.push([dl.wbsCode,st]);
      }
    }
  }

  const sheetRowsXml=rows.map((row,rIdx)=>{
    const rNum=rIdx+1;
    const baseStyle=rowStyles[rIdx]||0;
    const cellsXml=row.map((val,cIdx)=>{
      if(val===''||val===undefined)return '';
      const ref=`${idxToCol(cIdx)}${rNum}`;
      const isDateCell=rNum>=3&&(cIdx===6||cIdx===7)&&typeof val==='number';
      const sId=isDateCell?(baseStyle>0?baseStyle+5:6):baseStyle;
      const sAttr=sId?` s="${sId}"`:'';
      if(typeof val==='number'){
        return `<c r="${ref}"${sAttr}><v>${val}</v></c>`;
      }
      return `<c r="${ref}" t="inlineStr"${sAttr}><is><t>${xmlEsc(String(val))}</t></is></c>`;
    }).filter(Boolean).join('');
    if(!cellsXml)return '';
    return `<row r="${rNum}">${cellsXml}</row>`;
  }).filter(Boolean).join('');

  const sheet2RowsXml=statusSheetPairs.map(([wbsId,st],idx)=>{
    const rNum=idx+1;
    return `<row r="${rNum}"><c r="A${rNum}" t="inlineStr"><is><t>${xmlEsc(wbsId)}</t></is></c><c r="B${rNum}" t="inlineStr"><is><t>${xmlEsc(st)}</t></is></c></row>`;
  }).join('');

  const sheetXml=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="10" customWidth="1"/><col min="2" max="2" width="58" customWidth="1"/><col min="3" max="3" width="14" customWidth="1"/><col min="4" max="6" width="14" customWidth="1"/><col min="7" max="8" width="14" customWidth="1"/><col min="9" max="9" width="22" customWidth="1"/><col min="10" max="10" width="28" customWidth="1"/></cols><sheetData>${sheetRowsXml}</sheetData><mergeCells count="1"><mergeCell ref="A1:J1"/></mergeCells></worksheet>`;
  const sheet2Xml=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="1" width="12" customWidth="1"/><col min="2" max="2" width="22" customWidth="1"/></cols><sheetData>${sheet2RowsXml}</sheetData></worksheet>`;
  const contentTypes=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;
  const rootRels=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const wbXml=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="WBS" sheetId="1" r:id="rId1"/><sheet name="Sheet1" sheetId="2" r:id="rId2"/></sheets></workbook>`;
  const wbRels=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const stylesXml=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd-mmm-yy"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F3864"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFBFBFBF"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF9DC3E6"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFA9D18E"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFD966"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="11"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="6" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"/><xf numFmtId="164" fontId="2" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"/><xf numFmtId="164" fontId="2" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"/><xf numFmtId="164" fontId="2" fillId="6" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"/></cellXfs></styleSheet>`;

  return buildStoredZip([
    {name:'[Content_Types].xml',data:Buffer.from(contentTypes,'utf8')},
    {name:'_rels/.rels',data:Buffer.from(rootRels,'utf8')},
    {name:'xl/workbook.xml',data:Buffer.from(wbXml,'utf8')},
    {name:'xl/_rels/workbook.xml.rels',data:Buffer.from(wbRels,'utf8')},
    {name:'xl/styles.xml',data:Buffer.from(stylesXml,'utf8')},
    {name:'xl/worksheets/sheet1.xml',data:Buffer.from(sheetXml,'utf8')},
    {name:'xl/worksheets/sheet2.xml',data:Buffer.from(sheet2Xml,'utf8')},
  ]);
}

export const statuses=['To do','In progress','In review','Done'] as const;
export const priorities=['Lowest','Low','Medium','High','Highest'] as const;
export type Status=string;
export const departments=['SAP','AI','HR','SALES','SFDC'] as const;
export const designations=['Manager','VP','HR','TL','Developer'] as const;
export const rateRoles=['Junior Developer','Senior Developer','Lead Developer','Full Stack Developer','Backend Developer','Frontend Developer','QA Engineer','DevOps Engineer','UI/UX Designer','Business Analyst','Solution Architect','Project Manager','Consultant'] as const;
export interface Member{id:number;name:string;initials:string;color:string;role:string;userId?:number|null;department?:string|null;designation?:string|null;reportsTo?:number|null;status?:string|null;resourceType?:string|null}
export interface Master{id:number;value:string}
export interface Masters{department:Master[];designation:Master[];status:Master[];role?:Master[]}
export interface Rate{id:number;role:string|null;validFrom:string|null;validTo:string|null;currency:string;rate:number;type:string;status:string}
export interface Client{id:number;name:string}
export interface Project{id:string;clientId:number|null;name:string;description:string;icon:string;color:string;status:string;progress:number;visibility?:string;accessRole?:string;workflow?:{states:{name:string;category:string;wipLimit?:number}[];transitions:unknown[]}}
export interface ProjectPlanTask{id:number;deliverableId:number;phaseId:number;projectId:string;wbsCode:string;name:string;workstream:string;cleanCore:boolean;tags:string[];dayNumber:number|null;startWeek?:number|null;endWeek?:number|null;durationDays:number|null;predecessor?:string;ownerResource?:string;assigneeId?:number|null;issueId?:string|null;sort:number}
export interface ProjectDeliverable{id:number;phaseId:number;projectId:string;wbsCode?:string;name:string;description:string;startDate?:string|null;dueDate:string|null;workstream?:string;cleanCore?:boolean;tags?:string[];assigneeIds?:number[];dayNumber?:number|null;startWeek?:number|null;endWeek?:number|null;durationDays?:number|null;predecessor?:string;ownerResource?:string;issueId?:string|null;sort:number;visibleStatuses?:string[]|null;tasks?:ProjectPlanTask[]}
export interface ProjectPhase{id:number;planId:number;projectId:string;wbsCode?:string;name:string;phaseTag?:string;description:string;startDate?:string|null;dueDate?:string|null;startWeek?:number|null;endWeek?:number|null;durationDays?:number|null;predecessor?:string;ownerResource?:string;sort:number;visibleStatuses?:string[]|null;deliverables:ProjectDeliverable[]}
export interface ProjectPlan{id:number;projectId:string;name:string;description:string;startDate?:string|null;endDate?:string|null;templateName?:string;visibleStatuses:string[];createdAt:string;phases:ProjectPhase[]}
export interface Issue{id:string;project:string;title:string;description:string;status:Status;priority:string;type:string;assignee:number;assigneeIds?:number[];points:number;due:string|null;sprintId:number|null;hours:number;completed:boolean;version:number;customValues?:Record<string,unknown>;start?:string|null;labels?:string[];parentId?:string|null;releaseId?:number|null;phaseId?:number|null;deliverableId?:number|null;statusSince?:string|null;slaPausedAt?:string|null;slaPausedMs?:number}
export interface Transition{from:string|null;to:string;at:string}
export interface Detail extends Issue{comments:{id:number;text:string;author:number;time:string}[];history:{id:number;text:string;time:string}[];transitions?:Transition[]}
export interface Sprint{id:number;name:string;goal:string;start:string;end:string;active:boolean;project?:string|null}
export interface Worklog{id:number;issue:string;member:number;date:string;hours:number;description:string}
export interface Rule{id:number;name:string;status:Status;priority:string;enabled:boolean;definition?:{trigger:string;actions:unknown[]}|null;project?:string|null}
export interface State{clients:Client[];projects:Project[];plans?:ProjectPlan[];issues:Issue[];members:Member[];sprints:Sprint[];worklogs:Worklog[];rules:Rule[];activity:{id:number;action:string;time:string}[];releases?:{id:number;name:string;description:string;project:string;target:string|null;releasedAt:string|null}[];masters?:Masters;limits?:{issues:number;worklogs:number}}

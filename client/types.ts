export const statuses=['To do','In progress','In review','Done'] as const;
export const priorities=['Lowest','Low','Medium','High','Highest'] as const;
export type Status=string;
export interface Member{id:number;name:string;initials:string;color:string;role:string;userId?:number|null}
export interface Client{id:number;name:string}
export interface Project{id:string;clientId:number|null;name:string;description:string;icon:string;color:string;status:string;progress:number;visibility?:string;accessRole?:string;workflow?:{states:{name:string;category:string;wipLimit?:number}[];transitions:unknown[]}}
export interface Issue{id:string;project:string;title:string;description:string;status:Status;priority:string;type:string;assignee:number;points:number;due:string|null;sprintId:number|null;hours:number;completed:boolean;version:number;customValues?:Record<string,unknown>;start?:string|null;labels?:string[];parentId?:string|null;releaseId?:number|null}
export interface Detail extends Issue{comments:{id:number;text:string;author:number;time:string}[];history:{id:number;text:string;time:string}[]}
export interface Sprint{id:number;name:string;goal:string;start:string;end:string;active:boolean;project?:string|null}
export interface Worklog{id:number;issue:string;member:number;date:string;hours:number;description:string}
export interface Rule{id:number;name:string;status:Status;priority:string;enabled:boolean;definition?:{trigger:string;actions:unknown[]}|null;project?:string|null}
export interface State{clients:Client[];projects:Project[];issues:Issue[];members:Member[];sprints:Sprint[];worklogs:Worklog[];rules:Rule[];activity:{id:number;action:string;time:string}[];releases?:{id:number;name:string;description:string;project:string;target:string|null;releasedAt:string|null}[];limits?:{issues:number;worklogs:number}}

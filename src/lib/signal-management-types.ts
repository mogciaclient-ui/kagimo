export type SignalWorkspace={
 id:string;name:string;approvalRequired:boolean;operators:{name:string;role:'operator'}[];
 snsAccounts:{platform:string;username:string;status:string;lastSyncedAt:string|null;connectionCheck:{status:string;checkedAt:string|null;canPost:boolean|null;canFetchAnalytics:boolean|null}|null}[];
 posts:{total:number;byStatus:Record<string,number>;nextScheduledAt:string|null};
 usage:{snsAccounts:{used:number;unit:'account'};ai:{month:string;requests:number;spentOrReservedUsd:number;currency:'USD';workspaceBudgetUsd:number|null;workspaceRequestLimit:number|null}};
};
export type SignalOrganization={organizationId:string;workspaceCount:number;workspaces:SignalWorkspace[];usage:{snsAccounts:number;aiRequests:number;aiSpentOrReservedUsd:number;month:string;currency:'USD'};contract:null};
export type SignalReadStatus='ready'|'disabled'|'unavailable'|'forbidden'|'authentication_failed'|'not_ready'|'invalid_response';
export type SignalReadResult={status:SignalReadStatus;items:SignalOrganization[];asOf:string|null;requestIds:string[]};

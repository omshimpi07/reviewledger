export type Progress={status:string;note:string}|null
type Decision={status:string;rationale:string;reviewedMembershipRevision:number}
export type Finding={id:string;number:string;title:string;recommendationIds:string[];membershipRevision:number;decision:Decision;implementation:Progress}
export type Source={id:string;reviewerName:string;reviewerType:string}
export type Entry={id:string;reviewId:string;originalStart:number;originalEnd:number;displayText:string;wasEdited:boolean}
export type Conflict={id:string;findingIds:string[];resolutionStatus:string;resolution:string;rationale:string}
import type {CoverageAudit,PairSuggestionResult} from '../../server/src/domain/analysis.js'
export type Project={coverage:CoverageAudit;analysis:PairSuggestionResult;document?:{title:string;content:string;version:number};relationships:Conflict[];id:string;name:string;revision:number;findings:Finding[];reviews:Source[];recommendations:Entry[];
  activity:{id:string;entityId:string;createdAt:string;nextValue:{decision:Decision;implementation:Progress}}[]}
export const statuses=['Open','Accepted','Deferred','Declined']
export const reconsider=(f:Finding)=>f.decision.status!=='Open' && f.membershipRevision>f.decision.reviewedMembershipRevision
export const attention=(f:Finding)=>reconsider(f)||['Open','Deferred'].includes(f.decision.status)||(f.decision.status==='Accepted'&&f.implementation?.status!=='Verified')
export async function call<T>(path:string,token='',data?:unknown,method='POST',signal?:AbortSignal):Promise<T>{
  const response=await fetch('/api/v1/'+path,{
    method:data===undefined?'GET':method,body:JSON.stringify(data),cache:'no-store',
    headers:{'Content-Type':'application/json','X-Requested-With':'ReviewLedger','X-CSRF-Token':token},
    signal:AbortSignal.any([AbortSignal.timeout(15000),...(signal?[signal]:[])])
  })
  const body=await response.json()
  if(!response.ok) throw Error(body.error?.message || 'Request failed')
  return body.data
}
export const message=(e:unknown)=>e instanceof Error && e.constructor===Error?e.message:'Connection interrupted. Check the saved state before retrying.'

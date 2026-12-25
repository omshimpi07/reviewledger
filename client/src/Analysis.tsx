import {useEffect,useRef,useState} from 'react'
import {call,message,type Project} from './ledger.js'

type Props={p:Project;token:string;close:()=>void;inspect:(key:string)=>void;reload:()=>Promise<void>}
export function Analysis({p,token,close,inspect,reload}:Props){
  const dialog=useRef<HTMLDialogElement>(null)
  const [mapping,setMapping]=useState(!p.analysis.total)
  const [busy,setBusy]=useState(false)
  const [error,fail]=useState('')
  useEffect(()=>{
    const element=dialog.current!
    element.showModal()
    return ()=>element.close()
  },[])
  const {coverage:c,analysis}=p
  const findings=new Map(p.findings.map(f=>[f.id,f]))
  const reviews=new Map(p.reviews.map(r=>[r.id,r.reviewerName]))
  const targets=new Map(p.findings.flatMap(f=>f.recommendationIds.map(id=>[id,f] as const)))
  async function separate(left:string,right:string){
    setBusy(true);fail('')
    try{
      await call('projects/'+p.id+'/keep-separate',token,{expectedRevision:p.revision,findingIds:[left,right]})
      await reload()
    }catch(e){fail(message(e))}finally{setBusy(false)}
  }
  return <dialog ref={dialog} aria-label="Review analysis" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <div className="bar"><h2>Review analysis</h2><button disabled={busy} onClick={close}>Close</button></div>
    <div className="tabs">
      <button aria-pressed={!mapping} onClick={()=>setMapping(false)}>Suggestions {analysis.total}</button>
      <button aria-pressed={mapping} onClick={()=>setMapping(true)}>Coverage</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {mapping?<div>
      <h3>{c.status==='empty'?'No mappings yet':c.status==='complete'?c.recommendationCount+' recommendations mapped once':'Check memberships'}</h3>
      <p>Checks saved recommendations across all findings. Review the original text for ideas the parser may have missed.</p>
      {c.status!=='complete'&&<p>Missing {c.missingOccurrenceIds.length} · Unknown {c.unknownMembershipIds.length} · Duplicated {c.duplicateOccurrenceIds.length} · Repeated {c.repeatedMembershipIds.length} · Empty groups {c.emptyFindingIds.length}</p>}
      {p.recommendations.map((r,i)=>{
        const f=targets.get(r.id)
        return <article key={r.id}><small>{i+1} · {reviews.get(r.reviewId)} · offsets {r.originalStart}–{r.originalEnd}</small>
          <button className="jump" disabled={!f} onClick={()=>f&&inspect(f.id)}>{f?.number??'Missing'} · {r.displayText}</button>
        </article>
      })}
    </div>:<fieldset disabled={busy}>
      <small>Jaccard overlap compares shared terms with all distinct terms. Scores of 45% or more invite review. Nothing merges automatically.</small>
      {!analysis.total&&<p>No pending suggestions.</p>}
      {analysis.total>analysis.suggestions.length&&<p>Showing the top {analysis.suggestions.length} pairs.</p>}
      {analysis.suggestions.map(s=>{
        const warnings=Object.entries(s.differences).filter(([,v])=>v).map(([k])=>k)
        return <article key={s.leftFindingId+s.rightFindingId}>
          <strong>{Math.round(s.score*100)}% word overlap</strong>
          {warnings.length>0&&<em>Check differences · {warnings.join(', ')}</em>}
          <p>Shared terms · {s.sharedTerms.join(', ')}</p>
          {[s.leftFindingId,s.rightFindingId].map((id,i)=>{
            const f=findings.get(id)!
            const distinct=i?s.rightDistinctTerms:s.leftDistinctTerms
            return <div key={id}><button className="jump" onClick={()=>inspect(id)}>{f.number} · {f.title}</button>
              <small>Only here · {distinct.join(', ')||'None'}</small></div>
          })}
          <footer><button onClick={()=>separate(s.leftFindingId,s.rightFindingId)}>Keep separate</button></footer>
        </article>
      })}
    </fieldset>}
  </dialog>
}

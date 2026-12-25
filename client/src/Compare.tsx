import {useEffect,useRef,useState} from 'react'
import {sensitive,warning} from './privacy.js'
import {call,message,type Project,type Finding,type Conflict} from './ledger.js'

type Props={p:Project;token:string;selected?:Finding;close:()=>void;reload:()=>Promise<void>;inspect:(id:string)=>void}

export function Compare({p,token,selected,close,reload,inspect}:Props){
  const dialog=useRef<HTMLDialogElement>(null)
  const [left,a]=useState(p.reviews[0]?.id??'')
  const [right,b]=useState(p.reviews[1]?.id??'')
  const [first,setFirst]=useState(selected?.id??p.findings[0]?.id??'')
  const [second,setSecond]=useState('')
  const [error,fail]=useState('')
  const [busy,setBusy]=useState(false)
  const [conflicts,tab]=useState(p.reviews.length<2)
  useEffect(()=>{const el=dialog.current!;el.showModal();return ()=>el.close()},[])
  function group(id:string){
    const ids=new Set(p.recommendations.filter(r=>r.reviewId===id).map(r=>r.id))
    return p.findings.filter(f=>f.recommendationIds.some(k=>ids.has(k)))
  }
  const l=group(left),r=group(right)
  const sections:[string,Finding[]][]=[
    ['Shared findings',l.filter(f=>r.includes(f))],
    ['Only in first review',l.filter(f=>!r.includes(f))],
    ['Only in second review',r.filter(f=>!l.includes(f))]
  ]
  async function write(method:string,id='',fields:object={}){
    if(sensitive(...Object.values(fields).map(String))){fail(warning);return}
    setBusy(true);fail('')
    try{
      await call('projects/'+p.id+'/relationships'+(id?'/'+id:''),token,{expectedRevision:p.revision,...fields},method)
      await reload()
      setSecond('')
    }catch(e){fail(message(e))}finally{setBusy(false)}
  }
  const reviewerOptions=p.reviews.map((s,i)=><option key={s.id} value={s.id}>{i+1}. {s.reviewerName}</option>)
  const title=(f:Finding)=>f.number+' · '+f.title
  return <dialog ref={dialog} aria-label="Compare reviews" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <div className="bar"><h2>Review comparison</h2><button disabled={busy} onClick={close}>Close</button></div>
    <div className="tabs">
      <button aria-pressed={!conflicts} disabled={busy} onClick={()=>tab(false)}>Compare</button>
      <button aria-pressed={conflicts} disabled={busy} onClick={()=>tab(true)}>Conflicts {p.relationships.length}</button>
    </div>
    {!conflicts?<fieldset>
      <label>First review<select value={left} onChange={e=>a(e.target.value)}>{reviewerOptions}</select></label>
      <label>Second review<select value={right} onChange={e=>b(e.target.value)}>{reviewerOptions}</select></label>
      {left===right?<p>Select two different reviews.</p>:sections.map(([label,list])=><div key={label}>
        <strong>{label} · {list.length}</strong>
        {list.map(f=><button key={f.id} className="jump" onClick={()=>inspect(f.id)}>{title(f)}</button>)}
      </div>)}
    </fieldset>:<fieldset disabled={busy}>
      <label>First finding<select value={first} onChange={e=>{setFirst(e.target.value);setSecond('')}}>{p.findings.map(f=><option key={f.id} value={f.id}>{title(f)}</option>)}</select></label>
      <label>Conflicting finding<select value={second} onChange={e=>setSecond(e.target.value)}><option value="">Choose a finding</option>{p.findings.filter(f=>f.id!==first).map(f=><option key={f.id} value={f.id}>{title(f)}</option>)}</select></label>
      <button className="primary" disabled={!second} onClick={()=>write('POST','',{findingIds:[first,second]})}>Record conflict</button>
      {error&&<p role="alert">{error}</p>}
      {p.relationships.map(link=><Resolution key={link.id} link={link} write={write}
        names={link.findingIds.map(k=>title(p.findings.find(f=>f.id===k)!))}/>)}
    </fieldset>}
  </dialog>
}
function Resolution({link,names,write}:{link:Conflict;names:string[];write:(method:string,id:string,fields?:object)=>Promise<void>}){
  const [status,set]=useState(link.resolutionStatus)
  return <article>
    {names.map(n=><p key={n}>{n}</p>)}
    <form onSubmit={e=>{
      e.preventDefault()
      const fields=Object.fromEntries(new FormData(e.currentTarget))
      void write('PATCH',link.id,fields)
    }}>
      <label>Conflict status<select name="resolutionStatus" value={status} onChange={e=>set(e.target.value)}><option>Open</option><option>Deferred</option><option>Resolved</option></select></label>
      <label>Resolution<input name="resolution" defaultValue={link.resolution} required={status==='Resolved'} maxLength={2000}/></label>
      <label>Reason<textarea name="rationale" defaultValue={link.rationale} required={status==='Resolved'} maxLength={2000}/></label>
      <footer><button type="button" onClick={()=>{if(confirm('Unlink this conflict?'))void write('DELETE',link.id)}}>Unlink</button>
        <button className="primary">Save conflict</button></footer>
      <small>Saved status · {link.resolutionStatus}</small>
    </form>
  </article>
}

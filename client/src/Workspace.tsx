import { useEffect,useRef,useState } from 'react'
import { Link,useParams,useNavigate,useBlocker } from 'react-router-dom'
import { Brand } from './Brand.js'
import { Folder,Download,Plus,Search,CheckCircle2,Circle,Clock,MinusCircle,ArrowLeft,Files,List,History,ChevronDown,GitCompare,ChartNoAxesColumn,Split } from 'lucide-react'
import { attention,call,message,reconsider,statuses,type Project,type Finding,type Entry,type Source } from './ledger.js'
import { sensitive,warning } from './privacy.js'
import { Analysis } from './Analysis.js'
import { Compare } from './Compare.js'
import { Import } from './Import.js'
import css from './Workspace.module.css'

export function Workspace(){
  const {id}=useParams()
  return <Ledger key={id} id={id!}/>
}
function Ledger({id}:{id:string}){
  const {findingId}=useParams()
  const navigate=useNavigate()
  const path='projects/'+id
  const [p,setProject]=useState<Project>()
  const [token,setToken]=useState('')
  const [error,fail]=useState('')
  const searchBox=useRef<HTMLInputElement>(null)
  useEffect(()=>{
    function shortcut(event:KeyboardEvent){
      const field=searchBox.current
      if(!(event.ctrlKey||event.metaKey)||event.key.toLowerCase()!=='k'||!field?.offsetWidth||field.disabled||document.querySelector('dialog[open]'))return
      event.preventDefault()
      field.focus()
      field.select()
    }
    window.addEventListener('keydown',shortcut)
    return ()=>window.removeEventListener('keydown',shortcut)
  },[])
  const [query,search]=useState('')
  const [filter,select]=useState('All')
  const [analyzing,analyze]=useState(false)
  const [comparing,compare]=useState(false)
  const [importing,open]=useState(false)
  const [dirty,mark]=useState(false)
  const [saving,setSaving]=useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    const signal=controller.signal
    async function load(){
      const session=await call<{csrfToken:string}>('workspace','',{},'POST',signal)
      const data=await call<Project>(path,'',undefined,'GET',signal)
      if(!signal.aborted){setToken(session.csrfToken);setProject(data)}
    }
    load().catch(e=>{if(!signal.aborted)fail(message(e))})
    return ()=>controller.abort()
  },[path])
  useEffect(()=>{
    if(!dirty&&!importing&&!comparing)return
    function warn(e:BeforeUnloadEvent){e.preventDefault();e.returnValue=true}
    window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[dirty,importing,comparing])
  const blocker=useBlocker(({historyAction})=>historyAction==='POP'&&(dirty||saving||importing||comparing))
  useEffect(()=>{
    if(blocker.state!=='blocked')return
    if(saving||importing||comparing||!confirm('Discard unsaved decision changes?')){
      blocker.reset()
    }else{
      mark(false)
      blocker.proceed()
    }
  },[blocker,saving,importing,comparing])
  if(!p)return <main className={css.loading}><p role="status">{error||'Loading findings…'}</p><Link to="/projects">Back to projects</Link></main>
  const entries=new Map(p.recommendations.map(r=>[r.id,r]))
  const reviews=new Map(p.reviews.map(r=>[r.id,r]))
  const names=(f:Finding)=>Array.from(new Set(f.recommendationIds.map(k=>reviews.get(entries.get(k)!.reviewId)!.reviewerName))).join(' · ')
  const unresolved=new Set(p.relationships.filter(r=>r.resolutionStatus!=='Resolved').flatMap(r=>r.findingIds))
  const candidates=new Set(p.analysis.attentionIds)
  const matches=(f:Finding,t:string)=>t==='All'||(t==='Needs attention'?(attention(f)||candidates.has(f.id)||unresolved.has(f.id)):f.decision.status===t)
  const rows=p.findings.filter(f=>matches(f,filter)&&[f.number,f.title,names(f),...f.recommendationIds.map(k=>entries.get(k)!.displayText)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const selected=rows.find(f=>f.id===findingId)??rows[0]
  const allow=()=>!saving&&(!dirty||confirm('Discard unsaved decision changes?'))
  function go(key=''){
    if(!allow())return
    mark(false)
    navigate('/'+path+'/findings/'+key)
  }
  async function reload(key?:string){
    const data=await call<Project>(path)
    setProject(data);mark(false)
    if(key){search('');select('All');open(false);navigate('/'+path+'/findings/'+key)}
  }
  return <div className={css.workspace} data-detail={!!findingId&&!!selected}>
    <header><b><Brand/>ReviewLedger</b>
      <Link to="/projects" onClick={e=>{if(!allow())e.preventDefault()}}><Folder size={18}/><span>{p.name}</span><ChevronDown size={16}/></Link>
      <a download onClick={e=>{if(!confirm('Download a plain-text report with reviewer names, quotations and decision notes? Check it before sharing.'))e.preventDefault()}} href={'/api/v1/'+path+'/report'} title="Export saved Markdown"><Download size={17}/>Export</a><small>Guest</small>
    </header>
    <div className="body">
      <nav><Link to="/projects" aria-label="Projects" title="Projects" onClick={e=>{if(!allow())e.preventDefault()}}><Folder/></Link><button aria-label="Find a recommendation" title="Search findings (Ctrl K)" disabled={dirty||saving} onClick={()=>searchBox.current?.focus()}><List/></button>
        <button aria-label="Review differences" title="Compare reviews" disabled={dirty||saving||p.findings.length<2} onClick={()=>compare(true)}><GitCompare/></button>
        <button aria-label="Audit recommendations" title="Coverage and suggestions" disabled={dirty||saving} onClick={()=>analyze(true)}><ChartNoAxesColumn/></button></nav>
      <main>
        <div className="bar"><h1>Findings <small>{p.findings.length}</small></h1>
          {p.findings.length>1&&<button className="compare" disabled={dirty||saving} onClick={()=>compare(true)}>Compare{unresolved.size?' · Conflicts':''}</button>}
          <button className="primary" disabled={dirty||saving} onClick={()=>open(true)}><Plus size={17}/>Import review</button></div>
        {p.document&&<details><summary>Project document · {p.document.title} · v{p.document.version}</summary><pre>{p.document.content}</pre></details>}
        <div className="tabs">{['All',...statuses,'Needs attention'].map(t=><button key={t} disabled={dirty||saving} aria-pressed={filter===t} onClick={()=>select(t)}>{t} <small>{p.findings.filter(f=>matches(f,t)).length}</small></button>)}</div>
        <label className="search"><Search size={17}/><input ref={searchBox} aria-keyshortcuts="Control+k Meta+k" type="search" aria-label="Search findings" placeholder="Search findings or reviewers…" disabled={dirty||saving} value={query} onChange={e=>search(e.target.value)}/>{!query&&<kbd>Ctrl K</kbd>}</label>
        <div className="rows">
          {rows.map(f=>{
            const Icon=({Accepted:CheckCircle2,Deferred:Clock,Declined:MinusCircle} as Record<string,typeof Circle>)[f.decision.status]??Circle
            return <button key={f.id} className="row" aria-pressed={selected===f} onClick={()=>{if(f.id!==findingId)go(f.id)}}>
              {unresolved.has(f.id)?<Split color="#f4c174" size={17}/>:<Icon size={17}/>}<code>{f.number}</code>
              <span><strong>{f.title}</strong><small>{names(f)}{unresolved.has(f.id)&&<em> · Conflict</em>}{reconsider(f)&&' · New evidence'}</small></span>
              <span data-state={f.decision.status}>{f.decision.status}</span></button>
          })}
          {!rows.length&&<p>{p.findings.length?'No matches. Try another search or filter.':'Import a review to see recommendations and their sources.'}</p>}
        </div>
        <div className="audit">
          <small>{p.reviews.length} reviews · {p.recommendations.length} recommendations · Revision {p.revision}</small>
          <button disabled={dirty||saving} onClick={()=>analyze(true)}>Coverage · {p.coverage.status} / Suggestions {p.analysis.total}</button>
        </div>
      </main>
      {selected?<Inspector key={selected.id+':'+p.revision} {...{p,token,entries,reviews,mark,saving,setSaving,dirty}} f={selected} back={()=>go()} reload={()=>reload()}/>:<aside><Files/><p>Select a finding to inspect evidence.</p></aside>}
    </div>
    {analyzing&&<Analysis {...{p,token}} close={()=>analyze(false)} reload={()=>reload()} inspect={key=>{analyze(false);search('');select('All');go(key)}}/>}
    {comparing&&<Compare {...{p,token,selected}} close={()=>compare(false)} reload={()=>reload()} inspect={key=>{compare(false);search('');select('All');go(key)}}/>}
    {importing&&<Import p={p} token={token} close={()=>open(false)} done={reload}/>}
  </div>
}

function Evidence({entry,review,id}:{entry:Entry;review:Source;id:string}){
  const [raw,set]=useState('')
  const [error,fail]=useState('')
  useEffect(()=>{
    const c=new AbortController()
    call<{review:{originalText:string}}>('projects/'+id+'/reviews/'+review.id,'',undefined,'GET',c.signal)
      .then(r=>set(r.review.originalText)).catch(e=>{if(!c.signal.aborted)fail(message(e))})
    return ()=>c.abort()
  },[id,review.id])
  const {originalStart:a,originalEnd:b}=entry
  return <article><strong><i>{review.reviewerName.split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase()}</i>{review.reviewerName} <small>{review.reviewerType}</small></strong>
    <blockquote>{raw?raw.slice(a,b):error||'Loading original…'}</blockquote>
    {entry.wasEdited&&<p>Edited interpretation · {entry.displayText}</p>}
    {raw&&<details><summary>Original context</summary><pre>{raw.slice(0,a)}<mark>{raw.slice(a,b)}</mark>{raw.slice(b)}</pre></details>}
  </article>
}

type Props={p:Project;token:string;f:Finding;entries:Map<string,Entry>;reviews:Map<string,Source>;dirty:boolean;saving:boolean;mark:(b:boolean)=>void;setSaving:(b:boolean)=>void;back:()=>void;reload:()=>Promise<void>}
function Inspector({p,token,f,entries,reviews,dirty,saving,mark,setSaving,back,reload}:Props){
  const [history,show]=useState(false)
  const initial={decision:f.decision.status,rationale:f.decision.rationale,implementation:f.implementation?.status??'NotStarted',note:f.implementation?.note??''}
  const [draft,set]=useState(initial)
  const [error,fail]=useState('')
  const events=p.activity.filter(a=>a.entityId===f.id).reverse()
  function change(patch:Partial<typeof draft>){
    const next={...draft,...patch}
    set(next);mark(JSON.stringify(next)!==JSON.stringify(initial))
  }
  async function save(){
    if(sensitive(draft.rationale,draft.note)){fail(warning);return}
    const accepted=draft.decision==='Accepted'
    if(!accepted&&f.implementation&&!confirm('Remove active implementation tracking? History will be retained.'))return
    setSaving(true);fail('')
    try {
      await call('projects/'+p.id+'/findings/'+f.id,token,{...draft,expectedRevision:p.revision,
        implementation:accepted?draft.implementation:null,note:accepted?draft.note:'',confirmRemoval:!!f.implementation&&!accepted},'PATCH')
      await reload()
    }catch(e){fail(message(e))}finally{setSaving(false)}
  }
  return <aside>
    <button className="back" onClick={back}><ArrowLeft size={16}/>Findings</button>
    <div className={css.meta}><code>{f.number}</code>
      <span data-state={f.decision.status}>{f.decision.status}</span>
      {p.relationships.some(r=>r.resolutionStatus!=='Resolved'&&r.findingIds.includes(f.id))&&<em>Unresolved conflict</em>}
    </div><h2>{f.title}</h2>
    {reconsider(f)&&<p>New evidence · Review this decision again.</p>}
    <div className="tabs"><button aria-pressed={!history} onClick={()=>show(false)}>Evidence {f.recommendationIds.length}</button><button aria-pressed={history} onClick={()=>show(true)}><History size={15}/>History {events.length}</button></div>
    <div className="evidence">{history?events.length?events.map(a=><article key={a.id}><small>{new Date(a.createdAt).toLocaleString()}</small>
      <p>{a.nextValue.decision.status} · {a.nextValue.decision.rationale}</p>{a.nextValue.implementation&&<p>{a.nextValue.implementation.status} · {a.nextValue.implementation.note}</p>}</article>):<p>No decisions yet.</p>:
      f.recommendationIds.map(k=>{const entry=entries.get(k)!;return <Evidence key={k} entry={entry} review={reviews.get(entry.reviewId)!} id={p.id}/>})}</div>
    <fieldset disabled={saving}>
      <label>Decision<select autoComplete="off" value={draft.decision} onChange={e=>change({decision:e.target.value})}>{statuses.map(s=><option key={s}>{s}</option>)}</select></label>
      <label>Rationale<textarea autoComplete="off" rows={2} maxLength={2000} placeholder="Why this decision?" value={draft.rationale} onChange={e=>change({rationale:e.target.value})}/></label>
      {draft.decision==='Accepted'&&<>
        <label>Implementation<select autoComplete="off" value={draft.implementation} onChange={e=>change({implementation:e.target.value})}>{['NotStarted','InProgress','Implemented','Verified'].map((s,i)=><option key={s} value={s}>{['Not started','In progress','Implemented','Verified'][i]}</option>)}</select></label>
        <label>Verification notes<textarea autoComplete="off" rows={2} maxLength={2000} value={draft.note} onChange={e=>change({note:e.target.value})}/></label>
      </>}
      {error&&<p role="alert">{error}</p>}
      <footer>{dirty&&<small>Unsaved</small>}<button disabled={!dirty} onClick={()=>{set(initial);mark(false);fail('')}}>Cancel</button>
        <button className="primary" disabled={!dirty&&!reconsider(f)} onClick={save}>{saving?'Saving…':'Save decision'}</button></footer>
    </fieldset>
  </aside>
}

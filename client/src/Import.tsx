import { useRef,useEffect,useState } from 'react'
import { sensitive,warning } from './privacy.js'
import { call,message,type Project } from './ledger.js'
type Span={start:number;end:number;text:string;displayText:string}
export function Import({p,token,close,done}:{p:Project;token:string;close:()=>void;done:(id:string)=>Promise<void>}) {
  const ref=useRef<HTMLDialogElement>(null)
  const [importId]=useState(()=>crypto.randomUUID())
  const [name,setName]=useState('')
  const [type,setType]=useState('human')
  const [raw,setRaw]=useState('')
  const [rows,setRows]=useState<Span[]>([])
  const [error,fail]=useState('')
  const [busy,setBusy]=useState(false)
  useEffect(()=>{const d=ref.current!;d.showModal();return ()=>d.close()},[])
  async function submit(){
    const path='projects/'+p.id+'/reviews'
    const data={reviewerName:name,reviewerType:type,originalText:raw}
    if(sensitive(name,raw,...rows.map(r=>r.displayText))){fail(warning);return}
    setBusy(true);fail('')
    try {
      if(!rows.length){
        const {spans}=await call<{spans:Span[]}>(path+'/preview',token,data)
        if(!spans.length || spans.length>100) throw Error('Enter between 1 and 100 recommendations.')
        setRows(spans.map(s=>({...s,displayText:s.text})))
      } else {
        const result=await call<{recommendations:{findingId:string}[]}>(path,token,{...data,importId,expectedRevision:p.revision,
          recommendations:rows.map(({start,end,displayText})=>({start,end,displayText}))})
        await done(result.recommendations[0]!.findingId)
      }
    } catch(e){fail(message(e))} finally{setBusy(false)}
  }
  return <dialog ref={ref} aria-label="Import review" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <form onSubmit={e=>{e.preventDefault();void submit()}}>
      <h2>{rows.length?'Preview · '+rows.length+' recommendations':'Import review'}</h2>
      <fieldset disabled={busy}>
      {!rows.length ? <>
        <p>Original text is stored with the project. Remove secrets and personal data before preview.</p>
        <label>Reviewer name<input autoFocus required maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></label>
        <label>Reviewer type<select value={type} onChange={e=>setType(e.target.value)}><option value="human">Human</option><option value="ai">AI</option><option value="other">Other</option></select></label>
        <label>Original review<textarea required maxLength={25000} rows={9} placeholder="Paste bullets, numbered items or paragraphs" value={raw} onChange={e=>setRaw(e.target.value)}/></label>
      </> : <>
        <p>Editing a recommendation keeps the original quotation intact.</p>
        {rows.map((row,i)=><label key={row.start}>{i+1}. {row.text}<textarea required maxLength={25000} value={row.displayText}
          onChange={e=>setRows(rows.map((r,j)=>j===i?{...r,displayText:e.target.value}:r))}/></label>)}
      </>}
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" onClick={close}>Cancel</button>
        {!!rows.length && <button type="button" onClick={()=>setRows([])}>Back</button>}
        <button className="primary" disabled={!name.trim()||!raw.trim()||rows.some(r=>!r.displayText.trim())}>{busy?'Working…':rows.length?'Commit review':'Preview'}</button>
      </footer></fieldset>
    </form>
  </dialog>
}

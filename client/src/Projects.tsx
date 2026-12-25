import { useEffect, useState, useRef } from 'react'
import { Folder, Pencil, Plus, Trash2, X } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { sensitive,warning } from './privacy.js'
import { Brand } from './Brand.js'
import css from './Projects.module.css'

type Project = { id:string; name:string; description:string; revision:number;counts?:{reviews:number;findings:number} }
type Action = { kind:'create' } | { kind:'edit'|'delete'; project:Project }

async function api<T>(path:string, options:RequestInit):Promise<T> {
  const response = await fetch('/api/v1/' + path, { ...options, cache:'no-store' })
  if (response.status === 204) return undefined as T
  if (response.status === 429) throw Error('Usage limit reached. Please wait before trying again.')
  if (response.status === 422) throw Error('Guest workspaces allow up to ten projects.')
  if (response.status === 409) throw Error('This project changed. Copy your edits and refresh before trying again.')
  if (response.status === 401) throw Error('Session expired. Refresh to start a new workspace.')
  if (!response.ok) throw Error('Request failed (' + response.status + '). Check the workspace before retrying.')
  return (await response.json()).data
}

export function Projects() {
  const [projects, setProjects] = useState<Project[]>()
  const [error, setError] = useState('')
  const [reload, refresh] = useState(0)
  const [action, setAction] = useState<Action>()
  const navigate = useNavigate()
  const [opening,setOpening] = useState(false)
  async function clearWorkspace(){
    if(prompt('Delete every project and end this guest session? Downloaded reports will remain. Type DELETE to confirm.')!=='DELETE')return
    setOpening(true)
    try {
      await api('workspace/clear',{method:'DELETE',headers:{'Content-Type':'application/json','X-CSRF-Token':token.current},body:JSON.stringify({confirm:'DELETE'})})
      window.location.replace('/projects')
    }catch{setError('Could not confirm workspace deletion. Reload to check.');setOpening(false)}
  }
  async function demo(){
    setOpening(true)
    try {
      const result=await api<{id:string}>('workspace/demo',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':token.current},body:'{}'})
      navigate('/projects/'+result.id+'/findings')
    } catch(e) {setError(e instanceof Error ? e.message : 'Unable to open demo')}
    finally {setOpening(false)}
  }
  const token = useRef('')
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)])
    setError('')
    setProjects(undefined)
    async function load() {
      const workspace = await api<{csrfToken:string}>('workspace', {
        method:'POST', headers:{'Content-Type':'application/json','X-Requested-With':'ReviewLedger'}, body:'{}', signal
      })
      if (!workspace.csrfToken) throw Error()
      const rows = await api<Project[]>('projects', { signal })
      if (!Array.isArray(rows)) throw Error()
      if (!signal.aborted) {
        token.current = workspace.csrfToken
        setProjects(rows)
      }
    }
    load().catch(() => {
      if (!controller.signal.aborted) setError('Unable to open your guest workspace. Check the server and try again.')
    })
    return () => controller.abort()
  }, [reload])

  return <div className={css.page}>
    <header><Brand/>ReviewLedger <small>Guest workspace</small></header>
    <main>
      <div className={css.row}>
        <h1>Projects</h1>
        {projects && <button onClick={() => setAction({kind:'create'})}><Plus size={16}/>New project</button>}
      </div>
      <p className={css.intro}>Collect reviews, compare recommendations and record engineering decisions.</p>
      {projects && <section className={css.example}>
        <div><small>FICTIONAL EXAMPLE</small><h2>Payment Gateway Architecture</h2>
        <p>Trace 16 recommendations to 14 findings across four reviews. Compare the proposed 10 and 60 second timeouts.</p></div>
        <button className={css.demo} disabled={opening} onClick={demo}>{opening?'Opening…':'Explore Payment Gateway demo →'}</button></section>}
      {error ? <><p role="alert">{error}</p><button onClick={() => refresh(n => n+1)}>Retry</button></>
        : !projects ? <p role="status">Opening workspace…</p>
        : !projects.length ? <p>Create a project to collect reviews for a technical decision.</p>
        : projects.map(project => <article key={project.id}>
          <Folder aria-hidden color="#8caeff" size={20}/>
          <div><h2><Link to={'/projects/'+project.id+'/findings'}>{project.name}</Link></h2><p>{project.description}</p>{project.counts&&<small>{project.counts.reviews} reviews · {project.counts.findings} findings · Revision {project.revision}</small>}</div>
          <button aria-label={'Edit '+project.name} onClick={() => setAction({kind:'edit',project})}><Pencil size={16}/></button>
          <button aria-label={'Delete '+project.name} onClick={() => setAction({kind:'delete',project})}><Trash2 size={16}/></button>
        </article>)}
      <p className={css.notice}>Guest workspaces expire seven days after first use. Return in this browser and export your decisions before expiry.</p>
      {projects&&<button className={css.clear} disabled={opening} onClick={clearWorkspace}>Clear guest workspace</button>}
    </main>
    {action && <Editor action={action} token={token.current} close={saved => {
      setAction(undefined)
      if (saved) refresh(n => n+1)
    }}/>}
  </div>
}

function Editor({action,token,close}:{action:Action;token:string;close:(saved:boolean)=>void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const project = action.kind === 'create' ? undefined : action.project
  const deleting = action.kind === 'delete'
  const [name,setName] = useState(project?.name ?? '')
  const [content,setContent] = useState('')
  const [description,setDescription] = useState(project?.description ?? '')
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  async function save() {
    if(!deleting&&sensitive(name,description,content)){setError(warning);return}
    setBusy(true)
    setError('')
    try {
      await api(project ? 'projects/'+encodeURIComponent(project.id) : 'projects', {
        method:deleting ? 'DELETE' : project ? 'PATCH' : 'POST',
        headers:{'Content-Type':'application/json','X-CSRF-Token':token},
        body:JSON.stringify({expectedRevision:project?.revision,...(deleting ? {} : {name:name.trim(),description,document:!project&&content.trim()?{title:name.trim(),content}:undefined})}),
        signal:AbortSignal.timeout(12000)
      })
      close(true)
    } catch (reason) {
      setError(reason instanceof Error && reason.constructor === Error ? reason.message :
        'Save could not be confirmed. Check the project list before retrying.')
      setBusy(false)
    }
  }
  return <dialog ref={dialog} aria-labelledby="title" onCancel={event => {
    event.preventDefault()
    if (!busy) close(false)
  }}>
    <form onSubmit={event => { event.preventDefault(); if (!busy) void save() }}>
      <div className={css.row}><h2 id="title">{deleting ? 'Delete' : project ? 'Edit' : 'New'} project</h2>
        <button type="button" aria-label="Close" disabled={busy} onClick={() => close(false)}><X size={18}/></button>
      </div>
      {deleting ? <p>Delete “{project?.name}” and all its reviews? This cannot be undone.</p> : <>
        <p>Use fictional or redacted material. Avoid credentials and private data.</p>
        <label>Project name<input required maxLength={120} value={name} disabled={busy} onChange={e => setName(e.target.value)}/></label>
        <label>Description (optional)<textarea rows={4} maxLength={2000} value={description} disabled={busy} onChange={e => setDescription(e.target.value)}/></label>
        {!project&&<label>Project document (optional)<textarea rows={3} value={content} disabled={busy} maxLength={100000} onChange={e=>setContent(e.target.value)}/></label>}
      </>}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" disabled={busy} onClick={() => close(false)}>Cancel</button>
        <button type="submit" disabled={busy || (!deleting && !name.trim())}>{busy ? 'Saving…' : deleting ? 'Delete project' : 'Save project'}</button>
      </footer>
    </form>
  </dialog>
}

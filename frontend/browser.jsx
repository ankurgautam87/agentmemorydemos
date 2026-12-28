import React,{useState,useEffect,useRef} from 'react'
import {Icon,stores,storeName,storeIcon,isService,displayName,SkillText} from './shared'
import {evidenceText,Evidence} from './learning'

const time=value=>new Date(value).toLocaleString(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})
const detailNames={semantic:'Learned facts and preferences',session:'Unexpired Redis sessions',episodic:'Completed conversations across sessions',customers:'Registered demo accounts and delivery addresses',orders:'Current order records',skills:'Shared by every agent and customer'}
const empty={semantic:'No saved preferences or facts yet.',session:'No unexpired sessions. Send a message to create one.',episodic:'No saved conversations yet.',customers:'No registered customers.',orders:'No orders for this customer.',skills:'No skill files found.'}

function FullRecord({row}){
 return <details><summary><Icon name="chevron" size={14}/>Full record</summary>
   <pre>{JSON.stringify(row,null,2)}</pre></details>
}

function Record({store,row,active}){
 if(store==='skills')return <section className="recipe">
   <code>{row.file}</code><SkillText text={row.instructions}/>
 </section>
 if(store==='customers')return <section className="record account">
    <div className="record-meta">
      <span className="customer-tag">{row.customer_id}</span>
      {active&&<span>Current customer</span>}
    </div>
    <h3>{row.registered_name}</h3>
    <dl>
      <dt>Membership</dt><dd>{row.membership_tier}</dd>
      <dt>Account status</dt><dd>{row.account_status}</dd>
      <dt>Email</dt><dd>{row.email}</dd>
      <dt>Phone</dt><dd>{row.phone}</dd>
      <dt>Home address</dt><dd>{row.home_address}</dd>
      <dt>Work address</dt><dd>{row.work_address}</dd>
    </dl>
    <FullRecord row={row}/>
 </section>
 const name=displayName(row.customer)
 let title,meta,detail
 if(store==='semantic'){
    title=row.evidence?.kind?row.value:displayName(row.evidence?.base||row.field)+' → '+row.value
    meta=(row.evidence?'Inferred '+(row.evidence.kind||'preference')+' · Learner':'Explicitly stated')+' · '+time(row.changed)
    detail=row.evidence?evidenceText(row.evidence):'Source request · '+row.source
 }else if(store==='session'){
    title='Session '+row.session.slice(0,6)+(active?' · Current':'')
    const s=row.state
    meta=Math.floor(row.ttl_seconds/60)+'m '+row.ttl_seconds%60+'s remaining at refresh'
    detail=[s.active&&'Order #'+s.active,s.pending&&'Pending '+s.pending.kind,s.choose&&'Choosing an order',s.recent?.at(-1)?.user].filter(Boolean).join(' · ')
 }else if(store==='episodic'){
    title=row.question
    meta='Episode #'+row.seq+' · '+time(row.created)+' · Agent '+row.agent+' · Session '+row.session.slice(0,6)
    detail=row.answer
 }else{
    title='#'+row.number+' · '+row.item+' × '+row.quantity
    meta=row.status+(row.late_minutes?' · '+row.late_minutes+' min late':'')
    detail=['Delivery',row.delivery,row.ship_to].filter(Boolean).join(' · ')
 }
 return <section className="record">
    <div className="record-meta"><span className="customer-tag">{name}</span><span>{meta}</span></div>
    <h3>{title}</h3><p className={store==='semantic'?'source-ref':''}>{detail}</p>
    {row.vector_index&&<p className="source-ref">{row.vector_index.indexed?
      'Indexed locally · Potion Base 8M · sqlite-vec · '+row.vector_index.dimensions+' dimensions':'Awaiting vector indexing on the next message'}</p>}
    {row.evidence&&<Evidence item={row.evidence}/>}
    <FullRecord row={row}/>
 </section>
}

export function StoreBrowser({store,onClose,customer,session,refreshKey}){
 const modal=useRef()
 const [records,setRecords]=useState([])
 const [state,setState]=useState('loading')
 const [filter,setFilter]=useState('all')
 const [query,setQuery]=useState('')
 const [refresh,setRefresh]=useState(0)
 const [page,setPage]=useState(0)
 const container=useRef()
 useEffect(()=>{
    const dialog=modal.current
    dialog.showModal()
    return ()=>dialog.close()
 },[])
 useEffect(()=>{
    const abort=new AbortController()
    setState('loading')
    fetch('/api/stores/'+store,{signal:abort.signal,cache:'no-store'})
      .then(r=>{if(!r.ok)throw Error();return r.json()})
      .then(data=>{if(!abort.signal.aborted){setRecords(data.records);setState('ready');setPage(0)}})
      .catch(()=>{if(!abort.signal.aborted)setState('error')})
    return ()=>abort.abort()
 },[refresh,refreshKey,store])
 useEffect(()=>{container.current?.scrollTo(0,0)},[page,filter,query,refresh])
 const skills=store==='skills'
 const matches=records.filter(row=>(filter==='all'||row.customer===filter)&&
      (!query.trim()||JSON.stringify(row).toLowerCase().includes(query.trim().toLowerCase())))
 const size=20,pages=Math.ceil(matches.length/size)
 return <dialog ref={modal} className="explorer" aria-labelledby="store-title" onCancel={onClose}
    onClick={e=>{if(e.target===modal.current)onClose()}}>
   <div className="dialog-inner">
    <div className="dialog-head">
      <span className={'tile '+store}><Icon name={storeIcon(store)} size={21}/></span>
      <div><h2 id="store-title">{storeName(store)}{skills?' library':isService(store)?'':' memory'}</h2>
       <p>{detailNames[store]}</p></div>
      <button className="control" aria-label="Refresh records" title="Refresh records" onClick={()=>setRefresh(r=>r+1)}><Icon name="replay"/></button>
      <button className="control" aria-label="Close browser" onClick={onClose}><Icon name="close"/></button>
    </div>
    <div className="tools">
     <label><Icon name="search" size={17}/><input type="search" placeholder={skills?'Search all skills':'Search all fields'} aria-label="Search records" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
     {!skills&&<select value={filter} aria-label="Filter by customer" onChange={e=>{setFilter(e.target.value);setPage(0)}}>
      <option value="all">All customers</option>
      {['maya','arjun'].map(c=><option key={c} value={c}>{displayName(c)}{customer===c?' · current':''}</option>)}
     </select>}
    </div>
    <div className="records" ref={container}>
     {state==='loading'?<p className="no-results">Loading…</p>:state==='error'?<p role="alert">Could not load records. Refresh to retry.</p>:
      matches.length?<div className={skills?'recipes':store==='customers'?'accounts':''}>
       {matches.slice(page*size,(page+1)*size).map((row,i)=>
        <Record key={[store,row.customer,row.seq??row.session??row.field??row.number??row.file].join('-')}
           store={store} row={row} active={row.customer===customer&&(store==='customers'||row.session===session)}/>)}
      </div>:<p className="no-results">{query?'No matching records.':empty[store]}</p>}
    </div>
    <div className="dialog-foot">
     <span>{state==='ready'?matches.length+' of '+records.length+' '+(skills?'skills':'records'):'–'} · {skills?'Markdown':stores.find(s=>s[0]===store)[2].split(' ·')[0]}</span>
     {pages>1?<div className="step-controls"><button className="control" disabled={!page} aria-label="Previous page" onClick={()=>setPage(page-1)}><Icon name="prev"/></button>
       {page+1} / {pages}<button className="control" disabled={page===pages-1} aria-label="Next page" onClick={()=>setPage(page+1)}><Icon name="chevron"/></button></div>:
       <span>{skills?'Read only':'This browser only'}</span>}
    </div>
   </div>
 </dialog>
}

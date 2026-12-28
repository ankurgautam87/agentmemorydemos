import React,{useEffect,useRef,useState} from 'react'
import {Icon,displayName} from './shared'

const time=value=>new Date(value).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit',second:'2-digit'})
const verdict={
  insufficient:'No pairing reached the evidence threshold.',
  accepted:'The agent accepted a recurring pairing.',
  declined:'The agent reviewed the evidence and declined to save a preference.',
  error:'Model review failed. Check API access. The next order change triggers a new review.'
}
export function evidenceText(c){
 return c.orders.length+' of '+c.total+' '+c.base+' orders · '+c.orders.map(n=>'#'+n).join(', ')
}
function Review({row}){
 const r=row.report
 return <section className="record">
   <div className="record-meta"><span className="customer-tag">{time(row.reviewed_at)}</span>
    <span>{r.count} eligible order{r.count===1?'':'s'}</span><span>{r.model||'No model call needed'}</span>
   </div>
   <h3>{verdict[r.status]}</h3>
   {r.saved.map(c=><p key={c.base}><b>Saved · {c.base} → {c.extra}</b><br/>{evidenceText(c)}</p>)}
   {r.removed.map(c=><p key={c.base}>Removed · {c.base} → {c.extra}</p>)}
   {!r.saved.length&&!r.removed.length&&<p>Semantic memory unchanged.</p>}
   {!!r.candidates.length&&<details><summary><Icon name="chevron" size={14}/>Evidence reviewed</summary>
     {r.candidates.map(c=><p key={c.base+'-'+c.extra}>{c.base} → {c.extra} · {evidenceText(c)}</p>)}
   </details>}
 </section>
}

export function Learning({customer,onClose,openStore}){
 const modal=useRef()
 const [state,setState]=useState(null)
 const [failed,setFailed]=useState(false)
 useEffect(()=>{
   const dialog=modal.current,abort=new AbortController()
   dialog.showModal()
   let timer
   async function refresh(){
     try{
       const response=await fetch('/api/learning?customer='+customer,{cache:'no-store',signal:abort.signal})
       if(!response.ok)throw Error()
       const result=await response.json()
       setState(result);setFailed(false)
     }catch{if(!abort.signal.aborted)setFailed(true)}
     if(!abort.signal.aborted)timer=setTimeout(refresh,3000)
   }
   refresh()
   return ()=>{abort.abort();clearTimeout(timer);dialog.close()}
 },[customer])
 const clock=state?.clock
 const stale=clock&&Date.now()-Date.parse(clock.last_scan)>(clock.seconds*2+45)*1000
 const label=!clock?'Starting…':!clock.seconds?'Disabled':stale?'Scan overdue':
   'Every '+clock.seconds+'s · Last scan '+time(clock.last_scan)
 return <dialog ref={modal} className="explorer learner" aria-labelledby="learner-title"
    onCancel={onClose} onClick={e=>{if(e.target===modal.current)onClose()}}>
   <div className="dialog-inner">
    <div className="dialog-head">
     <span className="tile semantic"><Icon name="agent" size={20}/></span>
     <div><h2 id="learner-title">Learning agent · {displayName(customer)}</h2><p>{label}</p></div>
     <button className="control" aria-label="Close learner" onClick={onClose}><Icon name="close"/></button>
    </div>
    <div className="learning-route">
      <button onClick={()=>openStore('episodic')}>Episodic memory</button><Icon name="arrow"/>
      <strong>Learning agent</strong><Icon name="arrow"/>
      <button onClick={()=>openStore('semantic')}>Semantic memory</button>
    </div>
    {failed?<p role="alert">Could not refresh the learning status.</p>:state&&<>
     <p className="learn-rule">The agent reviews up to {state.window} recent confirmed orders. A pairing needs at least {state.minimum} occurrences and a {state.rate*100}% pairing rate before OpenAI evaluates it. Cancelled orders and drafts are excluded.</p>
     <div className="records">
      {state.pending&&<div className="pending-review">Order changes are waiting for review.</div>}
      {state.reviews.map(row=><Review key={row.through_seq} row={row}/>)}
      {!state.reviews.length&&<p className="no-results">No reviews yet. Try ordering coffee and a cookie together on three occasions.</p>}
     </div>
    </>}
    <div className="dialog-foot"><span>Latest five reviews</span><span>Suggestions only · Never auto-added</span></div>
   </div>
 </dialog>
}

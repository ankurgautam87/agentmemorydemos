import React,{useState,useEffect} from 'react'

const time=value=>new Date(value).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit',second:'2-digit'})
const percent=n=>Math.round(n*100)+'%'
export function useLearning(customer,ready,refresh){
 const [result,setResult]=useState(null)
 useEffect(()=>{
   if(!ready)return
   const abort=new AbortController()
   let timer
   async function poll(){
     try{
       const r=await fetch('/api/learning?customer='+customer,{cache:'no-store',signal:abort.signal})
       if(!r.ok)throw Error()
       const data=await r.json()
       if(!abort.signal.aborted)setResult({...data,customer})
     }catch{if(!abort.signal.aborted)setResult({failed:true,customer})}
     if(!abort.signal.aborted)timer=setTimeout(poll,4000)
   }
   poll()
   return ()=>{abort.abort();clearTimeout(timer)}
 },[customer,ready,refresh])
 return result?.customer===customer?result:null
}

export function scanLabel(state){
 const clock=state?.clock
 if(state?.failed)return 'Unavailable'
 if(!clock)return 'Starting…'
 if(!clock.seconds)return 'Disabled'
 if(Date.now()-Date.parse(clock.last_scan)>(clock.seconds*2+90)*1000)return 'Scan overdue'
 if(state.active)return 'Reviewing…'
 if(state.pending)return 'Queued'
 return 'Every '+clock.seconds+'s'
}

export function reviewTrace(row){
 const r=row?.report
 if(!r||r.version!==2)return []
 const trace=[
  {store:'episodic',op:'read',label:r.count+' conversation turns'},
  {store:'semantic',op:'read',label:r.semantic_count+' existing memories'}
 ]
 for(const item of [...r.saved,...r.removed]){
    const action=item.operation==='retire'?'Retired':item.updated?'Updated':'Saved'
    trace.push({store:'semantic',op:'write',label:action+' '+item.kind+' · '+item.value})
 }
 return trace
}

export function evidenceText(c){
 if(c.orders)return c.orders.length+' of '+c.total+' '+c.base+' orders · '+c.orders.map(n=>'#'+n).join(', ')
 return percent(c.confidence)+' confidence · '+c.support.length+' observations'+
    (c.contradictions.length?' · '+c.contradictions.length+' counterexamples':'')
}

export function Evidence({item}){
 if(!item.support)return null
 return <details className="citations"><summary>Source turns</summary>
  {[...item.support,...item.contradictions].map(ref=><p key={ref.episode}>
     <b>{item.contradictions.includes(ref)?'Contradiction · ':''}Episode #{ref.episode}</b> · {ref.timestamp}<br/>“{ref.quote}”
  </p>)}
 </details>
}

function Review({row}){
 const r=row.report
 if(r.version!==2)return <section className="record"><p>Earlier review · {time(row.reviewed_at)}</p></section>
 return <section className="record">
   <div className="record-meta"><span className="customer-tag">{time(row.reviewed_at)}</span>
    <span>{r.count} turns read</span><span>{r.model||'No model call'}</span>
   </div>
   <h3>{r.status==='error'?'Model review failed. A new turn triggers another review.':
     r.status==='insufficient'?'Waiting for more observations.':
     r.saved.length+r.removed.length?'Semantic memory updated':'No new durable pattern found.'}</h3>
   {[...r.saved,...r.removed].map(c=><div className="inference" key={c.key}>
    <small>{c.operation==='retire'?'Retired':c.updated?'Updated':'Saved'} · {c.kind}</small>
    <p>{c.value}</p><span>{evidenceText(c)}</span>
    <Evidence item={c}/>
   </div>)}
   {r.skipped.length>0&&<p>{r.skipped.length} skipped · {[...new Set(r.skipped)].join(', ')}</p>}
 </section>
}

export function Learning({state,name,openStore,close,tech}){
 const clock=state?.clock
 return <aside className="panel inspector" id="inspector">
    <div className="panel-header"><h2>Learner · {name}</h2>
      <button className="control" onClick={close}>Back to chat</button>
    </div>
    <div className="activity-list review-list">
     <div className="learn-info">
      <strong>{scanLabel(state)}</strong>{clock&&<span> · Last scan {time(clock.last_scan)}</span>}
      {state?.minimum&&<p>Up to {state.window} recent turns across sessions. Saving requires {state.minimum} supporting observations and {percent(state.confidence)} model confidence.</p>}
      {tech&&<p>Python scheduler · OpenAI Agents SDK · PostgreSQL</p>}
     </div>
     {state?.reviews?.map(row=><Review key={row.through_seq} row={row}/>)}
     {!state?.reviews?.length&&<p className="learn-info">New conversations will appear after the next review.</p>}
    </div>
    <div className="foot learning-links">
      <button onClick={()=>openStore('episodic')}>Browse episodes</button>
      <button onClick={()=>openStore('semantic')}>Browse semantic memory</button>
    </div>
 </aside>
}

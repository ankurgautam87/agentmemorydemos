import React,{useState,useEffect,useRef} from 'react'
import {Icon} from './shared'

const time=value=>new Date(value).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit',second:'2-digit'})
const percent=n=>Math.round(n*100)+'%'
export function useLearning(customer,ready,refresh){
 const [result,setResult]=useState(null)
 const [revision,refreshNow]=useState(0)
 const generation=useRef(0)
 const receive=data=>setResult(previous=>({...data,customer,
   freshReview:previous?.customer===customer&&!previous.failed&&
       previous.reviews?.[0]?.review_id!==data.reviews?.[0]?.review_id}))
 useEffect(()=>{
   if(!ready)return
   const abort=new AbortController()
   const current=++generation.current
   let timer
   async function poll(){
     let delay=4000
     try{
       const r=await fetch('/api/learning?customer='+customer,{cache:'no-store',signal:abort.signal})
       if(!r.ok)throw Error()
       const data=await r.json()
       if(!abort.signal.aborted&&current===generation.current)receive(data)
       if(data.active)delay=700
     }catch{if(!abort.signal.aborted&&current===generation.current)setResult({failed:true,customer})}
     if(!abort.signal.aborted&&current===generation.current)timer=setTimeout(poll,delay)
   }
   poll()
   return ()=>{abort.abort();clearTimeout(timer)}
 },[customer,ready,refresh,revision])
 async function update(action,values={}){
   const current=generation.current
   const r=await fetch('/api/learning/'+action+'?customer='+customer,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(values)})
   if(!r.ok)throw Error(r.status===409?'A review is already running.':
      r.status===422?'Check the settings and try again.':'Could not reach the learner. Please retry.')
   const data=await r.json()
   if(current===generation.current){
     generation.current++
     receive(data)
     refreshNow(n=>n+1)
   }
 }
 return [result?.customer===customer?result:null,update]
}

export function scanLabel(state){
 const clock=state?.clock
 if(state?.failed)return 'Unavailable'
 if(!clock)return 'Starting…'
 if(state.queued)return 'Queued'
 if(state.active)return 'Reviewing…'
 if(!clock.seconds)return 'Manual only'
 if(clock.next_scan&&Date.now()-Date.parse(clock.next_scan)>90000)return 'Scan overdue'
 if(state.pending)return 'Pending'
 return 'Every '+clock.seconds+'s'
}

export function reviewTrace(row){
 const r=row?.report
 if(!r||r.version!==2)return []
 const trace=[
  {store:'episodic',op:'read',label:r.count+' conversation '+(r.count===1?'turn':'turns')},
  {store:'semantic',op:'read',label:r.semantic_count+' existing '+(r.semantic_count===1?'memory':'memories')}
 ]
 for(const item of [...r.saved,...r.removed]){
    const action=item.operation==='retire'?'Retired':item.updated?'Updated':'Saved'
    trace.push({store:'semantic',op:'write',label:action+' '+item.kind+' · '+item.value})
 }
 return [...trace,...(r.vectors||[])]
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

function Review({row,showReview}){
 const r=row.report
 if(r.version!==2)return <section className="record"><p>Earlier review · {time(row.reviewed_at)}</p></section>
 return <section className="record">
   <div className="record-meta"><span className="customer-tag">{r.trigger==='manual'?'Manual · ':''}{time(row.reviewed_at)}</span>
    <span>{r.count} turns read</span><button className="review-summary" onClick={()=>showReview(row)}>Summary</button>
   </div>
   <h3>{r.status==='error'?'Review failed. Use Run now to retry.':
     r.status==='stale'?'New activity arrived. Run again for the latest history.':
     r.status==='insufficient'?'Waiting for more observations.':
     r.saved.length+r.removed.length?'Semantic memory updated':'No new durable pattern found.'}</h3>
   <div className="review-rules">{r.model||'No model call'}{r.settings&&' · Minimum '+r.settings.minimum+' · Confidence '+percent(r.settings.confidence)}</div>
   {[...r.saved,...r.removed].map(c=><div className="inference" key={c.key}>
    <small>{c.operation==='retire'?'Retired':c.updated?'Updated':'Saved'} · {c.kind}</small>
    <p>{c.value}</p><span>{evidenceText(c)}</span>
    <Evidence item={c}/>
   </div>)}
   {r.skipped.length>0&&<p>{r.skipped.length} skipped · {[...new Set(r.skipped)].join(', ')}</p>}
   {r.vectors?.map((e,i)=><p key={i}>{e.label}</p>)}
 </section>
}

function Controls({state,update}){
 const [draft,setDraft]=useState(null)
 const [busy,setBusy]=useState('')
 const [notice,setNotice]=useState('')
 const [error,setError]=useState('')
 const saved={seconds:String(state.clock.seconds),minimum:String(state.minimum),confidence:String(Math.round(state.confidence*100))}
 const values=draft??saved
 const dirty=Object.keys(saved).some(k=>saved[k]!==values[k])
 const fields=[
   ['seconds','Interval','seconds','s',0,86400],
   ['minimum','Min. observations','observations','',1,state.window],
   ['confidence','Confidence','percent','%',0,100]
 ]
 const edit=(field,value)=>{
    setDraft({...values,[field]:value})
    setNotice('');setError('')
 }
 async function submit(action){
   if(busy)return
   setBusy(action);setError('');setNotice('')
   try{
      if(action==='settings'){
        await update(action,{seconds:Number(values.seconds),minimum:Number(values.minimum),
                             confidence:Number(values.confidence)/100})
        setDraft(null);setNotice('Settings saved for both customers.')
      }else{
        await update(action)
      }
   }catch(e){setError(e.message||'Please retry.')}
   finally{setBusy('')}
 }
 return <form className="learn-controls" onSubmit={e=>{e.preventDefault();submit('settings')}}>
   <div className="learn-fields">
    {fields.map(([field,label,unit,suffix,min,max])=><label key={field}>
      <span>{label}</span>
      <span className="learn-input"><input type="number" min={min} max={max} step="1" required
         aria-label={field==='minimum'?'Minimum observations':label+' ('+unit+')'} disabled={!!busy}
         value={values[field]} onChange={e=>edit(field,e.target.value)}/>{suffix}</span>
    </label>)}
   </div>
   <div className="learn-actions">
    <button className="control" type="submit" disabled={!!busy||!dirty}>{busy==='settings'?'Saving…':'Save settings'}</button>
    <button className="control run-now" type="button" disabled={!!busy||state.active||dirty}
       title="Review this customer's recent turns now. May use OpenAI credits." onClick={()=>submit('run')}>
       <Icon name="play" size={14}/>{state.active||busy==='run'?'Running…':'Run now'}
    </button>
   </div>
   <div role="status" className={'learn-hint'+(error?' is-error':'')}>
     {error||(dirty?'Save changes before running. Use 0s for manual only.':state.active?'Reviewing this customer’s recent turns…':
        notice||'Both customers · Set 0s for manual only.')}
   </div>
 </form>
}

export function Learning({state,name,openStore,close,tech,update,showReview}){
 const clock=state?.clock
 return <aside className="panel inspector" id="inspector">
    <div className="panel-header"><h2>Learner · {name}</h2>
      <button className="control" onClick={close}>Back to chat</button>
    </div>
    {clock&&<Controls state={state} update={update}/>}
    <div className="activity-list review-list" key={state?.reviews?.[0]?.review_id}>
     <div className="learn-info">
      <strong>{scanLabel(state)}</strong>{clock?.seconds>0&&clock.next_scan&&<span> · Next scan {time(clock.next_scan)}</span>}
      {state?.failed&&<p>Could not load settings. Retrying…</p>}
     </div>
     {state?.reviews?.map(row=><Review key={row.review_id} row={row} showReview={showReview}/>)}
     {!state?.reviews?.length&&<p className="learn-info">Choose Run now to review the latest conversation.</p>}
     {tech&&<p className="learn-info">Python scheduler · OpenAI Agents SDK · PostgreSQL</p>}
    </div>
    <div className="foot learning-links">
      <button onClick={()=>openStore('episodic')}>Browse episodes</button>
      <button onClick={()=>openStore('semantic')}>Browse semantic memory</button>
    </div>
 </aside>
}

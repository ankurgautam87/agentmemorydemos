import React,{useEffect} from 'react'
import {Icon,storeName,describe} from './shared'
import {reviewTrace} from './learning'

const count=(n,word)=>n+' '+word+(n===1?'':'s')
const join=parts=>parts.filter(Boolean).join(' · ')

function sessionDetail(data){
 const draft=data?.pending
 return join([
   data?.recent?.length&&count(data.recent.length,'recent turn'),
   data?.active&&'Active order #'+data.active,
   data?.choose&&'Awaiting order selection',
   draft&&(draft.kind==='cancel'?'Cancellation draft #'+draft.number:'Draft for '+draft.quantity+' × '+draft.item),
   draft?.offer&&'Optional '+draft.offer
 ])
}

// Summarize recorded results only. A tool invocation by itself doesn't prove a write.
function detail(e){
 const {store,op,label,data:d}=e
 if(op==='error'||d===undefined)return label
 if(d?.vector){
   if(d.matches)return d.matches.length?'RAG · '+d.matches.map(hit=>
      (hit.episode?'#'+hit.episode:hit.field)+' ('+hit.distance.toFixed(2)+')').join(', '):'RAG · No indexed records'
   return label+(d.indexed?.length?' · '+d.indexed.slice(0,4).join(', ')+(d.indexed.length>4?'…':''):'')
 }
 if(store==='session')return join([sessionDetail(d)||label,op==='write'&&'30 min'])
 if(store==='customers'&&d)return join([d.customer_id,d.registered_name,d.membership_tier,d.account_status])
 if(store==='orders'){
   if(Array.isArray(d))return d.length?'Choices '+d.map(o=>'#'+o.number).join(', '):'No available orders'
   if(!d)return label+' · No match'
   return join(['#'+d.number,d.quantity+' × '+d.item,d.status,d.late_minutes&&d.late_minutes+' min late'])
 }
 if(store==='episodic'){
   if(op==='write')return 'Message, reply, agent and action history'
   if(Array.isArray(d))return label+' · '+count(d.length,'result')
   if(d?.recent)return join([label,sessionDetail(d)])
 }
 if(store==='semantic'&&op==='write')return label.replace(/^Saved /,'')+' · '+(d.before?d.before+' → ':'')+d.after
 return describe(e)
}

function chatActions(trace){
 const actions=new Set()
 for(const {store,op,label,data} of trace){
   if(data?.vector){
     if(op==='read')actions.add('Searched both memory stores by meaning')
     continue
   }
   if(store==='customers')actions.add('Looked up the customer account')
   if(store==='orders'&&op==='read')actions.add(Array.isArray(data)?'Looked up available orders':label)
   if(store==='orders'&&op==='write')actions.add(label)
   if(store==='semantic'&&op==='write')actions.add(label)
   if(store==='episodic'&&op==='read'&&Array.isArray(data))actions.add('Searched conversation history')
   if(store==='episodic'&&op==='write'){
     for(const a of data.actions||[]){
       if(a.kind==='added_extra')actions.add('Added '+a.offer+' to the draft')
       if(a.kind==='skipped_extra')actions.add('Skipped '+a.offer+' and kept the original draft')
       if(a.kind==='discarded_draft')actions.add('Discarded the draft')
     }
   }
   if(store==='session'&&op==='write'){
     if(data.choose)actions.add('Asked which order to use')
     if(data.pending?.offer)actions.add('Offered '+data.pending.offer+' separately')
     else if(data.pending)actions.add(data.pending.kind==='cancel'?'Requested cancellation confirmation':'Requested order confirmation')
   }
 }
 return actions.size?[...actions]:['Replied using the available context']
}

function learnerActions(r){
 if(r.status==='insufficient')return ['Too few turns for a review'+(r.settings?' · Minimum '+r.settings.minimum:'')+'. No model call.']
 if(r.status==='stale')return ['Discarded the review because newer messages arrived.']
 if(r.status==='error')return ['Review failed. Use Run now to retry.']
 const actions=['Checked recurring facts and preferences']
 if(r.skipped?.length)actions.push('Skipped '+count(r.skipped.length,'proposal')+' · '+[...new Set(r.skipped)].join(', '))
 if(!r.saved.length&&!r.removed.length)actions.push('No changes to semantic memory')
 return actions
}

function Operations({trace,op,title}){
 const events=trace.filter(e=>e.op===op)
 if(!events.length)return null
 return <section>
   <h3>{title} <span className={'badge '+op}>{events.length}</span></h3>
   <dl>{events.map((e,i)=><div key={i}><dt>{storeName(e.store)}</dt><dd>{detail(e)}</dd></div>)}</dl>
 </section>
}

export function RunSummary({run,close}){
 const {turn,review,name,index}=run
 const trace=turn?turn.trace:reviewTrace(review)
 const actions=turn?chatActions(trace):learnerActions(review.report)
 const who=turn?'Agent '+turn.agent+' · Turn '+(index+1):'Learner · '+(review.report.trigger==='manual'?'Manual':'Scheduled')
 useEffect(()=>{
   function escape(e){if(e.key==='Escape'&&!document.querySelector('dialog[open]'))close()}
   window.addEventListener('keydown',escape)
   return ()=>window.removeEventListener('keydown',escape)
 },[close])
 return <aside className="run-summary" role="dialog" aria-label="Run summary">
   <div className="summary-header">
     <div><h2>Run summary</h2><p>{who} · {name}</p></div>
     <button type="button" className="control" aria-label="Close summary" onClick={close}><Icon name="close" size={17}/></button>
   </div>
   <div className="summary-body" tabIndex={0}>
     <section><h3>Actions</h3><ul>{actions.map((a,i)=><li key={i}>{a}</li>)}</ul></section>
     <Operations trace={trace} op="read" title="Read from"/>
     {trace.some(e=>e.data?.matches?.length>0)&&<p className="audit-note">Local Potion Base 8M · Manhattan distance. Lower is closer.</p>}
     {!!review?.report.episode_ids?.length&&<details className="review-source"><summary>Source records</summary>
       <p>Episodes {review.report.episode_ids.map(id=>'#'+id).join(', ')}</p>
       {!!review.report.fields?.length&&<p>Semantic fields · {review.report.fields.join(', ')}</p>}
     </details>}
     <Operations trace={trace} op="write" title="Saved to"/>
     <Operations trace={trace} op="error" title="Failed operations"/>
     {review&&<p className="audit-note">Review logged in PostgreSQL · learning_reviews</p>}
   </div>
 </aside>
}

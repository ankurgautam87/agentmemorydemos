import React, {useState,useEffect,useRef} from 'react'
import {createRoot} from 'react-dom/client'

import {Icon,displayName} from './shared'
import {Flow, Inspector} from './flow'
import {StoreBrowser} from './browser'
import {Learning,useLearning,reviewTrace} from './learning'
import {RunSummary} from './summary'

function getSession(customer,reset=false){
 const key='memory-demo-'+customer
 const id=(!reset&&localStorage.getItem(key))||crypto.randomUUID()
 localStorage.setItem(key,id)
 return id
}
function RichText({text}){
 return text.split(/(\*\*[^*]+\*\*)/g).map((s,i)=>s.startsWith('**')?<strong key={i}>{s.slice(2,-2)}</strong>:s)
}
const questions={status:'What is the current status of order',delay:'Check the delay for order',cancel:'Please cancel order'}
const prompts={status:'Which order would you like me to track?',delay:'Which order should I check for a delay?',cancel:'Which order would you like to cancel?'}
function OrderChoices({choice,send,blocked}){
 return <div className="order-list choices">{choice.options.map(o=>
   <button key={o.number} className="order" disabled={blocked} onClick={()=>send(questions[choice.intent]+' #'+o.number+'?')}>
    <Icon name="orders"/><span>#{o.number} · {o.item} × {o.quantity}</span><span>{o.status}</span><Icon name="chevron" size={15}/>
   </button>)}</div>
}
function orderChoice(turn,orders){
 if(!turn || turn.pending || turn.error)return
 const state=turn.trace.find(e=>e.store==='session'&&e.op==='write')?.data
 if(state?.choose)return state.choose
 // Older unanswered turns have no order lookup. Offer a continuation without editing their audit trail.
 if(orders.length&&!state?.pending&&!turn.trace.some(e=>e.store==='orders')){
    const skill=turn.trace.find(e=>e.store==='skills'&&['check_status.md','check_delay.md','cancel_order.md'].includes(e.label))
    if(skill)return {intent:{'check_status.md':'status','check_delay.md':'delay','cancel_order.md':'cancel'}[skill.label],options:orders,legacy:true}
 }
}
// An older version sometimes dropped a draft after a declined extra. Allow a fresh
// request from that same session. Never treat a previous confirmation as approval.
function retryDraft(turns){
 const last=turns.at(-1)
 if(!last||last.pending||last.error||!/^confirm[.!]?$/i.test(last.question)
   ||last.trace.some(e=>e.store==='orders'&&e.op==='write'))return
 const prior=turns.at(-2)
 const offered=prior?.trace.find(e=>e.store==='session'&&e.op==='read')?.data?.pending
 if(offered?.offer&&!prior.trace.some(e=>e.store==='orders'&&e.op==='write')&&
    !prior.trace.find(e=>e.store==='session'&&e.op==='write')?.data?.pending){
   return 'Please draft only '+offered.quantity+' × '+offered.item+' for '+offered.delivery+' delivery. No extras.'
 }
}
function App(){
 const [tech,setTech]=useState(()=>localStorage.getItem('demo-tech')==='on')
 const toggleTech=()=>{
   localStorage.setItem('demo-tech',tech?'off':'on')
   setTech(!tech)
 }
 const [customer,setCustomer]=useState(()=>localStorage.getItem('demo-customer')==='arjun'?'arjun':'maya')
 const [store,setStore]=useState(null)
 const [learning,setLearning]=useState(false)
 const [summary,setSummary]=useState(null)
 function toggleLearning(){setSummary(null);setLearning(!learning)}
 function openStore(id){setSummary(null);setStore(id)}
 const name=displayName(customer)
 const [session,setSession]=useState(()=>getSession(customer))
 const [turns,setTurns]=useState([]),[index,setIndex]=useState(-1)
 const [orders,setOrders]=useState([]),[model,setModel]=useState('')
 const [draft,setDraft]=useState(''), [busy,setBusy]=useState(false)
 const [loading,setLoading]=useState(true), [warning,setWarning]=useState('')
 const box=useRef(),input=useRef(),sending=useRef(false)
 const current=turns[index], last=turns.at(-1)
 const [learner,updateLearner]=useLearning(customer,!loading,last?.request+(last?.pending?'busy':''))
 const review=learner?.reviews?.[0]
 useEffect(()=>{
   if(learner?.freshReview&&review?.report.version===2){
     // An automatic review must never replace the chat result the user is reading.
     setSummary(previous=>learning||review.report.trigger==='manual'||(!previous&&!busy)?{name,review}:previous)
   }
 },[customer,review?.review_id])
 const flowTurn=learning?{agent:'learner',trace:reviewTrace(review)}:current
 const blocked=busy||loading
 const url='/api/history?customer='+customer+'&session='+session
 async function load(){
   const r=await fetch(url)
   if(!r.ok) throw Error('Could not load this session.')
   return r.json()
 }
 useEffect(()=>{
   let ignore=false
   setLoading(true);setWarning('');setDraft('');setTurns([]);setIndex(-1);setOrders([]);setSummary(null)
   load().then(d=>{
     if(ignore)return
     setModel(d.model);setTurns(d.turns);setIndex(d.turns.length-1);setOrders(d.orders)
   }).catch(()=>{if(!ignore)setWarning('Unable to reach the demo. Refresh to reconnect.')})
     .finally(()=>{if(!ignore)setLoading(false)})
   return ()=>{ignore=true}
 },[session,customer])
 useEffect(()=>{if(box.current)box.current.scrollTop=box.current.scrollHeight},[turns.length,last?.answer,last?.error,orders.length,busy])
 async function send(message,retry){
   if(sending.current||blocked||!message.trim())return
   sending.current=true;setBusy(true);setDraft('');setLearning(false);setSummary(null)
   let turn={question:message.trim(),pending:true,request:retry||crypto.randomUUID(),trace:[],tools:[]}
   const before=retry?turns.slice(0,-1):turns
   const refresh=()=>setTurns([...before,turn])
   refresh();setIndex(before.length);window.scrollTo(0,0)
   try{
     const r=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({customer,session,request:turn.request,message:turn.question})})
     if(!r.ok)throw Error(r.status===401?'Refresh to start a new session.':'Request failed. Please try again.')
     const reader=r.body.pipeThrough(new TextDecoderStream()).getReader()
     let buffer=''
     while(true){
       const {value,done}=await reader.read()
       if(done)break
       buffer+=value
       const parts=buffer.split('\n');buffer=parts.pop()
       for(const row of parts.filter(Boolean)){
         const e=JSON.parse(row)
         if(e.type==='error')throw Error(e.message)
         if(e.type==='start')turn={...turn,agent:e.agent,model:e.model}
         if(e.type==='tool')turn={...turn,tools:[...turn.tools,e.name]}
         if(e.type==='event')turn={...turn,trace:[...turn.trace,e.event]}
         if(e.type==='done'||e.type==='replay')turn={...turn,...e,pending:false,replay:e.type==='replay'}
         refresh()
       }
     }
     if(turn.pending)throw Error('Connection interrupted. Retry to recover this request.')
     if(!turn.replay)setSummary({name,turn,index:before.length})
     if(!turn.blocked){
       try{setOrders((await load()).orders)}catch{setWarning('Refresh to update the order list.')}
     }
   }catch(err){turn={...turn,error:err.message,pending:false};refresh()}
   finally{setBusy(false);sending.current=false;if(!document.querySelector('dialog[open]'))input.current?.focus({preventScroll:true})}
 }
 // A refused message leaves the last accepted draft or order selection intact.
 const accepted=turns.findLast(t=>!t.blocked&&!t.pending&&!t.error)
 const state=accepted?.trace.find(e=>e.store==='session'&&e.op==='write')?.data
 const active=orders.find(o=>o.number===state?.active)
 const choice=busy?null:orderChoice(accepted,orders)
 const retryMessage=retryDraft(turns)
 const suggestions=state?.pending?.offer?['Add '+state.pending.offer,'Skip add-on','Cancel draft']:
   state?.pending?['Confirm','Cancel draft']:choice?[]:retryMessage?['Rebuild draft without add-on']:active?.status==='Preparing'?['Cancel it.','Is it delayed?']:
   orders.some(o=>o.status==='Cancelled')?['Reorder what I cancelled for my usual delivery time.','What did I cancel?']:
   ['I prefer evening delivery. Is #501 late?','What is my membership tier?']
 return <>
  <header><div className="bar"><img src="/mark.svg" width="34" height="34" alt=""/><h1>Agentic Memory</h1>
    <span className="model">{model&&'OpenAI · '+model}</span>
    <div className="actions"><label><span>Customer</span><select aria-label="Customer" value={customer} disabled={blocked} onChange={e=>{
     const c=e.target.value;localStorage.setItem('demo-customer',c);setCustomer(c);setSession(getSession(c))
    }}><option value="maya">Maya</option><option value="arjun">Arjun</option></select></label>
    <button className="new" disabled={blocked} onClick={()=>setSession(getSession(customer,true))}><Icon name="add" size={17}/>New session</button></div>
  </div></header>
  <main>
   <Flow key={learning?'learner-'+customer+'-'+review?.review_id:current?.request||session}
      turn={flowTurn} index={index} name={name} session={session} openStore={openStore}
      tech={tech} toggleTech={toggleTech} learner={learner} toggleLearning={toggleLearning}
      showSummary={()=>setSummary(learning?{name,review}:{name,turn:current,index})}/>
   <section className="panel chat">
    <div className="panel-header"><h2>Coffee shop orders</h2><span className="session-id">Session {session.slice(0,6)}</span></div>
    {warning&&<div role="alert">{warning}</div>}
    <div ref={box} className="thread" aria-live="polite">
     {!turns.length&&!loading&&!warning&&<div className="empty">
       <span className="heroicon"><Icon name="chat" size={25}/></span>
       <h3>How can I help, {name}?</h3>
       <p>Order a drink or snack, save a preference or track a delivery.</p>
       <div className="order-list">{orders.slice(0,3).map(o=><button className="order" key={o.number} disabled={blocked} onClick={()=>send('What is the current status of order #'+o.number+'?')}>
        <Icon name="orders"/><span>#{o.number} · {o.item}</span><span className={o.late_minutes?'late':''}>{o.late_minutes?o.late_minutes+' min late':o.status}</span><Icon name="chevron" size={15}/>
       </button>)}</div>
     </div>}
     {turns.map((t,i)=><article className={index===i?'selected':''} key={t.request}>
      <div className="message">{t.pending&&!t.trace.some(e=>e.op==='check')?'Checking message…':t.question}</div>
      <button className="inspect-turn" aria-label={'Inspect turn '+(i+1)} aria-pressed={!learning&&index===i} onClick={()=>{setSummary(null);setLearning(false);setIndex(i);window.scrollTo(0,0)}}>
       <Icon name="agent" size={17}/>{t.agent?'Agent '+t.agent:'Routing…'}<span>· Turn {i+1}</span>
       <span className="inspect-text">{index===i?'':'Inspect'}</span>
      </button>
      {t.pending?<div className="thinking">Working…</div>:t.error?<div role="alert">{t.error} {i===turns.length-1&&<button className="retry" onClick={()=>send(t.question,t.request)}>Retry</button>}</div>:
        <div className="answer"><RichText text={t.answer}/></div>}
      {i===turns.length-1&&choice&&<>
         {choice.legacy&&<div className="answer">{prompts[choice.intent]}</div>}
         <OrderChoices choice={choice} send={send} blocked={blocked}/>
      </>}
     </article>)}
    </div>
    <form onSubmit={e=>{e.preventDefault();send(draft)}}>
      <div className={'suggestions'+(state?.pending?' draft-actions':'')}>{!busy&&suggestions.map(s=><button key={s} type="button" disabled={blocked} onClick={()=>send(s==='Rebuild draft without add-on'?retryMessage:s)}>{s}</button>)}</div>
      <div className="composer">
       <textarea ref={input} rows="2" aria-label="Message" maxLength={1500} value={draft} placeholder="Ask about a café item or an order…" onChange={e=>setDraft(e.target.value)}
         onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send(draft)}}}/>
       <button className="send" disabled={blocked||!draft.trim()} aria-label="Send"><Icon name="send" size={20}/></button>
      </div>
      <div className="note">Demo data only · Messages go to OpenAI</div>
    </form>
   </section>
   {learning?<Learning key={customer} state={learner} name={name} update={updateLearner}
       openStore={openStore} close={toggleLearning} tech={tech} showReview={review=>setSummary({name,review})}/>:
     <Inspector turn={current} index={index} name={name} tech={tech} model={model}/>}
   {store&&<StoreBrowser store={store} onClose={()=>setStore(null)} session={session} customer={customer}
     refreshKey={last?.answer+(store==='semantic'?review?.review_id:'')}/>}
  </main>
  {summary&&<RunSummary key={summary.turn?.request||summary.review.review_id} run={summary} close={()=>setSummary(null)}/>}
 </>
}
createRoot(document.getElementById('root')).render(<App/>)

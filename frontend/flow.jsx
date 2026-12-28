import React, {useEffect,useRef,useState} from 'react'
import {Icon, groups, stores, storeName, storeIcon, describe, SkillText} from './shared'
import {scanLabel} from './learning'

const workers=[1,2,3]
// Keep operation timing aligned with the packet animation in style.css.
const speed=1050

// Anchors come from the rendered cards so the links stay attached after layout changes.
function Connections({board,agent,event,step,playing,paused}){
 const [lines,setLines]=useState(null)
 useEffect(()=>{
   const root=board.current
   function measure(){
     const frame=root.getBoundingClientRect()
     const anchor=(id,right)=>{
       const r=root.querySelector('[data-node="'+id+'"]').getBoundingClientRect()
       return {x:(right?r.right:r.left)-frame.left,y:r.top+r.height/2-frame.top,width:r.width}
     }
     const curve=(a,b,move=true)=>{
       const dx=(b.x-a.x)*.48
       return (move?'M'+a.x+' '+a.y:'')+' C'+(a.x+dx)+' '+a.y+' '+(b.x-dx)+' '+b.y+' '+b.x+' '+b.y
     }
     const start=anchor('customer',true), router=anchor('proxy',true)
     const source=router.width?router:start
     const first=anchor('1',true),end=anchor('session',false)
     const gap=end.x-first.x
     const hub={x:first.x+gap*.28,y:anchor('2',true).y}
     const dest={}
     const forks=groups.map(({entries,id})=>{
       const top=anchor(entries[0][0],false),bottom=anchor(entries.at(-1)[0],false)
       const fork={x:first.x+gap*.63,y:(top.y+bottom.y)/2}
       const leaves=entries.map(([key])=>{
         const target=anchor(key,false)
         dest[key]=curve(hub,fork,false)+curve(fork,target,false)
         return {key,d:curve(fork,target)}
       })
       return {id,fork,trunk:curve(hub,fork),leaves}
     })
     const learner=Object.fromEntries(['episodic','semantic'].map(key=>
        [key,curve(anchor('learner',true),anchor(key,false))]))
     setLines({
       customer:start.width&&router.width?curve(start,anchor('proxy',false)):null,
       in:source.width?workers.map(i=>curve(source,anchor(i,false))):[],
       from:workers.map(i=>curve(anchor(i,true),hub)),
       dest,hub,forks,learner
     })
   }
   measure()
   const observer=new ResizeObserver(measure)
   observer.observe(root)
   root.querySelectorAll('[data-node]').forEach(n=>observer.observe(n))
   return ()=>observer.disconnect()
 },[board])
 if(!lines)return null
 const learning=agent==='learner'
 const route=!learning&&agent&&lines.in[agent-1]
 const path=agent&&event&&lines.dest[event.store]?(learning?lines.learner[event.store]:lines.from[agent-1]+lines.dest[event.store]):null
 return <svg className={'links'+(paused?' frozen':'')} aria-hidden="true">
   <g opacity={learning?.25:1}>
   {lines.customer&&<path d={lines.customer} className={agent&&!learning?'connected':''}/>}
   {lines.in.map((d,i)=><path key={'route'+i} d={d} className={i+1===agent?'connected':''}/>)}
   {lines.from.map((d,i)=><path key={'branch'+i} d={d}/>)}
   {lines.forks.map(({id,fork,trunk,leaves})=><g key={id} className={id}>
     <path d={trunk}/>
     {leaves.map(({key,d})=><path key={key} d={d}/>)}
     <circle cx={fork.x} cy={fork.y} r="3.5"/>
   </g>)}
   <circle cx={lines.hub.x} cy={lines.hub.y} r="3.7" fill="#a7b7d1"/>
   </g>
   {Object.entries(lines.learner).map(([id,d])=><path key={id} d={d} className={'learner-link'+(learning?' focused':'')}/>)}
   {playing&&step===-1&&route&&<path d={route} pathLength="100" className="beam route-beam"/>}
   {path&&<g key={step} className={'beam-group op-'+event.op}>
      <path d={path} className="lit"/>
      {playing&&<><path d={path} className="beam trail" pathLength="100"/>
        <path d={path} className="beam packet" pathLength="100"/></>}
   </g>}
 </svg>
}

function PlaybackButton({icon,label,click,disabled,caption}){
 return <button className="control" type="button" aria-label={label} title={label} onClick={click} disabled={disabled}>
   <Icon name={icon} size={16}/>{caption&&<span>{caption}</span>}
 </button>
}

export function Flow({turn,index,name,session,openStore,tech,toggleTech,learner,toggleLearning,showSummary}){
 const board=useRef()
 const trace=turn?.trace||[], agent=turn?.agent
 const learning=agent==='learner'
 // A restored trace is already complete. Only start the timer for fresh work or Replay.
 const [restored]=useState(()=>!turn?.pending&&!(learning&&learner?.freshReview))
 const [step,setStep]=useState(()=>restored?trace.length:learning?0:-1)
 const [paused,setPaused]=useState(false)
 const [cycle,setCycle]=useState(0)
 const [manual,setManual]=useState(false)
 const event=trace[step]
 const waiting=step>=trace.length
 const finished=waiting&&!turn?.pending
 const running=!!agent&&!waiting
 const remaining=useRef(0)
 useEffect(()=>{
    remaining.current=step<0?600:speed
 },[step,cycle])
 // A burst of database operations plays one at a time. No synthetic store activity.
 useEffect(()=>{
    if(!running||paused)return
    const start=performance.now()
    const timer=setTimeout(()=>setStep(s=>s+1),remaining.current)
    return ()=>{
       clearTimeout(timer)
       remaining.current=Math.max(0,remaining.current-(performance.now()-start))
    }
 },[step,running,paused,cycle])
 const replay=()=>{
    setCycle(n=>n+1);setStep(learning?0:-1);setManual(true);setPaused(false)
 }
 const seek=i=>{setStep(i);setPaused(true);setManual(true)}
 const total=trace.length
 const stage=finished?(turn?.blocked?'Blocked':restored&&!manual?'Saved':'Complete'):paused?'Paused':turn?.pending&&!manual?'Live':'Playback'
 return <section className={'panel flow'+(tech?' tech-on':'')} aria-label="Request flow">
  <div className="flow-title">
    <h2>{learning?'Learning flow':'Request flow'}</h2>
    {turn&&<span className="flow-context">{name} · {learning?'Latest review':'Turn '+(index+1)}</span>}
    <div className="legend"><span>Read</span><span>Write</span></div>
    <div className="playback">
      <PlaybackButton icon="skills" label="Run summary" caption="Summary" click={showSummary}
        disabled={!turn||turn.pending||turn.error||(learning&&!total)}/>
      <button type="button" className="control tech-switch" title="Tools and technology"
        aria-pressed={tech} aria-controls="inspector" onClick={toggleTech}>
        <Icon name="code" size={16}/><span>{tech?'Hide tech':'Show tech'}</span>
      </button>
      <PlaybackButton icon={paused?'play':'pause'} label={paused?'Resume animation':'Pause animation'} click={()=>setPaused(!paused)} disabled={!agent||finished}/>
      <PlaybackButton icon="replay" label="Replay flow" caption="Replay" click={replay} disabled={!total}/>
    </div>
  </div>
  <div className="board" ref={board}>
    <Connections key={cycle} board={board} agent={agent} event={event} step={step} playing={running} paused={paused}/>
    <div className="person flow-node" data-node="customer">
     <span className="person-mark">{name[0]}</span>
     <div><strong>{name}</strong><small>{tech?'React':session.slice(0,6)}</small></div>
    </div>
    <div className="proxy flow-node" data-node="proxy">
      <Icon name="proxy" size={20}/><div><strong>NGINX</strong><small>Round robin</small></div>
    </div>
    <div className="agents">
     <button type="button" className="agent-box flow-node learner-node" data-node="learner"
       onClick={toggleLearning} aria-label="Learning agent" aria-pressed={learning}
       title="Inspect the background learner">
       <Icon name="agent" size={19}/><div><strong>Learner</strong><small>{scanLabel(learner)}</small></div>
       {learner?.active&&<span className="dot live"/>}
     </button>
     {workers.map(i=>
      <div key={i} data-node={i} className={'agent-box flow-node'+(agent===i?' selected-agent':'')}>
        <Icon name="agent" size={19}/><div><strong>Agent {i}</strong>{tech&&<small>FastAPI</small>}</div>
        {agent===i&&<span className={'dot'+(turn.pending?' live':'')}/>}
      </div>)}
    </div>
    <div className="destinations">
    {groups.map(group=><div key={group.id} className={'destination-group '+group.id} role="group" aria-label={group.title}>
     <div className="group-head">{group.title}</div>
     {group.entries.map(([id,title,source])=>{
      const ops=[...new Set(trace.filter(e=>e.store===id).map(e=>e.op))]
      return <button key={id} data-node={id} onClick={()=>openStore(id)} aria-label={'Browse '+title}
           className={'destination flow-node '+(event?.store===id?'op-'+event.op:'')}>
        <span className={'db-symbol '+id}><Icon name={storeIcon(id)} size={17}/></span>
        <span className="node-label"><strong>{title}</strong>{tech&&<small>{source.split(' ·')[0]}</small>}</span>
        <span className="store-ops">{ops.map(op=><span key={op} className={'badge '+op}>{op.slice(0,1).toUpperCase()}</span>)}</span>
        <Icon name="chevron" size={14}/>
      </button>
     })}
    </div>)}
    </div>
  </div>
  <div className="flow-footer">
   {learning&&!total?<span>Waiting for a review · {scanLabel(learner)}</span>:turn?<><span className="flow-status">{turn.error&&finished?'Failed':stage}</span>
   <span className="flow-counter">{Math.max(0,Math.min(step+1,total))} / {total}</span>
   <div className="flow-message" role="status">{event?<><span className={'badge '+event.op}>{event.op}</span>
      <b>{storeName(event.store)}</b>{tech&&event.tool&&<code>{event.tool}</code>}<span>{learning?event.label:describe(event)}</span></>:
     (!agent?'Routing request…':step===-1?'NGINX assigned Agent '+agent:turn.pending?'Agent '+agent+' is working…':
       (learning?'Learner':'Agent '+agent)+' · '+trace.filter(e=>e.op==='read').length+' reads · '+trace.filter(e=>e.op==='write').length+' writes')}</div>
   <div className="step-controls">
    <PlaybackButton icon="prev" label="Previous operation" click={()=>seek(step-1)} disabled={step<=0}/>
    <PlaybackButton icon="chevron" label="Next operation" click={()=>seek(step+1)} disabled={step>=total-1}/>
   </div></>:<span>Send a message to watch the flow, or click a store or service to browse its records.</span>}
  </div>
 </section>
}

const catalog={
 get_customer:'Read registered account details',
 inspect_order:'Check order status or delay',
 history:'Recall conversations and actions',
 save_fact:'Save a fact or preference',
 draft_cancel:'Prepare a cancellation',
 draft_order:'Prepare an order and resolve its address'
}

function Technology({turn,model}){
 const tools=turn?.tools
 const applied=turn?.trace.some(e=>e.store==='orders'&&e.op==='write')
 const runtime=[
   ['Interface','React · esbuild'],
   ['Routing','NGINX · round robin'],
   ['Workers','3 × Python · FastAPI · Uvicorn'],
   ['Agent','OpenAI Agents SDK · Responses API'],
   ['Guardrails','Input and output · Local rules + OpenAI role and language checks'],
   ['Vector search','sqlite-vec · Manhattan distance (L1) · 3 nearest per store'],
   ['Embeddings','Local CPU · Model2Vec Potion Base 8M · 256 dimensions'],
   ['Learner','Scheduled Python process · OpenAI Agents SDK'],
   ['Model',turn?.model||model||'Connecting…'],
   ['Streaming','NDJSON · POST /api/chat'],
   ...stores.map(([id,title,source])=>[title,source+({episodic:' · episodes',semantic:' · profile',customers:' · customers',orders:' · orders'}[id]||'')])
 ]
 return <div className="activity-list tech-info">
   <h3>{turn?.agent?'Agent '+turn.agent+' · Tool calls':'Tool calls'}</h3>
   {tools?.length?<ol className="tool-list">{tools.map((name,i)=>
    <li key={i}><code>{name}</code><span>{catalog[name]}</span></li>)}</ol>:
    <p>{!turn?'Send a message to see which tools run.':
      tools==null?'Tool names were not recorded for this older turn.':
      turn.pending?'Waiting for tool calls…':applied?'The server applied the confirmed order change directly.':
      'No agent tools ran on this turn.'}</p>}
   <details className="catalog"><summary>All agent tools ({Object.keys(catalog).length})</summary>
    <ul className="tool-list">{Object.entries(catalog).map(([name,label])=>
     <li key={name}><code>{name}</code><span>{label}</span></li>)}</ul>
   </details>
   <h3>Technology stack</h3>
   <dl className="tech-stack">{runtime.map(([label,impl])=>
    <div key={label}><dt>{label}</dt><dd>{impl}</dd></div>)}</dl>
 </div>
}

export function Inspector({turn,index,name,tech,model}){
 const trace=turn?.trace||[]
 return <aside className="panel inspector" id="inspector">
   <div className="panel-header"><h2>{tech?'Tools & technology':'Turn activity'}</h2><span className="turn-id">{name}{turn?' · Turn '+(index+1):''}</span></div>
   {tech?<Technology key={turn?.request} turn={turn} model={model}/>:
   <div className="activity-list" key={turn?.request}>
    {!trace.length&&<div className="placeholder"><Icon name="database" size={25}/><p>{turn?.pending?'Waiting for the first operation…':'Reads and writes will appear here.'}</p></div>}
    {trace.map((e,i)=><details key={i} className="activity">
     <summary><span className="step-number">{String(i+1).padStart(2,'0')}</span>
     <span className={'badge '+e.op}>{e.op}</span><strong>{storeName(e.store)}</strong>
     <span className="event-label">{describe(e)}</span><Icon name="chevron" size={14}/></summary>
     <div className="record-body">
      <div><strong>{e.store==='skills'?'Shared skill':name}</strong> · {e.label}</div>
      {e.data?.matches&&<div className="match-list">
        <strong>Manhattan distance · Lower is closer</strong>
        {e.data.matches.map((hit,j)=><p key={j}><b>{hit.distance.toFixed(3)}</b> · {hit.episode?'#'+hit.episode+' · '+hit.message:hit.field+' · '+hit.value}</p>)}
      </div>}
      {e.store==='skills'?<SkillText text={e.data}/>:<pre>{typeof e.data==='string'?e.data:JSON.stringify(e.data,null,2)}</pre>}
     </div>
    </details>)}
   </div>}
   <div className="foot">{tech?(turn?.calls?turn.calls+' model call'+(turn.calls===1?'':'s')+' · ':'')+'Hide tech to inspect reads and writes':
     !turn?'Select a reply to inspect its operations.':turn.blocked?'Blocked · This turn stays out of memory':turn.error?'Only completed operations appear here.':
     turn.pending?'Waiting for the next operation…':
     (turn.calls+' model call'+(turn.calls===1?'':'s')+' · '+(turn.replay?'Replayed result':'Expand an operation to see the data'))}</div>
 </aside>
}

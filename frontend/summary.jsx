import React,{useEffect} from 'react'
import {Icon} from './shared'
import {runActions} from './runActions.mjs'

function Results({rows}){
 return rows.length>0&&<ul>{rows.map((row,i)=><li key={i}>{row}</li>)}</ul>
}

export function RunSummary({run,close}){
 const {turn,review,name,index}=run
 const actions=runActions(run)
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
     <ol className="run-actions">
      {actions.map(({actor,op,action,rows,more},i)=><li key={i}>
       <span aria-hidden="true" className={'action-number '+op}>{i+1}</span>
       <div>
         <p><strong>{actor}</strong> {action}</p>
         <Results rows={rows}/>
         {more&&<details><summary>{more.label}</summary><Results rows={more.rows}/></details>}
       </div>
      </li>)}
     </ol>
     {!actions.length&&<p>No recorded operations for this turn.</p>}
   </div>
 </aside>
}

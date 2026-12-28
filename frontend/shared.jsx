import React from 'react'
const paths={
 code:'m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
 database:'M3 5c0-4 18-4 18 0S3 9 3 5v14c0 4 18 4 18 0V5M3 12c0 4 18 4 18 0',
 proxy:'M3 6h18v5H3zm0 9h18v5H3zM6 8.5h1M6 17.5h1M10 8.5h1M10 17.5h1',
 replay:'M3 4v6h6M3 10a9 9 0 1 1 .6 6',
 play:'M7 4v16l12-8z',pause:'M8 5v14M16 5v14',close:'M5 5l14 14M19 5 5 19',
 prev:'m15 5-7 7 7 7', search:'M16 16l5 5M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0',

 session:'M12 7v5l3 2M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0',
 episodic:'M4 4v6h6M4 10a8.5 8.5 0 1 1 .4 5M12 8v4l3 1.5',
 semantic:'M8 20a4 4 0 0 1 8 0M8 8a4 4 0 1 0 8 0 4 4 0 1 0-8 0M4 20h16',
 skills:'M6 4h12a2 2 0 0 1 2 2v14H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM4 18a2 2 0 0 1 2-2h14M9 9l2 2 4-4',
 customers:'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM6 16a3 3 0 0 1 6 0M7 9.5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M15 10h4m-4 4h3',
 orders:'m3 7 9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5',
 agent:'M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM12 7V3m-2 0h4M8.5 12v2m7-2v2M1 12v3m22-3v3',
 add:'M12 5v14M5 12h14', chevron:'m9 5 7 7-7 7', send:'M12 20V4m-7 7 7-7 7 7',
 arrow:'M4 12h16m-6-6 6 6-6 6', chat:'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-5 3v-3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 5h8m-8 4h5'
}
export function Icon({name,size=18}){return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>}
const memoryStores=[
 ['session','Session','Redis · 30 min','Current context and pending actions'],
 ['episodic','Episodic','Postgres + sqlite-vec','Messages and past actions'],
 ['semantic','Semantic','Postgres + sqlite-vec','Customer facts and preferences'],
 ['skills','Skills','Markdown · read only','Instructions for this request'],
]
const services=[
 ['customers','Customer Service','PostgreSQL','Registered customer accounts'],
 ['orders','Order Service','PostgreSQL','Current orders and fulfillment']
]
export const groups=[
 {id:'memory',title:'Memory stores',entries:memoryStores},
 {id:'business',title:'Business services',entries:services}
]
export const stores=[...memoryStores,...services]
export const isService=id=>services.some(([key])=>key===id)
export const storeIcon=id=>id==='skills'||isService(id)?id:'database'

export const storeName=id=>id==='guardrails'?'Guardrails':stores.find(s=>s[0]===id)?.[1]||id
export const displayName=id=>id.charAt(0).toUpperCase()+id.slice(1)
export function describe(e){
 const d=e.data
 if(d?.vector)return e.label
 if(e.store==='customers'&&d)return d.customer_id+' · '+d.registered_name
 if(e.store==='semantic'&&e.op==='read')return Object.entries(d).map(([k,v])=>k+' = '+v).join(', ')||e.label
 if(e.store==='semantic'&&e.op==='write')return e.label+' → '+d.after
 if(e.store==='session'&&d?.choose)return 'Choosing an order'
 if(e.store==='session'&&d?.pending)return 'Pending '+d.pending.kind
 if(e.store==='session'&&d?.active)return 'Active order #'+d.active
 if(e.store==='orders'&&Array.isArray(d))return e.label+' · '+d.length
 if(e.store==='orders'&&d?.status)return e.label+' · '+d.status
 return e.label
}

// Render the heading, numbered step and bullet syntax used in the skill library.
// React escapes the text. No raw HTML or Markdown-generated scripts are accepted.
export function SkillText({text}){
 const blocks=[]
 for(const line of text.split('\n')){
   if(!line.trim())continue
   const type=line.startsWith('## ')?'h4':line.startsWith('# ')?'h3':
      /^\d+\. /.test(line)?'ol':line.startsWith('- ')?'ul':'p'
   const value=line.replace(/^(?:##? |\d+\. |- )/,'')
   const previous=blocks.at(-1)
   if((type==='ol'||type==='ul')&&previous?.type===type)previous.lines.push(value)
   else blocks.push({type,lines:[value]})
 }
 return <div className="skill-text">{blocks.map(({type:Tag,lines},i)=>
  <Tag key={i}>{Tag==='ol'||Tag==='ul'?lines.map((line,j)=><li key={j}>{line}</li>):lines[0]}</Tag>
 )}</div>
}

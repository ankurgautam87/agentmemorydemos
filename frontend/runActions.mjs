// Describe the recorded results at the time of the run. Never ask a model to
// infer a successful action from a tool name or the wording of a reply.
const quote=value=>'“'+value+'”'
const count=(n,unit,plural=unit+'s')=>n+' '+(n===1?unit:plural)
const join=parts=>parts.filter(Boolean).join(' · ')
const fieldName=field=>field.replace(/^inferred:/,'').replaceAll('_',' ')
const fieldValue=(key,value)=>fieldName(key)+' = '+quote(value)
const product=d=>d.quantity?d.quantity+' × '+d.item:d.item
const order=d=>join(['#'+d.number,product(d),d.status,d.late_minutes&&d.late_minutes+' min late',d.delivery&&d.delivery+' delivery'])
const sources=(label,rows)=>rows.length?{label,rows}:null
const step=(op,action,rows=[],more=null)=>({op,action,rows,more})

function pastAction(a){
 switch(a.kind){
   case 'placed':return 'Placed order '+order(a)
   case 'cancelled':return 'Cancelled order '+order(a)
   case 'saved':return 'Saved '+fieldValue(a.field,a.value)
   case 'added_extra':return 'Added '+(a.offer?quote(a.offer):'the extra item')+' to the draft'
   case 'skipped_extra':return 'Skipped '+(a.offer?quote(a.offer):'the extra item')+' and kept the original draft'
   case 'discarded_draft':return 'Discarded the draft'
   default:return a.kind
 }
}

function vectorStep({store,op,data:d},name){
 const memory=name+'’s '+store+' memory'
 if(op==='write'){
   const ids=d.indexed.map(id=>store==='episodic'?'#'+id:fieldName(id))
   const target=store+' vector index'
   const change=ids.length?'added '+(ids.length<=3?ids.join(', '):count(ids.length,'record'))+' to the '+target:''
   const removal=d.removed?'removed '+count(d.removed,'old entry','old entries')+' from the '+target:''
   return step(op,[change,removal].filter(Boolean).join(' and ')+'.',[],
     ids.length>3?sources('Indexed records',ids):null)
 }
 const matches=d.matches
 const found=matches.map(hit=>store==='episodic'?
   join(['#'+hit.episode,quote(hit.message),...(hit.actions||[]).map(pastAction)]):
   fieldValue(hit.field,hit.value))
 const scores=matches.map(hit=>join([hit.field||'#'+hit.episode,hit.distance]))
 const result=found.length>1?count(found.length,'match','matches'):found[0]||'no matches'
 return step('read','searched '+memory+' and found '+result+'.',found.length>1?found:[],
   sources((d.metric||'Match')+' distances · lower is closer',scores))
}

function sessionStep(d,write,recovered=false){
 const draft=d.pending
 const turns=d.recent||[]
 const state=[
   draft&&(draft.kind==='cancel'?'a cancellation draft for order #'+draft.number:'a draft for '+product(draft)),
   d.choose&&'a pending order selection',
   d.active&&'active order #'+d.active,
   turns.length&&count(turns.length,'recent turn')
 ].filter(Boolean)
 const context=state.join(', ')
 const extra=turns.map(r=>quote(r.user)+' → '+quote(r.assistant))
 if(!write&&!recovered&&!context)return step('read','checked session memory and found no active session.')
 const text=recovered?'restored '+context+' from episodic memory':
   write?'saved '+context+' in session memory for 30 minutes':'read '+context+' from session memory'
 const rows=[]
 if(draft)rows.push(join([draft.delivery&&draft.delivery+' delivery',draft.offer&&'Optional add-on · '+draft.offer,
   draft.offer?'Awaiting add-on choice':'Awaiting confirmation']))
 if(d.choose)rows.push(...d.choose.options.map(order))
 return step(write?'write':'read',text+'.',rows,sources('Recent messages',extra))
}

function chatStep(e,name){
 const {store,op,label,data:d}=e
 const write=op==='write'
 if(store==='guardrails'){
   const input=d.stage==='input'
   const item=input?'the request':'the reply'
   if(op==='check')return step(op,'checked '+item+' and found it respectful and related to coffee shop service.')
   const result=input?'No order or memory tools ran.':'The proposed changes were rolled back.'
   const reason=d.decision==='unavailable'?'the check was unavailable':
     d.decision==='language'?'it contained inappropriate language':'it was outside coffee shop service'
   return step(op,'blocked '+item+' because '+reason+'. '+result)
 }
 if(op==='error'){
   if(d?.vector)return step(op,'could not '+(label.includes('deferred')?'update the '+store+' vector index.':'search the '+store+' vector index. SQL lookups remained available.'))
   return step(op,'could not save to '+store+' memory.',[label,typeof d==='string'&&d].filter(Boolean))
 }
 if(d?.vector)return vectorStep(e,name)
 if(store==='session')return sessionStep(d,write)
 if(store==='semantic'){
   if(write&&d?.after!=null){
     const field=fieldName(label.replace(/^Saved /,''))
     return step(op,d.before==null?'wrote '+fieldValue(field,d.after)+' to '+name+'’s semantic memory.':
       'changed '+field+' from '+quote(d.before)+' to '+quote(d.after)+' in '+name+'’s semantic memory.')
   }
   if(!write){
     const fields=Object.entries(d||{}).map(([k,v])=>fieldValue(k,v))
     return step(op,'read '+name+'’s semantic memory and found '+
       (fields.length>1?count(fields.length,'saved field'):fields[0]||'no saved facts or preferences')+'.',
       fields.length>1?fields.slice(0,3):[],sources('More fields',fields.slice(3)))
   }
 }
 if(store==='episodic'){
   if(write){
     const edits=(d.actions||[]).filter(a=>['added_extra','skipped_extra','discarded_draft'].includes(a.kind))
     return step(op,'saved '+name+'’s message '+quote(d.user)+' and the reply in episodic memory.',
       edits.map(pastAction),sources('Saved reply',[d.assistant]))
   }
   if(Array.isArray(d)){
     const rows=d.map(r=>r.action?pastAction(r.action):quote(r.question)+' → '+quote(r.answer))
     const what={'Past cancelled':'cancelled orders','Past placed':'placed orders','Past conversation':'past conversations'}[label]||'past actions'
     return step(op,'searched episodic memory for '+what+' and found '+
       (rows.length?count(rows.length,'result'):'no results')+'.',rows.slice(0,3),sources('More results',rows.slice(3)))
   }
   if(d?.recent)return sessionStep(d,false,true)
   if(d?.request)return step(op,'found the last session checkpoint in episodic memory'+
     (d.ageSeconds!=null?' ('+count(d.ageSeconds,'second')+' old)':'')+'.')
   if(label==='First turn')return step(op,'checked episodic memory and found no earlier turn in this session.')
 }
 if(store==='customers')return step(op,'looked up '+name+' in Customer Service and found '+
   (d?join([d.registered_name,d.customer_id,d.membership_tier,d.account_status]):'no account')+'.')
 if(store==='skills')return step(op,'read '+label+' from the skill store.')
 if(store==='orders'){
   if(Array.isArray(d))return step(op,'searched Order Service and found '+count(d.length,'order')+'.',
     d.slice(0,3).map(order),sources('More orders',d.slice(3).map(order)))
   if(!d)return step(op,'checked Order Service and found no matching order.',[label])
   if(write)return step(op,(d.status==='Cancelled'?'cancelled':'placed')+' order #'+d.number+' for '+product(d)+' in Order Service.')
   return step(op,'checked Order Service and found order '+order(d)+'.')
 }
 return step(op,'recorded '+quote(label)+'.')
}

function learnerSteps(report,name){
 const r=report
 const ids=(r.episode_ids||[]).map(n=>'#'+n)
 const steps=[
   step('read','read '+count(r.count,'turn')+' from '+name+'’s episodic memory.',[],sources('Source episodes',ids)),
   step('read','checked '+name+'’s semantic memory and found '+count(r.semantic_count,'saved field')+'.',
     (r.fields||[]).map(fieldName))
 ]
 if(r.status==='error')steps.push(step('error','could not finish the review. Semantic memory stayed unchanged.'))
 else if(r.status==='stale')steps.push(step('review','discarded this review because newer messages arrived.'))
 else if(r.status==='insufficient')steps.push(step('review','skipped the model review because there were too few turns'+
   (r.settings?' (minimum '+r.settings.minimum+')':'')+'.'))
 else{
   for(const item of [...r.saved,...r.removed]){
     const retired=item.operation==='retire'
     const verb=retired?'removed':item.updated?'updated':'wrote'
     const where=retired?' from ':item.updated?' in ':' to '
     const evidence=[...(item.support||[]).map(ref=>'#'+ref.episode+' '+quote(ref.quote)),
       ...(item.contradictions||[]).map(ref=>'Counterexample #'+ref.episode+' '+quote(ref.quote))]
     steps.push(step('write',verb+' the '+item.kind+' '+quote(item.value)+where+name+'’s semantic memory.',
       [join([item.key,Math.round(item.confidence*100)+'% confidence']),...evidence.slice(0,2)],
       sources('More evidence',evidence.slice(2))))
   }
   if(r.skipped.length)steps.push(step('review','skipped '+count(r.skipped.length,'proposal')+'.',r.skipped))
   if(!r.saved.length&&!r.removed.length)steps.push(step('review','left semantic memory unchanged.'))
 }
 for(const event of r.vectors||[])steps.push(chatStep(event,name))
 steps.push(step('write','logged the review in PostgreSQL (learning_reviews).'))
 return steps
}

export function runActions({turn,review,name}){
 const actor=turn?'Agent '+turn.agent:'Learner'
 const steps=turn?turn.trace.map(event=>chatStep(event,name)):learnerSteps(review.report,name)
 return steps.map(s=>({actor,...s}))
}

import test from 'node:test'
import assert from 'node:assert/strict'
import {runActions} from './frontend/runActions.mjs'

const describe=(...trace)=>runActions({name:'Maya',turn:{agent:2,trace}})
const found={store:'episodic',op:'read',data:{vector:true,matches:[
  {episode:18,message:'Please add a muffin',distance:7.21,actions:[]},
  {episode:22,message:'Confirm',distance:8.05,actions:[{kind:'placed',item:'muffin',quantity:1,number:506}]}
]}}

test('retains every search in order with matching text, action, distance and exact edits',()=>{
 const steps=describe(found,{store:'semantic',op:'write',label:'Saved delivery',data:{before:'morning',after:'evening'}},found)
 assert.deepEqual(steps.map(s=>s.op),['read','write','read'])
 assert.ok(steps.every(s=>s.actor==='Agent 2'))
 assert.match(steps[0].rows[0],/#18.*add a muffin/)
 assert.match(steps[0].rows[1],/Placed order #506/)
 assert.match(steps[0].more.rows[0],/7.21/)
 assert.match(steps[1].action,/changed delivery from “morning” to “evening” in Maya’s semantic memory/)
})

test('distinguishes a saved fact, a vector write, a miss, a draft and an error',()=>{
 const steps=describe(
  {store:'semantic',op:'write',label:'Saved city',data:{before:null,after:'Pune'}},
  {store:'semantic',op:'write',data:{vector:true,indexed:['city'],removed:0}},
  {store:'episodic',op:'read',data:{vector:true,matches:[]}},
  {store:'session',op:'write',data:{pending:{kind:'place',quantity:1,item:'mocha'}}},
  {store:'session',op:'error',label:'Session write failed',data:'Recoverable from PostgreSQL'})
 assert.match(steps[0].action,/wrote city = “Pune” to Maya’s semantic memory/)
 assert.match(steps[1].action,/semantic vector index/)
 assert.match(steps[2].action,/no matches/)
 assert.match(steps[3].action,/draft for 1 × mocha/)
 assert.match(steps[4].action,/could not save/)
})

test('blocked replies and learner decisions are attributed to the right actor',()=>{
 const blocked=describe({store:'guardrails',op:'block',data:{stage:'output',decision:'scope'}})
 assert.match(blocked[0].action,/rolled back/)
 const steps=runActions({name:'Arjun',review:{report:{status:'reviewed',count:4,semantic_count:1,
  fields:['delivery'],saved:[{key:'milk',kind:'preference',value:'Likes oat milk',confidence:.91,
    support:[{episode:7,quote:'oat latte'}]}],removed:[],skipped:[]}}})
 assert.equal(steps[2].actor,'Learner')
 assert.match(steps[2].action,/Likes oat milk.*Arjun/)
 assert.match(steps[2].rows[1],/#7.*oat latte/)
})

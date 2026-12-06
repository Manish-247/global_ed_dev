const {test}=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const jwt=require('jsonwebtoken');
process.env.JWT_SECRET='attendance-isolated-test';
const createRouter=require('../routes/staff-event-attendance');
function fixture({allowed=true,failOnSecond=false}={}) {
 const saved=new Map();let snapshot;let writes=0;let rollbacks=0;let calls=0;
 const db={execute:async(sql,params)=>{
  calls++;
  if(sql.includes('SELECT pe.id FROM')) {assert.deepEqual(params,[177]);assert.doesNotMatch(sql,/staff_locations|location_id/);assert.match(sql,/e.is_deleted = 0/);assert.match(sql,/pe.is_deleted = 0/);assert.match(sql,/p.is_deleted = 0/);return [allowed?[{id:177}]:[]];}
  if(sql.includes('SELECT DISTINCT s.id FROM'))return [[{id:1},{id:2}]];
  if(sql.includes('INSERT INTO')) {assert.equal(params[0],177);assert.equal(params[4],7);assert.match(sql,/ON DUPLICATE KEY UPDATE/);if(failOnSecond&&++writes===2)throw new Error('fixture write failure');saved.set(params[1],params[2]);return [{affectedRows:1}];}
  if(sql.includes('LEFT JOIN program_event_attendance')) {assert.deepEqual(params,[177]);assert.match(sql,/sp.is_deleted = 0/);assert.match(sql,/s.is_deleted = 0/);return [[1,2].map(id=>({student_id:id,status:saved.get(id)||null}))];}
  throw new Error('Unexpected SQL');
 },beginTransaction:async()=>{snapshot=new Map(saved);},commit:async()=>{},rollback:async()=>{rollbacks++;saved.clear();snapshot.forEach((v,k)=>saved.set(k,v));},release(){}};
 return {pool:{execute:db.execute,getConnection:async()=>db},saved,get rollbacks(){return rollbacks;},get calls(){return calls;}};
}
async function run(options,fn) {
 const f=fixture(options);const app=express();app.use(express.json());app.use('/events/:eventId/attendance',createRouter(f.pool));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const request=async(body,role='staff',id='177')=>{const res=await fetch(`http://127.0.0.1:${server.address().port}/events/${id}/attendance`,{method:body===undefined?'GET':'POST',headers:{...(role?{Authorization:'Bearer '+jwt.sign({id:7,role},process.env.JWT_SECRET)}:{}),'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});return{status:res.status,data:await res.json()};};
 try{await fn(request,f);}finally{await new Promise(r=>server.close(r));}
}
test('staff without location assignments can read and save attendance, including refresh',()=>run({},async(request,f)=>{
 assert.deepEqual((await request()).data,[{student_id:1,status:null},{student_id:2,status:null}]);
 assert.equal((await request({student_id:1,status:'Present'})).status,200);
 assert.equal((await request()).data[0].status,'Present');
 assert.equal((await request({student_id:1,status:'Absent'})).data[0].status,'Absent');
 assert.equal(f.saved.size,1);
}));
test('mark all saves assigned students',()=>run({},async request=>{const res=await request({all:'Present'});assert.equal(res.status,200);assert(res.data.every(p=>p.status==='Present'));}));
test('reject unrelated student before writes',()=>run({},async(request,f)=>{assert.equal((await request({student_id:99,status:'Present'})).status,400);assert.equal(f.saved.size,0);assert.equal(f.rollbacks,1);}));
test('reject non-staff and missing or deleted events',()=>run({allowed:false},async(request,f)=>{
 for(const role of [null,'student','faculty']) {
  assert.equal((await request(undefined,role)).status,role?403:401);
  assert.equal((await request({all:'Present'},role)).status,role?403:401);
 }
 assert.equal(f.calls,0);assert.equal((await request()).status,404);assert.equal((await request({all:'Present'})).status,404);assert.equal(f.saved.size,0);
}));
test('validate IDs and statuses',()=>run({},async(request,f)=>{
 for(const id of ['0','-1','abc','1.5','9007199254740992'])assert.equal((await request(undefined,'staff',id)).status,400);
 for(const body of [{},{student_id:1,status:'invalid'},{all:'Absent'},{all:'Present',student_id:1},[]])assert.equal((await request(body)).status,400);
 assert.equal(f.calls,0);
}));
test('bulk failure rolls back all writes',()=>run({failOnSecond:true},async(request,f)=>{assert.equal((await request({all:'Present'})).status,500);assert.equal(f.saved.size,0);assert.equal(f.rollbacks,1);}));

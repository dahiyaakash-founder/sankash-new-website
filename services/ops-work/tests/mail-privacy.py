import os, requests
BASE='http://127.0.0.1:8001'
assert os.environ['SUPABASE_URL']==BASE
PUB=os.environ['SUPABASE_PUBLISHABLE_KEY']; KEY=os.environ['SUPABASE_SERVICE_ROLE_KEY']
srv={'apikey':KEY,'Authorization':'Bearer '+KEY,'Content-Type':'application/json'}
def login(email):
 r=requests.post(BASE+'/auth/v1/token?grant_type=password',headers={'apikey':PUB},json={'email':email,'password':'DraftWorkOnly!26'});assert r.status_code==200
 return {'apikey':PUB,'Authorization':'Bearer '+r.json()['access_token'],'Content-Type':'application/json'}
def get(h,path): return requests.get(BASE+'/rest/v1/'+path,headers=h)
def rpc(h,name,body={}): return requests.post(BASE+'/rest/v1/rpc/'+name,headers=h,json=body)
owner=login('work-demo@example.com'); member=login('work-member@example.com'); supervisor=login('work-supervisor@example.com'); other=login('work-other@example.com')
private=['21000000-0000-4000-8000-000000000001','21000000-0000-4000-8000-000000000002','21000000-0000-4000-8000-000000000004']
for h in [member,supervisor,other]:
 for t,f in [('work_queue','id'),('work_cases','id'),('work_events','case_id'),('work_commitments','case_id')]:
  r=get(h,t+'?select=id&'+f+'=in.('+','.join(private)+')');assert r.status_code==200 and r.json()==[],(t,r.status_code)
 for name,body in [('work_contact',{'_case':private[0]}),('work_move',{'_case':private[0],'_queue':'support'}),('work_correct',{'_case':private[0],'_summary':'unsafe'}),('work_reassign',{'_case':private[0],'_owner':'10000000-0000-4000-8000-000000000003'}),('work_record_outcome',{'_case':private[0],'_outcome':'pending','_due':'2030-01-01T10:00:00Z'})]:
  assert rpc(h,name,body).status_code==403,name
 assert rpc(h,'work_restricted_summary').json() is None
 assert get(h,'work_cases?select=id&classification=eq.claims').json()==[]
print('PASS: assigned staff, supervisor and other staff cannot list, search, open, act on, count or obtain contacts for private/claims work')
r=get(owner,'work_queue?select=id,queue,classification,historic,due_at,bucket,is_escalated&id=in.('+','.join(private)+')');assert r.status_code==200 and len(r.json())==3
p={x['id']:x for x in r.json()};assert p[private[0]]['is_escalated'] and p[private[0]]['queue']=='claims'
assert p[private[2]]['bucket']=='older' and p[private[2]]['due_at'] is None
assert rpc(owner,'work_is_private_owner').json() is True and rpc(member,'work_is_private_owner').json() is False
assert rpc(owner,'work_restricted_summary').json()['open']>=3
print('PASS: owner-only direct Claims, owner review and quiet older email; Claims appears in escalation filter')
for h in [owner,member]:
 for table in ['work_contacts','work_links','work_demo_owner']:
  assert get(h,table+'?select=*').status_code in [401,403]
 assert requests.patch(BASE+'/rest/v1/work_cases?id=eq.'+private[0],headers=h,json={'classification':'standard'}).status_code in [401,403]
print('PASS: private tables and direct writes denied')
assert get(member,'work_queue?select=id&id=eq.21000000-0000-4000-8000-000000000003').json()
assert get(other,'work_queue?select=id&id=eq.21000000-0000-4000-8000-000000000003').json()==[]
print('PASS: safe Support work visible to assigned member, not another member')
sources=get(owner,'work_sources?select=key,enabled,connected').json();assert set(s['key'] for s in sources)=={'gmail_stream','whatsapp_8102'} and all(not s['enabled'] and not s['connected'] for s in sources)
for h in [member,supervisor]:assert get(h,'work_sources?select=key').json()==[]
safety=rpc(srv,'work_safety_status').json();assert safety['workers_enabled'] is False and safety['ai_enabled'] is False and safety['sources_enabled']==0 and safety['claims_staff']==0 and safety['leases_active']==0 and safety['schedule_active'] is False
print('PASS: two reader statuses admin-only; no claims grants; sources, worker, AI, leases and schedule off')
assert requests.get(BASE+'/rest/v1/work_queue?select=id',headers={'apikey':PUB}).status_code in [401,403]
# Mutate only a newly added example row; preserve every original record.
row='21000000-0000-4000-8000-000000000002'
original=get(srv,'work_cases?select=*&id=eq.'+row).json()[0]
try:
 assert rpc(owner,'work_move',{'_case':row,'_queue':'claims'}).status_code==200
 assert get(srv,'work_cases?select=classification&id=eq.'+row).json()[0]['classification']=='private'
 assert rpc(owner,'work_move',{'_case':row,'_queue':'support'}).status_code==200
 assert rpc(owner,'work_reassign',{'_case':row,'_owner':'10000000-0000-4000-8000-000000000003'}).status_code==200
 assert get(member,'work_cases?select=id&id=eq.'+row).json()
 assert get(other,'work_cases?select=id&id=eq.'+row).json()==[]
 print('PASS: changing queue preserves privacy; owner can explicitly hand safe facts to one assigned teammate')
finally:
 for k in ['in_scope','id','created_at','updated_at']:original.pop(k,None)
 assert requests.patch(BASE+'/rest/v1/work_cases?id=eq.'+row,headers=srv,json=original).status_code in [200,204]
 requests.delete(BASE+'/rest/v1/work_events?case_id=eq.'+row,headers=srv)
print('All direct backend checks passed, using only this draft and new example rows')
assert rpc(owner,'can_view_work_case',{'_uid':'10000000-0000-4000-8000-000000000001','_owner':None,'_classification':None}).json() is False
assert rpc(owner,'can_view_work_case',{'_uid':'10000000-0000-4000-8000-000000000001','_owner':None,'_classification':'unrecognised'}).json() is False
assert rpc(owner,'work_contact',{'_case':'ffffffff-ffff-4fff-8fff-ffffffffffff'}).status_code==403
print('PASS: missing or unrecognised case classification fails even for the owner; missing-case contact denied')

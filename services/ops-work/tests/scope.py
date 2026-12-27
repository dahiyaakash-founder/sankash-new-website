# Four-source rule on this draft's local backend, with invented accounts and rows only. Never prints a token or a raw row.
import os, requests
BASE='http://127.0.0.1:8001'
assert os.environ.get('SUPABASE_URL') == BASE, 'isolated draft only'
PUB=os.environ['SUPABASE_PUBLISHABLE_KEY']; KEY=os.environ['SUPABASE_SERVICE_ROLE_KEY']
srv={'apikey':KEY,'Authorization':'Bearer '+KEY,'Content-Type':'application/json','Prefer':'return=representation'}
def login(email):
 r=requests.post(BASE+'/auth/v1/token?grant_type=password',headers={'apikey':PUB},json={'email':email,'password':'DraftWorkOnly!26'}); assert r.status_code==200
 return {'apikey':PUB,'Authorization':'Bearer '+r.json()['access_token']}
def get(h,path): return requests.get(BASE+'/rest/v1/'+path,headers=h)
def rpc(h,name,body): return requests.post(BASE+'/rest/v1/rpc/'+name,headers=h,json=body)
admin=login('work-demo@example.com'); member=login('work-member@example.com'); sup=login('work-supervisor@example.com')
OLD=['20000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000004']  # older website examples, owned by the admin account
FOUR=['gmail_claims','gmail_insurance','gmail_support','whatsapp_8102']
# Older records are still stored, untouched.
r=get(srv,'work_cases?select=id,origin,in_scope&id=in.('+','.join(OLD)+')'); assert r.status_code==200 and len(r.json())==2 and all(x['origin']=='website' and x['in_scope'] is False for x in r.json())
print('older website records preserved in storage, marked outside My work')
# ...but invisible to every staff read path, even for their owner and an admin.
for h in [admin,member,sup]:
 for path in ['work_cases?select=id&id=in.('+','.join(OLD)+')','work_queue?select=id&id=in.('+','.join(OLD)+')','work_events?select=id&case_id=in.('+','.join(OLD)+')',
   'work_commitments?select=id&case_id=in.('+','.join(OLD)+')','work_queue?select=id&or=(display_name.ilike.*Rohan*,display_name.ilike.*Farah*,reference.ilike.*EX00000002*)',
   'work_cases?select=id&origin=eq.website','work_cases?select=id&source_key=is.null','work_cases?select=id&in_scope=is.false']:
  r=get(h,path); assert r.status_code==200 and r.json()==[], ('leak',path.split('?')[0],r.status_code,len(r.json()) if r.status_code==200 else None)
print('direct lookup, list, search, history and promises: out-of-scope records hidden from admin, supervisor and member')
r=get(admin,'work_queue?select=source_key'); assert r.status_code==200 and len(r.json())==9 and set(x['source_key'] for x in r.json())<=set(FOUR)
print('queue shows only cases from the four sources: 9 for admin')
for name,body in [('work_contact',{'_case':OLD[0]}),('work_record_outcome',{'_case':OLD[0],'_outcome':'pending','_due':'2030-01-01T10:00:00Z'}),('work_reassign',{'_case':OLD[0],'_owner':'10000000-0000-4000-8000-000000000003'}),
  ('work_correct',{'_case':OLD[0],'_summary':'x'}),('work_merge_cases',{'_keep':'20000000-0000-4000-8000-000000000001','_other':OLD[0]}),('work_verify_evidence',{'_case':OLD[0],'_kind':'request','_reference':'REQ-123456','_proof':'checked'})]:
 r=rpc(admin,name,body); assert r.status_code>=400, ('out-of-scope action allowed',name,r.status_code)
print('checked actions refuse out-of-scope records: contact, outcome, reassign, correct, merge, evidence')
before=get(srv,'work_cases?select=state,owner_id,summary,updated_at&id=eq.'+OLD[0]).json()
assert before==get(srv,'work_cases?select=state,owner_id,summary,updated_at&id=eq.'+OLD[0]).json()
r=rpc(admin,'work_overview',{}); o=r.json(); assert r.status_code==200
q=get(admin,'work_queue?select=bucket,owner_id').json(); ME='10000000-0000-4000-8000-000000000001'
assert sum(o[b] for b in ['now','today','later'])==sum(1 for x in q if x['bucket']!='done' and x['owner_id']==ME) and o['outstanding']==sum(1 for x in q if x['bucket']!='done'), 'counts include hidden records'
r=rpc(admin,'work_recovery',{}); assert r.status_code==200 and all(i.get('reference') not in ['WK-EX00000002','WK-EX00000004'] for i in r.json()['items'])
print('counts and recovery include only in-scope cases')
# Alerts follow the same scope.
a=requests.post(BASE+'/rest/v1/work_alerts',headers=srv,json={'case_id':OLD[0],'recipient_id':'10000000-0000-4000-8000-000000000001','audience':'owner','kind':'first_response','body':'fixture','dedupe_key':'scope-fixture'})
assert a.status_code==201
try:
 r=get(admin,'work_alerts?select=id&dedupe_key=eq.scope-fixture'); assert r.status_code==200 and r.json()==[]
 print('an alert tied to an out-of-scope record is not shown to its recipient')
finally:
 requests.delete(BASE+'/rest/v1/work_alerts?dedupe_key=eq.scope-fixture',headers=srv)
# Source status: admins only, exactly the four fixed sources.
r=get(admin,'work_sources?select=key,address,enabled,connected,inbound_coverage,reply_coverage&order=key'); rows=r.json()
assert [x['key'] for x in rows]==FOUR and all(not x['enabled'] and not x['connected'] and x['inbound_coverage']=='unverified' and x['reply_coverage']=='unknown' for x in rows)
assert [x['address'] for x in rows]==['insuranceclaims@sankash.in','insurance@sankash.in','support@sankash.in','919289306006']
for h in [member,sup]:
 assert get(h,'work_sources?select=key').json()==[] and get(h,'work_sync_runs?select=id').json()==[]
print('source status: exactly four fixed sources for admins, all off and unverified; hidden from supervisor and member')
for h in [admin,member]:
 r=requests.patch(BASE+'/rest/v1/work_sources?key=eq.whatsapp_8102',headers={**h,'Content-Type':'application/json'},json={'address':'919999999999','enabled':True}); assert r.status_code in [401,403], r.status_code
# Even the server role cannot widen the scope.
for q,body in [('key=eq.website',{'enabled':True}),('key=eq.website',{'connected':True}),('key=eq.whatsapp_8102',{'address':'919999999999'}),('key=eq.gmail_support',{'address':'priya.staff@sankash.in'}),('key=eq.gmail_claims',{'kind':'whatsapp'})]:
 r=requests.patch(BASE+'/rest/v1/work_sources?'+q,headers=srv,json=body); assert r.status_code==400 and '23514' in r.text, ('scope widened',q,r.status_code)
for row in [{'key':'gmail_ceo','label':'x','kind':'gmail','address':'ceo@sankash.in','enabled':True},{'key':'whatsapp_other','label':'x','kind':'whatsapp','address':'919999999999','connected':True}]:
 r=requests.post(BASE+'/rest/v1/work_sources',headers=srv,json=row); assert r.status_code==400 and '23514' in r.text, ('extra source',row['key'],r.status_code)
r=requests.patch(BASE+'/rest/v1/work_cases?id=eq.'+OLD[0],headers=srv,json={'in_scope':True}); assert r.status_code==400
r=requests.patch(BASE+'/rest/v1/work_cases?id=eq.'+OLD[0],headers=srv,json={'source_key':'gmail_staff'}); assert r.status_code==400
print('database refuses: enabling the website source, another number, a staff or CEO mailbox, an extra source, or forcing a record into scope')
r=rpc(srv,'work_safety_status',{}); assert r.json()=={'workers_enabled':False,'ai_enabled':False,'sources_enabled':0,'claims_staff':0,'leases_active':0}
print('still off: workers, AI, every source; no claims staff; no active lease')

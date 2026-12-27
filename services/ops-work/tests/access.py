# Only this draft's local API and invented accounts. Never prints a token or raw row.
import os, requests
BASE='http://127.0.0.1:8001'
assert os.environ.get('SUPABASE_URL') == BASE, 'isolated draft only'
PUB=os.environ['SUPABASE_PUBLISHABLE_KEY']
def login(email):
 r=requests.post(BASE+'/auth/v1/token?grant_type=password',headers={'apikey':PUB},json={'email':email,'password':'DraftWorkOnly!26'})
 assert r.status_code==200, ('login',r.status_code)
 return {'apikey':PUB,'Authorization':'Bearer '+r.json()['access_token']}
def call(h,path,body=None):
 return requests.get(BASE+'/rest/v1/'+path,headers=h) if body is None else requests.post(BASE+'/rest/v1/'+path,headers=h,json=body)
admin=login('work-demo@example.com'); member=login('work-member@example.com'); other=login('work-other@example.com'); supervisor=login('work-supervisor@example.com')
for name,h,expect in [('admin',admin,11),('member',member,2),('other',other,1),('supervisor',supervisor,2)]:
 r=call(h,'work_cases?select=id,classification'); assert r.status_code==200, r.status_code
 assert len(r.json())==expect, (name,len(r.json()))
 assert all(x['classification']=='standard' for x in r.json()), 'claims visible'
 print(name+': correct case count '+str(len(r.json()))+', claims hidden')
claims='20000000-0000-4000-8000-000000000012'
for h in [admin,member,supervisor]:
 for path in ['work_cases?select=id&id=eq.'+claims,'work_events?select=id&case_id=eq.'+claims,'work_commitments?select=id&case_id=eq.'+claims]:
  r=call(h,path); assert r.status_code==200 and r.json()==[], ('restricted leak',r.status_code)
 for table in ['work_contacts','work_claims_staff','work_links','work_stops','work_website_receipts']:
  r=call(h,table+'?select=*'); assert r.status_code in [401,403,404], ('private table',table,r.status_code)
 for rpc,body in [('work_contact',{'_case':claims}),('work_record_outcome',{'_case':claims,'_outcome':'pending','_due':'2027-01-01T10:00:00Z'}),('work_reassign',{'_case':claims,'_owner':'10000000-0000-4000-8000-000000000001'})]:
  r=call(h,'rpc/'+rpc,body); assert r.status_code==403, ('restricted rpc',rpc,r.status_code)
print('direct backend denials: case/event/commitment hidden; contact/links/STOP private; claims contact/outcome/reassign denied')
for h in [member,other]:
 r=call(h,'rpc/work_team_summary',{}); assert r.status_code==200 and r.json() is None, ('manager action',r.status_code)
 r=call(h,'rpc/work_restricted_summary',{}); assert r.status_code==200 and r.json() is None
 r=call(h,'rpc/work_reassign',{'_case':'20000000-0000-4000-8000-000000000007','_owner':'10000000-0000-4000-8000-000000000003'}); assert r.status_code==403
print('team members cannot use manager summary, claims aggregates or reassignment')
r=call(admin,'rpc/work_restricted_summary',{}); assert r.status_code==200 and r.json()=={'open':1,'unowned':1,'quarantined':0,'authorised_staff':0}
print('authorised admin gets aggregate-only restricted count, no details')
r=call(member,'work_cases?id=eq.20000000-0000-4000-8000-000000000007',{'reason':'hacked'})
# POST is insert rather than update; it must not be allowed.
assert r.status_code in [401,403]
print('direct case write denied')
# anonymous has no work access
r=requests.get(BASE+'/rest/v1/work_queue?select=id',headers={'apikey':PUB}); assert r.status_code in [401,403]
print('anonymous work queue denied')
# Source worker off. Aggregate safety reads use the draft-local role only; no external service.
srv={'apikey':os.environ['SUPABASE_SERVICE_ROLE_KEY'],'Authorization':'Bearer '+os.environ['SUPABASE_SERVICE_ROLE_KEY']}
r=call(srv,'rpc/work_safety_status',{}); assert r.status_code==200; assert r.json()=={'workers_enabled':False,'ai_enabled':False,'sources_enabled':0,'claims_staff':0,'leases_active':0}
print('all workers and AI off, no enabled source or active lease')

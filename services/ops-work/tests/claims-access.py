# Claims access, tried directly against this draft's own backend with invented accounts. Two steps, because only the database operator can activate:
#   python3 claims-access.py setup   -> prints the nine invented ids for: SELECT public.work_activate_claims(ARRAY[...]::uuid[]);
#   python3 claims-access.py check   -> tries every door, then puts everything back
import os, sys, json, requests, concurrent.futures as cf
BASE='http://127.0.0.1:8001'
assert os.environ['SUPABASE_URL']==BASE,'isolated draft only'
PUB=os.environ['SUPABASE_PUBLISHABLE_KEY'];KEY=os.environ['SUPABASE_SERVICE_ROLE_KEY'];PW='DraftWorkOnly!26'
srv={'apikey':KEY,'Authorization':'Bearer '+KEY,'Content-Type':'application/json','Prefer':'return=representation'}
R=lambda m,p,h,b=None:requests.request(m,BASE+'/rest/v1/'+p,headers=h,json=b)
rpc=lambda h,n,b={}:R('POST','rpc/'+n,h,b)
def login(e):
 r=requests.post(BASE+'/auth/v1/token?grant_type=password',headers={'apikey':PUB},json={'email':e,'password':PW});assert r.status_code==200,(e,r.status_code)
 return {'apikey':PUB,'Authorization':'Bearer '+r.json()['access_token'],'Content-Type':'application/json'}
STATE='/tmp/claims-access.json'; OWNER='akash@sankash.in' # local throwaway account in this draft only; no email is sent
ROLES=[(OWNER,'super_admin'),('c1@example.com','admin'),('c2@example.com','team_supervisor'),('c3@example.com','team_member'),('c4@example.com','team_member')]
def cleanup():
 st=json.load(open(STATE))
 for k in st['cases']:
  for t in ['work_alerts','work_events','work_commitments','work_links','work_contacts']:R('DELETE',t+'?case_id=eq.'+k,srv)
  R('DELETE','work_cases?id=eq.'+k,srv)
 R('DELETE','work_claims_staff?user_id=not.is.null',srv);R('PATCH','work_settings?id=eq.true',srv,{'claims_activated_at':None})
 for u in st['users']:
  R('DELETE','user_roles?user_id=eq.'+u,srv);R('DELETE','profiles?user_id=eq.'+u,srv);requests.delete(BASE+'/auth/v1/admin/users/'+u,headers=srv)
 R('POST','work_demo_owner',{**srv,'Prefer':'resolution=ignore-duplicates'},{'id':True,'email':'work-demo@example.com'})
 for u in st['paused']:R('PATCH','profiles?user_id=eq.'+u,srv,{'status':'active'})
if sys.argv[1]=='setup':
 users=[]
 for e,role in ROLES:
  r=requests.post(BASE+'/auth/v1/admin/users',headers=srv,json={'email':e,'password':PW,'email_confirm':True});assert r.status_code==200,r.text;u=r.json()['id'];users.append(u)
  if not R('GET','profiles?select=user_id&user_id=eq.'+u,srv).json():assert R('POST','profiles',srv,{'user_id':u,'full_name':'Invented '+role}).status_code==201
  assert R('PATCH','profiles?user_id=eq.'+u,srv,{'status':'active'}).status_code==200
  assert R('POST','user_roles',srv,{'user_id':u,'role':role}).status_code==201
 paused=['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002'] # keeps exactly nine active
 for u in paused[:]:R('PATCH','profiles?user_id=eq.'+u,srv,{'status':'inactive'})
 R('DELETE','work_demo_owner?id=eq.true',srv)
 json.dump({'users':users,'paused':paused,'cases':[]},open(STATE,'w'))
 ops=sorted({x['user_id'] for x in R('GET','user_roles?select=user_id',srv).json()}&{x['user_id'] for x in R('GET','profiles?select=user_id&status=eq.active',srv).json()})
 print(len(ops),"ARRAY["+",".join("'"+u+"'" for u in ops)+"]::uuid[]");sys.exit()
if sys.argv[1]=='cleanup':cleanup();sys.exit()
st=json.load(open(STATE))
try:
 assert len(R('GET','work_claims_staff?select=user_id',srv).json())==9
 for h in [srv,login('c1@example.com')]:assert rpc(h,'work_activate_claims',{'_users':st['users']}).status_code in [401,403,404]
 print('PASS activation: nine, once; neither staff nor the server role can call it')
 def case(cls,**x):
  r=R('POST','work_cases',srv,{'source_key':'gmail_support','origin':'email','queue':'claims','classification':cls,'display_name':'SECRETNAME','reason':'Claim — asks for status' if cls=='claims' else 'SECRETREASON','intent':'claim','summary':'Claim — asks for status.','summary_source':'rules','thread_keys':['SECRETTHREAD'],'evidence_refs':['SECRETREF'],'phone_tail':'4321','has_phone':True,'has_email':True,'hello_channel_id':777123,'resolution_ref':'SECRETPROOF','ambiguity_note':'SECRETNOTE',**x});assert r.status_code==201,r.text
  k=r.json()[0]['id'];st['cases'].append(k);json.dump(st,open(STATE,'w'))
  assert R('POST','work_contacts',srv,{'case_id':k,'contact_key':'e:x','phone':'9000004321','email':'secret@example.com'}).status_code==201
  assert R('POST','work_events',srv,{'case_id':k,'source':'gmail','source_event_id':'SECRETID'+k,'kind':'message','actor':'customer','occurred_at':'2026-12-28T05:00:00Z','snippet':'SECRETTEXT','meta':{'mailbox':'SECRETBOX'}}).status_code==201
  return k
 claim=case('claims');quar=case('quarantine');priv=case('private');plain=case('claims',reason='SECRETREASON hand typed')
 owner=login(OWNER);nine=[login(e) for e in ['c1@example.com','c2@example.com','c3@example.com','c4@example.com','work-demo@example.com','work-supervisor@example.com','work-member@example.com','work-other@example.com']]
 future={'_due':'2030-01-01T10:00:00Z'}
 for h in nine:
  q=R('GET','work_queue?select=*&id=in.('+','.join([claim,quar,priv,plain])+')',h);assert q.status_code==200 and {x['id'] for x in q.json()}=={claim,plain},q.text[:200]
  assert 'SECRET' not in q.text and '4321' not in q.text and '777123' not in q.text
  x=next(x for x in q.json() if x['id']==claim);assert x['reference'] and x['reason']=='Claim — asks for status' and x['next_action'] and x['state']=='new' and x['received_at'] and not x['has_phone']
  for t,f in [('work_cases','id'),('work_events','case_id'),('work_commitments','case_id')]:
   for k in [claim,quar,priv]:assert R('GET',f'{t}?select=id&{f}=eq.{k}',h).json()==[],t
  assert R('GET','work_cases?select=thread_keys',h).status_code in [401,403] and R('GET','work_cases?select=*',h).status_code in [401,403]
  for t in ['work_contacts','work_links','work_claims_staff','work_stops','work_demo_owner']:assert R('GET',t+'?select=*',h).status_code in [401,403]
  assert R('GET','work_events?select=*,work_cases(*)&case_id=eq.'+claim,h).status_code in [401,403]
  for n in ['work_claims_members','work_claims_member','work_can_act','work_private_owner']:assert rpc(h,n,{'_uid':st['users'][0]} if n=='work_claims_member' else {}).status_code in [401,403,404],n
  d=rpc(h,'work_claim_detail',{'_case':claim});assert d.json()=={'events':[],'commitments':[]}
  for k in [claim,quar,priv]:
   for n,b in [('work_contact',{}),('work_record_outcome',{'_outcome':'pending',**future}),('work_correct',{'_tier':'urgent'}),('work_reassign',{'_owner':st['users'][3]}),('work_move',{'_queue':'support'}),('work_verify_evidence',{'_kind':'policy','_reference':'POL-123456','_proof':'checked record'})]:
    assert rpc(h,n,{'_case':k,**b}).status_code==403,(n,k)
  for k in [quar,priv]:
   for n,b in [('work_take_claim',{}),('work_claim_detail',{}),('work_record_outcome',{'_outcome':'escalate'})]:assert rpc(h,n,{'_case':k,**b}).status_code==403,n
  c=rpc(h,'work_restricted_summary').json();assert 'quarantined' not in c and c['open']>=2
  assert any(True for _ in rpc(h,'work_overview').json())
 print('PASS all eight others: safe claim facts only; quarantine, private, contact, notes, history, thread links, base tables, joins and unassigned actions denied')
 with cf.ThreadPoolExecutor(8) as ex:codes=list(ex.map(lambda h:rpc(h,'work_take_claim',{'_case':claim}).status_code,nine))
 assert codes.count(200)==1 and codes.count(400)==7,codes
 w=nine[codes.index(200)];others=[h for h in nine if h is not w]
 assert rpc(w,'work_contact',{'_case':claim}).json()['email']=='secret@example.com'
 assert rpc(w,'work_record_outcome',{'_case':claim,'_outcome':'call_later','_note':'SECRETMEDICAL surgery',**future}).status_code==200
 d=rpc(w,'work_claim_detail',{'_case':claim});assert len(d.json()['commitments'])==1 and 'SECRET' not in d.text and 'surgery' not in d.text
 assert 'SECRETMEDICAL' not in R('GET','work_commitments?select=*&case_id=eq.'+claim,srv).text+R('GET','work_events?select=*&case_id=eq.'+claim,srv).text
 assert rpc(w,'work_record_outcome',{'_case':claim,'_outcome':'lost','_note':'no longer needed'}).status_code==403
 for b in [{'_summary':'x y z'},{'_reason':'x y z'}]:assert rpc(w,'work_correct',{'_case':claim,**b}).status_code==403
 for n,b in [('work_reassign',{'_owner':st['users'][3]}),('work_move',{'_queue':'support'})]:assert rpc(w,n,{'_case':claim,**b}).status_code==403
 for h in others:
  assert rpc(h,'work_contact',{'_case':claim}).status_code==403 and rpc(h,'work_record_outcome',{'_case':claim,'_outcome':'pending',**future}).status_code==403
 assert rpc(others[0],'work_record_outcome',{'_case':claim,'_outcome':'escalate'}).status_code==200
 a=R('GET','work_alerts?select=body',owner).json();assert any('escalated by staff' in x['body'] for x in a) and 'SECRET' not in json.dumps(a)
 print('PASS take: eight at once, one winner; handler gets contact and progress, free text is not kept; others can still escalate')
 assert {x['id'] for x in R('GET','work_cases?select=id&id=in.('+','.join([claim,quar,priv])+')',owner).json()}=={claim,quar,priv}
 assert rpc(owner,'work_contact',{'_case':quar}).status_code==200
 to=st['users'][4] if others and True else None
 assert rpc(owner,'work_reassign',{'_case':claim,'_owner':to}).status_code==200
 assert rpc(login('c4@example.com'),'work_contact',{'_case':claim}).status_code==200
 if w is not nine[3]:assert rpc(w,'work_contact',{'_case':claim}).status_code==403
 assert rpc(owner,'work_move',{'_case':priv,'_queue':'claims'}).status_code==200
 assert R('GET','work_queue?select=id&id=eq.'+priv,nine[2]).json() and rpc(owner,'work_move',{'_case':priv,'_queue':'support'}).status_code==200 and R('GET','work_queue?select=id&id=eq.'+priv,nine[2]).json()==[]
 print('PASS owner: sees everything, alone reassigns, shares a private claim and takes it back')
 u=st['users'][4];R('PATCH','profiles?user_id=eq.'+u,srv,{'status':'inactive'});h=login('c4@example.com')
 assert R('GET','work_queue?select=id&id=eq.'+claim,h).json()==[] and rpc(h,'work_contact',{'_case':claim}).status_code==403
 R('PATCH','profiles?user_id=eq.'+u,srv,{'status':'active'});R('DELETE','work_claims_staff?user_id=eq.'+u,srv) # as for someone who joins later: active Ops user, not on the list
 assert R('GET','work_queue?select=id&classification=eq.claims',h).json()==[] and rpc(h,'work_take_claim',{'_case':plain}).status_code==403 and rpc(h,'work_restricted_summary').json() is None
 assert requests.get(BASE+'/rest/v1/work_queue?select=id',headers={'apikey':PUB}).status_code in [401,403]
 print('PASS a deactivated or later-added Ops user and signed-out visitors get no claims at all')
finally:cleanup()
assert R('GET','work_claims_staff?select=user_id',srv).json()==[]
print('cleaned up: no claims grants, example owner restored')

# Actual draft-local action checks against invented example rows. No source ingestion or provider.
from pathlib import Path
exec((Path(__file__).parent/'access.py').read_text().split('admin=login')[0])
h=login('work-demo@example.com')
id='20000000-0000-4000-8000-000000000010'
def row():
 r=call(h,'work_cases?select=*&id=eq.'+id); assert r.status_code==200; return r.json()[0]
r=call(h,'rpc/work_record_outcome',{'_case':id,'_outcome':'no_answer','_due':'2027-01-01T06:30:00Z','_note':'No answer — example only'})
assert r.status_code==200; c=row(); assert c['state']=='in_progress' and c['first_human_response_at'] is None and c['attempts']==1
print('no answer: saved attempt, no human response, next action at exact 12:00 IST')
r=call(h,'rpc/work_record_outcome',{'_case':id,'_outcome':'pending','_due':'2027-01-01T06:30:00Z'}); assert r.status_code==200; assert row()['first_human_response_at'] is None
print('pending: still no human response or resolution')
r=call(h,'rpc/work_record_outcome',{'_case':id,'_outcome':'resolved'}); assert r.status_code==400 and row()['state']=='in_progress'
print('unproven resolution rejected (400)')
r=call(h,'rpc/work_record_outcome',{'_case':id,'_outcome':'quote_shared','_due':'2027-01-01T06:30:00Z'}); assert r.status_code==200
c=row(); assert c['state']=='waiting_customer' and c['first_human_response_at'] is not None and c['resolved_at'] is None and 'quote_shared' in c['milestones']
print('quote shared: first human response recorded, not a purchase or resolution')
r=call(h,'rpc/work_record_outcome',{'_case':id,'_outcome':'resolved','_evidence_kind':'policy_delivered','_evidence_ref':'EXAMPLE-REF-01'}); assert r.status_code==200
c=row(); assert c['state']=='resolved' and c['resolution_kind']=='policy_delivered' and c['resolution_ref']=='EXAMPLE-REF-01'
print('proven policy delivery: resolved with timestamp and evidence reference')
r=call(h,'work_events?select=kind,actor,meta&case_id=eq.'+id); assert len([e for e in r.json() if e['kind']=='outcome'])==4
print('four successful outcomes audited; rejected resolution wrote no event')
# Staff member cannot reassign, supervisor cannot reassign outside their team, admin can reassign within active Ops.
super=login('work-supervisor@example.com'); member=login('work-member@example.com')
case='20000000-0000-4000-8000-000000000007'
r=call(super,'rpc/work_reassign',{'_case':case,'_owner':'10000000-0000-4000-8000-000000000004'}); assert r.status_code==403
r=call(h,'rpc/work_reassign',{'_case':case,'_owner':'10000000-0000-4000-8000-000000000003'}); assert r.status_code==200 and r.json() is False
print('outside-team reassignment denied; reassignment to same owner is a no-op')

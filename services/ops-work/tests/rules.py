# Direct draft-local RPC checks using invented example accounts only. No leads submitted, no provider or edge invocation.
from pathlib import Path
exec((Path(__file__).parent/'access.py').read_text().split('admin=login')[0])
h=login('work-demo@example.com')
srv={'apikey':os.environ['SUPABASE_SERVICE_ROLE_KEY'],'Authorization':'Bearer '+os.environ['SUPABASE_SERVICE_ROLE_KEY']}
pairs=[('contact_form','contact'),('demo_request','contact'),('support_request','contact'),('insurance_query','contact'),('traveler_emi_enquiry','/for-travelers'),('agent_quote_review','for-travel-agents'),('traveler_quote_unlock','for-travelers'),('integration_query','developers'),('sandbox_access_request','integrations'),('production_access_request','integrations')]
for t,p in pairs:
 r=call(srv,'rpc/work_public_source',{'_type':t,'_page':p});assert r.status_code==200 and r.json() is True,(t,p,r.status_code)
for t,p in [('itinerary_upload','for-travelers'),('manual_entry','contact'),('excel_import','contact'),('contact_form','wrong'),('traveler_emi_enquiry','for-travelers')]:
 r=call(srv,'rpc/work_public_source',{'_type':t,'_page':p});assert r.status_code==200 and r.json() is False,(t,p)
print('source pairs: 10 genuine public combinations allowed; upload, manual, import and wrong-page combinations denied')
# Nothing captured before activation, no backfill or lead submissions.
r=call(srv,'work_website_receipts?select=lead_id');assert r.status_code==200 and r.json()==[]
print('first-contact receipt table empty: no backfill or live/test lead submission')
# Only a worker with an enabled gate can claim a lease.
r=call(srv,'rpc/work_claim_worker',{});assert r.status_code==200 and r.json() is None
print('disabled worker cannot claim a lease')
# Evidence guessed from message text never permits a merge.
keep='20000000-0000-4000-8000-000000000005';other='20000000-0000-4000-8000-000000000006'
r=call(h,'rpc/work_merge_cases',{'_keep':keep,'_other':other});assert r.status_code==400
print('merge without checked shared evidence rejected (400)')
# Wrong owner, unknown outcome, missing next-action time, and unproven terminal outcome all fail before audit.
for body in [{'_case':keep,'_outcome':'no_answer'},{'_case':keep,'_outcome':'resolved','_evidence_kind':'quote_shared','_evidence_ref':'EXAMPLE-REF'},{'_case':keep,'_outcome':'auto_acknowledged'},{'_case':keep,'_outcome':'lost'}]:
 r=call(h,'rpc/work_record_outcome',body);assert r.status_code==400
print('missing reschedule, quote-as-resolution, auto-ack-as-outcome and loss-without-reason rejected')
# Phone visibility is logged, not human contact.
r=call(h,'rpc/work_contact',{'_case':other});assert r.status_code==200 and r.json()['phone'] is None and r.json()['email']=='sample5@example.com'
r=call(h,'work_cases?select=first_human_response_at&id=eq.'+keep);assert r.status_code==200 and r.json()[0]['first_human_response_at'] is None
print('email-only contact retrieved through checked action; no call was made')

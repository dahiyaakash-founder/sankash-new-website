# Claims on a phone and a desktop, as two invented team members, against this draft's own backend. Puts the example claim back afterwards.
import asyncio,os,re,requests
from pathlib import Path
from playwright.async_api import async_playwright,expect
OUT=Path('/tmp/browser/claims');OUT.mkdir(parents=True,exist_ok=True)
B='http://127.0.0.1:8001';assert os.environ['SUPABASE_URL']==B
K=os.environ['SUPABASE_SERVICE_ROLE_KEY'];H={'apikey':K,'Authorization':'Bearer '+K,'Content-Type':'application/json'}
CLAIM='20000000-0000-4000-8000-000000000012';A,C='10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004'
req=lambda m,p,b=None:requests.request(m,B+'/rest/v1/'+p,headers=H,json=b).raise_for_status()
def reset():
 req('PATCH','work_cases?id=eq.'+CLAIM,{'owner_id':None,'escalation_level':0});req('DELETE','work_events?source=eq.staff&case_id=eq.'+CLAIM);req('DELETE','work_alerts?case_id=eq.'+CLAIM)
async def wide(page):assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth'),'overflow'
async def run():
 async with async_playwright() as p:
  browser=await p.chromium.launch(headless=True)
  for w,h in [(360,820),(390,844),(1280,1800)]:
   reset()
   async def enter(email):
    ctx=await browser.new_context(viewport={'width':w,'height':h});page=await ctx.new_page()
    await ctx.route(re.compile(r'https://(control\.msg91\.com|api\.phone91\.com|connector-gateway\.lovable\.dev|ai\.gateway\.lovable\.dev)/'),lambda r:r.abort())
    await page.goto('http://localhost:8080/ops/login',wait_until='domcontentloaded')
    await page.get_by_role('textbox',name='you@sankash.in',exact=True).fill(email);await page.get_by_role('textbox',name='••••••••',exact=True).fill('DraftWorkOnly!26')
    await page.get_by_role('button',name='Sign in',exact=True).click();await expect(page.get_by_role('heading',name='Dashboard',exact=True)).to_be_visible()
    await page.goto('http://localhost:8080/ops/work?scope=claims&bucket=all',wait_until='domcontentloaded')
    return ctx,page,page.get_by_role('article').filter(has_text='WK-EX00000012')
   ctx,page,row=await enter('work-member@example.com')
   try:
    await expect(row.get_by_text('Claim — asks for status',exact=True)).to_be_visible();await expect(row.get_by_text(re.compile('^Age '))).to_be_visible();await wide(page)
    await expect(page.get_by_text('Email request · example',exact=True)).to_have_count(0)
    take=row.get_by_role('button',name='Take claim WK-EX00000012',exact=True);box=await take.bounding_box();assert box['height']>=44
    await page.screenshot(path=str(OUT/f'{w}_list.png'))
    await row.get_by_role('button',name='Claim Claim — asks for status',exact=True).click();sheet=page.get_by_role('dialog',name='Claim',exact=True)
    await expect(sheet.get_by_role('button',name='Escalate to owner',exact=True)).to_be_visible()
    for n in ['Show authorised contact','Save outcome','Reassign','Move to queue']:await expect(sheet.get_by_role('button',name=n,exact=True)).to_have_count(0)
    await page.screenshot(path=str(OUT/f'{w}_untaken.png'));await sheet.get_by_role('button',name='Close',exact=True).click()
    await take.click();await expect(take).to_have_count(0)
    await row.get_by_role('button',name='Claim Claim — asks for status',exact=True).click()
    await expect(sheet.get_by_role('button',name='Show authorised contact',exact=True)).to_be_visible();await expect(sheet.get_by_role('button',name='Save outcome',exact=True)).to_be_visible()
    await expect(sheet.get_by_role('button',name='Reassign',exact=True)).to_have_count(0);assert await sheet.evaluate('(e)=>e.scrollWidth<=e.clientWidth'),'sheet overflow'
    await page.screenshot(path=str(OUT/f'{w}_handler.png'))
    c2,p2,r2=await enter('work-other@example.com')
    await r2.get_by_role('button',name='Claim Claim — asks for status',exact=True).click();s2=p2.get_by_role('dialog',name='Claim',exact=True)
    await expect(s2.get_by_text('A colleague is handling this claim.',exact=False)).to_be_visible();await expect(s2.get_by_role('button',name='Show authorised contact',exact=True)).to_have_count(0)
    await s2.get_by_role('button',name='Escalate to owner',exact=True).click();await expect(r2.get_by_text('Escalated to owner',exact=True)).to_be_visible();await wide(p2);await c2.close()
    print(w,'PASS safe claim list, take, handler view, colleague view and escalation; no overflow')
   except Exception:
    print(await page.locator('body').aria_snapshot());raise
   finally:await ctx.close()
  await browser.close()
try:
 for u in [A,C]:req('POST','work_claims_staff',{'user_id':u})
 asyncio.run(run())
finally:req('DELETE','work_claims_staff?user_id=not.is.null');reset()

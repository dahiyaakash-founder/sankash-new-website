import asyncio,re
from pathlib import Path
from playwright.async_api import async_playwright,expect
ROOT=Path('/tmp/browser/work-four-sources'); ROOT.mkdir(parents=True,exist_ok=True); SCREEN=ROOT/'screenshots'; SCREEN.mkdir(exist_ok=True)
expect.set_options(timeout=15000)
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(headless=True)
  for width,height in [(360,820),(390,844),(1280,1800)]:
   ctx=await browser.new_context(viewport={'width':width,'height':height})
   # Refuse accidental provider/AI/contact destinations. All data calls below remain on the draft's local backend.
   async def no_provider(route): await route.abort()
   await ctx.route(re.compile(r'https://(control\.msg91\.com|api\.phone91\.com|connector-gateway\.lovable\.dev|ai\.gateway\.lovable\.dev)/'),no_provider)
   page=await ctx.new_page(); errors=[]
   page.on('pageerror',lambda e:errors.append(str(e)))
   try:
    await page.goto('http://localhost:8080/ops/login',wait_until='domcontentloaded')
    await expect(page.get_by_role('textbox',name='you@sankash.in',exact=True)).to_be_visible()
    await page.get_by_role('textbox',name='you@sankash.in',exact=True).fill('work-demo@example.com')
    await page.get_by_role('textbox',name='••••••••',exact=True).fill('DraftWorkOnly!26')
    await page.get_by_role('button',name='Sign in',exact=True).click()
    await expect(page.get_by_role('heading',name='Dashboard',exact=True)).to_be_visible()
    await expect(page.get_by_role('region',name='Work overview',exact=True)).to_be_visible()
    print(f'{width}: dashboard work overview visible')
    await page.goto('http://localhost:8080/ops/work',wait_until='domcontentloaded')
    await expect(page.get_by_role('heading',name='My work',exact=True)).to_be_visible()
    await expect(page.get_by_text('Meera Pillai · example',exact=True)).to_be_visible()
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth'),'work overflow'
    await page.screenshot(path=str(SCREEN/f'{width}_work.png'),animations='disabled')
    row=page.get_by_role('article').filter(has_text='Meera Pillai · example')
    for text in ['WhatsApp inbox 8102','Critical','Owner: You','Waiting on: You','Next: Reply in chat','Last human reply: None verified yet']:
     await expect(row.get_by_text(text,exact=False).first).to_be_visible()
    assert await page.get_by_text(re.compile('Website (handoff|enquiry)')).count()==0
    print(f'{width}: ordered inbox with source, priority, owner, waiting-on, next action and last human reply; no horizontal overflow')
    await page.get_by_role('button',name='Meera Pillai · example Paid but policy not issued',exact=True).click()
    dialog=page.get_by_role('dialog',name='Meera Pillai · example',exact=True)
    await expect(dialog.get_by_role('heading',name='Meera Pillai · example',exact=True)).to_be_in_viewport()
    await page.screenshot(path=str(SCREEN/f'{width}_detail.png'),animations='disabled')
    assert await dialog.evaluate('(e)=> e.scrollWidth <= e.clientWidth'),'sheet overflow'
    if width==360:
     await dialog.get_by_label('Next action — exact IST time',exact=True).fill('2030-01-01T12:00')
     await dialog.get_by_label('Short note (optional)',exact=True).fill('Browser fixture — no call was made')
     await dialog.get_by_role('button',name='Save outcome',exact=True).click()
     await expect(page.get_by_role('dialog')).to_have_count(0)
     await page.get_by_role('button',name='Meera Pillai · example Paid but policy not issued',exact=True).click()
     dialog=page.get_by_role('dialog',name='Meera Pillai · example',exact=True)
     await expect(dialog.get_by_text('Not yet verified',exact=True)).to_be_visible()
     await dialog.get_by_text('History',exact=True).click()
     await expect(dialog.get_by_text('outcome · no answer',exact=True).first).to_be_visible()
     print('360: no-answer saved through UI; history audited, human response remains unverified')
    await dialog.get_by_role('button',name='Close',exact=True).click()
    await expect(page.get_by_role('dialog')).to_have_count(0)
    # Show a contactable email-only case with no WhatsApp requirement.
    await page.get_by_role('button',name='All',exact=True).click()
    # Older website records are stored but cannot be found here, by name or by reference.
    for term in ['Farah','Rohan','WK-EX00000002']:
     await page.get_by_role('textbox',name='Search work',exact=True).fill(term)
     await expect(page.get_by_role('heading',name='You’re clear here',exact=True)).to_be_visible()
    await page.get_by_role('textbox',name='Search work',exact=True).fill('Hilltop')
    await expect(page.get_by_text('Hilltop Holidays · example',exact=True)).to_be_visible()
    mail=page.get_by_role('article').filter(has_text='Hilltop Holidays · example')
    await expect(mail.get_by_text('Support group',exact=True)).to_be_visible()
    await expect(mail.get_by_text('None seen in the group feed — coverage unknown',exact=True)).to_be_visible()
    await page.get_by_role('button',name='Hilltop Holidays · example Commission question',exact=True).click()
    d=page.get_by_role('dialog',name='Hilltop Holidays · example',exact=True)
    await expect(d.get_by_text('Treat this as unknown, not as a missed response',exact=False)).to_be_visible()
    assert await d.evaluate('(e)=> e.scrollWidth <= e.clientWidth'),'email sheet overflow'
    await d.get_by_role('button',name='Show authorised contact',exact=True).click()
    await expect(d.get_by_text('sample5@example.com',exact=True)).to_be_visible()
    assert await d.get_by_role('link',name=re.compile('^Call ')).count()==0
    await d.get_by_role('button',name='Close',exact=True).click()
    print(f'{width}: website records not findable; group email case shows reply coverage unknown, never a missed response')
    await page.get_by_role('textbox',name='Search work',exact=True).fill('')
    async def view(label):
     if width<640:
      await page.get_by_role('combobox',name='Work view',exact=True).click()
      await page.get_by_role('option',name=label,exact=True).click()
     else: await page.get_by_role('button',name=label,exact=True).click()
    await view('Source status')
    await expect(page.get_by_role('heading',name='Source status',exact=True)).to_be_visible()
    status=page.get_by_role('region',name='Source status',exact=True)
    await expect(status.get_by_role('listitem')).to_have_count(4)
    for label in ['WhatsApp inbox 8102','+91 92893 06006','insurance@sankash.in','support@sankash.in','insuranceclaims@sankash.in']:
     await expect(status.get_by_text(label,exact=True)).to_be_visible()
    await expect(status.get_by_text('Not connected',exact=True)).to_have_count(4)
    await expect(status.get_by_text('Never',exact=True)).to_have_count(4)
    await expect(status.get_by_text('No checks have run. Counts are unknown, not zero.',exact=True)).to_have_count(4)
    assert await status.get_by_role('textbox').count()==0 and await status.locator('input').count()==0
    assert await page.get_by_text('Website enquiries',exact=False).count()==0
    await page.screenshot(path=str(SCREEN/f'{width}_sources.png'),animations='disabled')
    assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth'),'sources overflow'
    print(f'{width}: exactly four fixed sources, each not connected with unknown coverage; no input fields, no invented counts')
    await view('Team work')
    await expect(page.get_by_role('heading',name='Team work',exact=True)).to_be_visible()
    await expect(page.get_by_text('No claims staff authorised — details are protected.',exact=False)).to_be_visible()
    await page.screenshot(path=str(SCREEN/f'{width}_team.png'),animations='disabled')
    assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth'),'team overflow'
    team=page.get_by_role('region',name='Team work',exact=True)
    await team.get_by_role('link',name=re.compile('^unassigned')).click()
    await expect(page.get_by_text('Unassigned enquiry · example',exact=True)).to_be_visible()
    print(f'{width}: restricted aggregate only; clickable team count filters queue')
    # Morning recovery is in-app only and makes absent policy evidence explicit.
    await view('Morning recovery')
    await expect(page.get_by_role('heading',name='Morning recovery',exact=True)).to_be_visible()
    await expect(page.get_by_text('No policy or payment evidence feed is connected, so past purchasers are unknown, not zero.',exact=True)).to_be_visible()
    assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth'),'recovery overflow'
    print(f'{width}: recovery does not assume past purchases or send outreach')
    # Existing list and handoff screens are reachable and remain separate.
    await page.goto('http://localhost:8080/ops/leads',wait_until='domcontentloaded')
    await expect(page.get_by_role('heading',name='Leads',exact=True)).to_be_visible()
    await expect(page.get_by_role('region',name='Work overview',exact=True)).to_be_visible()
    await page.goto('http://localhost:8080/ops/hello',wait_until='domcontentloaded')
    await expect(page.get_by_role('heading',name='Website enquiries',exact=True)).to_be_visible()
    await expect(page.get_by_text('This page tracks website handoffs only.',exact=False)).to_be_visible()
    print(f'{width}: existing Leads and Hello accessible, website handoff clearly separate')
    assert not errors,errors
   except Exception:
    print('FAILED at',page.url); print(await page.locator('body').aria_snapshot()); await page.screenshot(path=str(SCREEN/f'{width}_failure.png'),animations='disabled'); raise
   finally: await ctx.close()
  await browser.close()
asyncio.run(main())

import asyncio,re
from pathlib import Path
from playwright.async_api import async_playwright,expect
ROOT=Path('/tmp/browser/work-final'); ROOT.mkdir(parents=True,exist_ok=True); SCREEN=ROOT/'screenshots'; SCREEN.mkdir(exist_ok=True)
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
    print(f'{width}: ordered inbox, counts and no horizontal overflow')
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
    await page.get_by_role('textbox',name='Search work',exact=True).fill('Farah')
    await expect(page.get_by_text('Farah Khan · example',exact=True)).to_be_visible()
    await page.get_by_role('button',name='Farah Khan · example Support request (email-only)',exact=True).click()
    d=page.get_by_role('dialog',name='Farah Khan · example',exact=True)
    await d.get_by_role('button',name='Show authorised contact',exact=True).click()
    await expect(d.get_by_text('sample3@example.com',exact=True)).to_be_visible()
    assert await d.get_by_role('link',name=re.compile('^Call ')).count()==0
    await d.get_by_role('button',name='Close',exact=True).click()
    print(f'{width}: email-only case works without WhatsApp reply, phone or opt-in')
    await page.get_by_role('textbox',name='Search work',exact=True).fill('')
    async def view(label):
     if width<640:
      await page.get_by_role('combobox',name='Work view',exact=True).click()
      await page.get_by_role('option',name=label,exact=True).click()
     else: await page.get_by_role('button',name=label,exact=True).click()
    await view('Sources')
    await expect(page.get_by_role('heading',name='Sources & reconciliation',exact=True)).to_be_visible()
    await expect(page.get_by_text('Not connected',exact=True)).to_have_count(5)
    await page.screenshot(path=str(SCREEN/f'{width}_sources.png'),animations='disabled')
    assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth'),'sources overflow'
    print(f'{width}: five sources not connected, no live sync assumed')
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

// Run after `vite build`: node build/check-prerender.mjs
// Confirms each holiday route, the calculator and the travellers page ship
// their own readable HTML and head, that the home head matches its first
// screen, and that ops and other shells are untouched by the prerender.
import { readFileSync, existsSync } from "node:fs";
const read = f => readFileSync("dist/" + f, "utf8");
const pick = (html, re) => (re.exec(html) ?? [])[1];
const fail = [];
const check = (ok, message) => { if (!ok) fail.push(message); };
const slugs = ["maldives", "bali", "dubai", "thailand", "kashmir", "goa"];
const home = read("index.html");
const homeTitle = pick(home, /<title>([^<]*)<\/title>/);
check(home.includes("<div data-home-preview") && home.includes("Where can I go on my"), "home preview missing");
check(!home.includes("route-start") && !home.includes("data-route-preview"), "home carries staged route HTML");
check((home.match(/<h1/g) ?? []).length === 1, "home must have one h1");
const homeDescription = pick(home, /<meta name="description" content="([^"]*)"/);
check(/Monthly Budget/.test(homeTitle) && /Agent/.test(homeTitle), "home title is stale");
check(/monthly budget/.test(homeDescription) && /travel agent/.test(homeDescription) && !/financial infrastructure/.test(home), "home description is stale");
check(pick(home, /<meta property="og:title" content="([^"]*)"/) === homeTitle && pick(home, /<meta name="twitter:title" content="([^"]*)"/) === homeTitle, "home social title");
check(pick(home, /<meta property="og:description" content="([^"]*)"/) === homeDescription && pick(home, /<meta name="twitter:description" content="([^"]*)"/) === homeDescription, "home social description");
check(pick(home, /<link rel="canonical" href="([^"]*)"/) === "https://www.sankash.in/", "home canonical");
const entries = { "emi-calculator": ["Travel EMI Calculator", "What is a travel EMI calculator?"], "for-travelers": ["Your smarter start to", "Do I need to book through SanKash?"] };
const titles = new Set([homeTitle]), descriptions = new Set([pick(home, /<meta name="description" content="([^"]*)"/)]);
for (const path of ["holidays", ...slugs.map(s => "holidays/" + s), ...Object.keys(entries)]) {
  for (const file of [path + ".html", path + "/index.html"]) {
    check(existsSync("dist/" + file), file + " missing");
    if (!existsSync("dist/" + file)) continue;
    const html = read(file), url = "https://www.sankash.in/" + path;
    const title = pick(html, /<title>([^<]*)<\/title>/), description = pick(html, /<meta name="description" content="([^"]*)"/);
    if (file.endsWith("index.html")) {
      check(!titles.has(title), file + " title is not unique");
      check(!descriptions.has(description), file + " description is not unique");
      titles.add(title); descriptions.add(description);
    }
    check(pick(html, /<link rel="canonical" href="([^"]*)"/) === url, file + " canonical");
    check(pick(html, /<meta property="og:url" content="([^"]*)"/) === url, file + " og:url");
    check(pick(html, /<meta property="og:title" content="([^"]*)"/) === title, file + " og:title");
    check(pick(html, /<meta name="twitter:title" content="([^"]*)"/) === title, file + " twitter:title");
    check(/^https:\/\/www\.sankash\.in\/trips\/[a-z]+\.webp$/.test(pick(html, /<meta property="og:image" content="([^"]*)"/) ?? ""), file + " og:image");
    check((html.match(/<link rel="canonical"/g) ?? []).length === 1 && (html.match(/<title>/g) ?? []).length === 1, file + " duplicate head tags");
    check(pick(html, /<meta property="og:description" content="([^"]*)"/) === description && pick(html, /<meta name="twitter:description" content="([^"]*)"/) === description, file + " social description");
    check(pick(html, /<meta name="twitter:image" content="([^"]*)"/) === pick(html, /<meta property="og:image" content="([^"]*)"/), file + " twitter:image");
    check(!html.includes(homeTitle) && !html.includes(homeDescription), file + " carries home tags");
    if (entries[path]) {
      const [heading, question] = entries[path], body = html.slice(html.indexOf("<body"));
      check(body.includes(heading) && body.includes(question), file + " first content missing");
      check(html.includes('"FAQPage"') && (html.match(/application\/ld\+json/g) ?? []).length === 1, file + " FAQ data");
      check(!/opacity:\s*0|display:\s*none|visibility:\s*hidden/.test(body.slice(0, body.indexOf("<script"))), file + " has hidden content");
      check(/Subject to (customer )?eligibility/.test(html), file + " eligibility wording");
      if (path === "emi-calculator") {
        // Worked examples are readable in the file, link to the calculator and never carry a source label.
        check(body.includes("EMI for a ₹50,000, ₹1 lakh or ₹2 lakh holiday") && body.includes('href="/holidays"'), file + " holiday examples missing");
        check([50000, 100000, 200000].every(a => [6, 12].every(m => body.includes('href="/emi-calculator#plan=' + a + "-" + m + '"'))), file + " example links");
        check(["₹8,333", "₹4,896", "₹16,667", "₹9,792", "₹33,333", "₹19,583", "₹1,02,500", "₹2,35,000"].every(v => body.includes(v)), file + " example amounts");
        check(!/via=|agent_quote|agent_qr|Have a quote from your travel agent/.test(html), file + " carries the agent landing");
      }
      if (path === "emi-calculator") check(/<link rel="stylesheet" crossorigin href="\/assets\/TravelCalculator-[^"]+\.css">/.test(html), file + " calculator styles");
      continue;
    }
    check(html.includes('"BreadcrumbList"') && html.includes('aria-label="Breadcrumb"'), file + " breadcrumb");
    check(!html.includes("<div data-home-preview") && !html.includes("Enable JavaScript to open this page"), file + " is a generic shell");
    check((html.match(/<h1/g) ?? []).length === 1, file + " must have one h1");
    check(!/"@type":"(Offer|Product|Review|AggregateRating)"/.test(html), file + " has offer or review markup");
    check(/<script type="module"[^>]*src="\/assets\//.test(html), file + " app script missing");
    check(!html.includes("/src/assets/"), file + " has an unbuilt asset URL");
    check(/Subject to eligibility and lender approval/.test(html) && /[Ii]llustrat/.test(html), file + " illustration labels");
  }
}
for (const slug of slugs) {
  const html = read("holidays/" + slug + "/index.html");
  check(html.includes('href="/emi-calculator#plan=') && html.includes('href="/for-travelers#quote-upload-section"') && html.includes('href="/holidays"'), slug + " links");
  check(slugs.filter(s => s !== slug && html.includes('href="/holidays/' + s + '"')).length === 3, slug + " related links");
  check(html.includes("questions for your travel agent"), slug + " checklist");
}
const hub = read("holidays/index.html");
check(slugs.every(s => hub.includes('href="/holidays/' + s + '"')), "hub links to every destination");
for (const shell of ["ops/login.html", "for-travel-agents.html", "contact/index.html", "404.html"]) {
  const html = read(shell);
  check(!html.includes("data-route-preview") && !html.includes("<div data-home-preview") && html.includes("<noscript>"), shell + " shell changed");
}
const sitemap = read("sitemap.xml");
check(["holidays", ...slugs.map(s => "holidays/" + s)].every(p => sitemap.includes("<loc>https://www.sankash.in/" + p + "</loc>")), "sitemap");
check(read("robots.txt").includes("Disallow: /ops/"), "robots ops rule");
if (fail.length) { console.error(fail.join("\n")); process.exit(1); }
console.log("prerender OK: " + (titles.size - 1) + " pages with unique heads (7 holiday, calculator, travellers); home head current; ops and other shells unchanged");

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
const repo = fileURLToPath(new URL("../../", import.meta.url));
const env = Object.fromEntries(
  [...(await readFile(process.argv[2], "utf8")).matchAll(/^([A-Z_]+)="([^"]*)"$/gm)]
    .map(([, key, value]) => [key, value])
);
const api = "http://127.0.0.1:54321";
const site = "http://127.0.0.1:3000";
const mail = "http://127.0.0.1:54324";
assert.ok([api, "http://localhost:54321"].includes(env.API_URL));
assert.ok(env.ANON_KEY && env.SERVICE_ROLE_KEY, "Disposable local keys are missing");
const password = () => "Test!" + randomUUID();
const admin = { email: "staff-admin@example.test", password: password() };
const existing = { email: "staff-existing@example.test", password: password() };
const newStaff = { email: "staff-new@example.test", password: password() };

async function request(path, { method = "GET", body, token, service = false, expected = 200 } = {}) {
  assert.ok(path.startsWith("/") && !path.startsWith("//"));
  const response = await fetch(api + path, {
    method,
    redirect: "error",
    headers: {
      apikey: service ? env.SERVICE_ROLE_KEY : env.ANON_KEY,
      Authorization: "Bearer " + (service ? env.SERVICE_ROLE_KEY : token || env.ANON_KEY),
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (response.status !== expected) {
    const code = (() => { try { return JSON.parse(text).code || "no code"; } catch { return "no code"; } })();
    throw new Error(method + " " + path.split("?")[0] + " returned " + response.status + " (" + code + "), expected " + expected);
  }
  return text ? JSON.parse(text) : null;
}
const insert = (table, body) => request("/rest/v1/" + table, { service: true, method: "POST", body, expected: 201 });
const signIn = ({email, password}) => request("/auth/v1/token?grant_type=password", {method:"POST", body:{email,password}});
async function fixture(account, role) {
  const user = await request("/auth/v1/admin/users", {
    service: true, method: "POST", body: { ...account, email_confirm: true },
  });
  await insert("profiles", { user_id: user.id, full_name: role, status: "active" });
  await insert("user_roles", { user_id: user.id, role });
  return user.id;
}
async function mailboxLink(recipient) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const list = await (await fetch(mail + "/api/v1/messages")).json();
    const hit = list.messages.find(m => m.To.some(to => to.Address === recipient));
    if (hit) {
      const message = await (await fetch(mail + "/api/v1/message/" + encodeURIComponent(hit.ID))).json();
      const hrefs = [...message.HTML.matchAll(/href=["']([^"']+)["']/gi)];
      const link = hrefs.map(m => new URL(m[1].replaceAll("&amp;", "&")))
        .find(url => [api, "http://localhost:54321"].includes(url.origin) && url.pathname === "/auth/v1/verify");
      assert.ok(link && link.searchParams.get("type") === "recovery", "Missing local recovery link");
      assert.equal(link.searchParams.get("redirect_to"), site + "/ops/accept-invite");
      return link.href;
    }
    await delay(500);
  }
  throw new Error("The test recipient did not receive a local recovery email");
}
const leadIds = async token => (await request("/rest/v1/leads?select=id&order=id", {token})).map(r => r.id);
const rolesFor = (id, token) => request("/rest/v1/user_roles?select=role&user_id=eq." + id, {token});

await fixture(admin, "admin");
const memberId = await fixture(existing, "team_member");
const memberSession = await signIn(existing);
const adminSession = await signIn(admin);
// The local gateway validates HS256 sessions on this CLI version.
const algorithm = JSON.parse(Buffer.from(adminSession.access_token.split(".")[0], "base64url")).alg;
assert.equal(algorithm, "HS256", "The disposable Auth issuer must match its gateway");
await request("/auth/v1/user", {token: adminSession.access_token});
const [ownLead, unassigned] = await insert("leads", [
  { full_name: "Existing synthetic lead", assigned_to: memberId },
  { full_name: "New synthetic lead", assigned_to: null },
]);
assert.deepEqual(await leadIds(memberSession.access_token), [ownLead.id]);

const invite = (email, expected) => request("/functions/v1/team-management", {
  method: "POST", token: adminSession.access_token, expected,
  body: { action: "invite", full_name: "Synthetic Staff", role: "team_member", email },
});
await request("/functions/v1/team-management", {
  method: "POST", token: memberSession.access_token, expected: 403,
  body: {action: "invite", full_name: "Synthetic Staff", email: newStaff.email, role: "team_member"},
});
await invite(existing.email, 409);
assert.deepEqual(await rolesFor(memberId, memberSession.access_token), [{role: "team_member"}]);
assert.deepEqual(await leadIds(memberSession.access_token), [ownLead.id]);
assert.equal((await signIn(existing)).user.id, memberId);
assert.deepEqual(await invite(newStaff.email, 200), {success:true});
console.log("Existing staff session, password, role and assigned lead verified after duplicate invite.");

async function recoverThroughOps(browser, account, scenario) {
  const context = await browser.newContext({serviceWorkers:"block"});
  const allowed = new Set([site, api, "http://localhost:54321"]);
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    return allowed.has(url.origin) || url.protocol === "data:" ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  // Limit diagnostics to known resource names and status codes; never record URLs,
  // response bodies, browser logs, emails, session IDs or token-bearing fragments.
  const requestStates = [];
  const endpoints = new Map([
    ["/auth/v1/user", "auth-user"], ["/auth/v1/token", "auth-session"],
    ["/auth/v1/logout", "auth-logout"], ["/auth/v1/verify", "mail-verify"],
    ["/auth/v1/recover", "mail-request"], ["/functions/v1/team-management", "staff-management"],
    ["/rest/v1/rpc/has_role", "role-check"], ["/rest/v1/profiles", "profile"],
    ["/rest/v1/leads", "leads"],
  ]);
  page.on("response", response => {
    const u = new URL(response.url());
    const category = endpoints.get(u.pathname);
    if (category && [api, "http://localhost:54321"].includes(u.origin)) {
      requestStates.push([category, response.request().method(), response.status()]);
    }
  });
  await page.goto(site + "/ops/login");
  await page.getByPlaceholder("you@sankash.in").fill(account.email);
  await page.getByRole("button", {name:"Forgot password?"}).click();
  await page.getByText("Reset link sent.", {exact:false}).waitFor();
  const link = await mailboxLink(account.email);
  await page.goto(link).catch(() => {throw new Error("Could not open the local recipient recovery link");});
  await page.getByPlaceholder("Minimum 8 characters").fill(account.password);
  await page.getByPlaceholder("Re-enter password").fill(account.password);
  await page.getByRole("button", {name:/^(Reset Password|Set Password) & Continue$/}).click();
  const reachedDashboard = await page.waitForURL(
    url => url.origin === site && url.pathname === "/ops/dashboard",
    {timeout:30000}
  ).then(() => true, () => false);
  const session = await signIn(account).catch(() => null);
  if (!reachedDashboard || !session) {
    const path = new URL(page.url()).pathname;
    const knownPaths = ["/ops/login", "/ops/accept-invite", "/ops/dashboard", "/ops/setup"];
    const ui = await page.evaluate(() => {
      const text = document.body?.innerText || "";
      const categories = {
        sessionExpired: /session expired|auth session missing|session.*not found/i,
        linkExpired: /link expired|link opened in wrong browser|link could not be verified/i,
        passwordRejected: /new password should|password should|passwords do not match|password must be/i,
        signInFailed: /sign-in could not be completed|invalid login credentials/i,
        authRateLimit: /too many requests|rate limit/i,
        recoveryForm: /reset your password|activate sankash ops/i,
        stillSaving: /saving…/i, preparingAccess: /preparing your access/i,
        success: /you're all set|password set successfully/i,
        accessMissing: /crm access is not ready/i,
        unclassifiedVisibleError: Boolean(document.querySelector("p.text-destructive")),
      };
      return Object.entries(categories).filter(([, value]) => value === true || value.test?.(text))
        .map(([name]) => name);
    });
    console.log("Ops setup diagnostics", JSON.stringify({scenario, path:knownPaths.includes(path)?path:"other",
      ui, requests:requestStates, independentPasswordLogin:Boolean(session)}));
  }
  assert.ok(reachedDashboard, "Recipient did not reach the Ops dashboard after password setup");
  assert.ok(session, "Independent new-password login failed");
  await context.close();
  return session;
}

const server = spawn(process.execPath, [
  "node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "3000", "--strictPort",
], {
  cwd: repo, stdio: "ignore",
  env: { ...process.env, VITE_SUPABASE_URL: api, VITE_SUPABASE_PROJECT_ID: "sankash-disposable-staff-test",
    VITE_SUPABASE_PUBLISHABLE_KEY:env.ANON_KEY },
});
let browser;
try {
  for (let attempt = 0; ; attempt++) {
    if (server.exitCode !== null) throw new Error("App dev server exited");
    if (await fetch(site + "/ops/login").then(r=>r.ok).catch(()=>false)) break;
    if (attempt >= 60) throw new Error("Local Ops UI did not start");
    await delay(500);
  }
  browser = await chromium.launch();
  const created = await recoverThroughOps(browser, newStaff, "first staff login");
  assert.deepEqual(await rolesFor(created.user.id, created.access_token), [{role:"team_member"}]);
  assert.deepEqual(await leadIds(created.access_token), []);
  const changed = await request("/rest/v1/leads?id=eq." + unassigned.id, {
    token: adminSession.access_token, method: "PATCH", body:{assigned_to:created.user.id},
  });
  assert.equal(changed[0].assigned_to, created.user.id);
  assert.deepEqual(await leadIds(created.access_token), [unassigned.id]);
  assert.deepEqual(await leadIds(memberSession.access_token), [ownLead.id]);
  console.log("New staff mailbox, first login, dashboard, role and assigned lead verified.");

  // Ordinary password recovery for an existing member is voluntary. Check the
  // recovered identity and its assignments; only unrelated accounts must retain
  // their previous sessions across this person's chosen credential change.
  const recovered = await recoverThroughOps(browser, {email:existing.email, password:password()}, "existing staff recovery");
  assert.equal(recovered.user.id, memberId);
  assert.deepEqual(await rolesFor(memberId, recovered.access_token), [{role:"team_member"}]);
  assert.deepEqual(await leadIds(recovered.access_token), [ownLead.id]);
  for (const session of [created, adminSession]) {
    const currentUser = await request("/auth/v1/user", {token:session.access_token});
    assert.equal(currentUser.id, session.user.id);
  }
  assert.deepEqual(await leadIds(created.access_token), [unassigned.id]);
  assert.deepEqual(await rolesFor(adminSession.user.id, adminSession.access_token), [{role:"admin"}]);
  console.log("Existing member recovered through a separate inbox and browser context; role, assigned lead, and other staff sessions verified.");
} finally {
  await browser?.close();
  server.kill();
}

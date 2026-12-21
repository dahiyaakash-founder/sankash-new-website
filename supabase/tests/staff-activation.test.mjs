// Exercise the actual Edge handler with an isolated identity store and no network.
import { registerHooks } from "node:module";
import assert from "node:assert/strict";
import { test, beforeEach } from "node:test";

let handler, actor, target, mutations, failAuth;
beforeEach(() => {
  actor = { id: "me", status: "active", role: "team_member" };
  target = { id: "colleague", status: "disabled", role: "team_member" };
  mutations = [];
  failAuth = false;
});
globalThis.Deno = {
  env: { get: () => "fixture" },
  serve: fn => { handler = fn; },
};
globalThis.staffFixture = () => ({
  auth: {
    getUser: async () => ({ data: { user: actor } }),
    admin: { updateUserById: async (id, data) => {
      mutations.push(["auth", id, data.ban_duration]);
      return { error: failAuth ? new Error("offline") : null };
    } },
  },
  rpc: async (name, args) => {
    const user = args._user_id === actor.id ? actor : target;
    return { data: name === "is_ops_member" ? !!user.role : user.role === args._role };
  },
  from(table) {
    assert.equal(table, "profiles");
    const where = {};
    let update;
    return {
      select() { return this; },
      eq(k, v) { where[k] = v; return this; },
      update(v) { update = v; return this; },
      maybeSingle() {
        const profile = [actor, target].find(u => u.id === where.user_id);
        if (!profile || (where.status && where.status !== profile.status)) return { data: null };
        if (update) {
          mutations.push(["profile", profile.id, update.status]);
          profile.status = update.status;
        }
        return { data: { user_id: profile.id, status: profile.status } };
      },
    };
  },
});
const hooks = registerHooks({
  resolve(s, c, next) {
    if (s.startsWith("https://esm.sh/@supabase/")) return {
      shortCircuit: true, url: "data:text/javascript,export const createClient=globalThis.staffFixture",
    };
    return next(s, c);
  },
});
await import("../functions/team-management/index.ts");
hooks.deregister();

function request(action, user_id = target.id) {
  return handler(new Request("https://example.invalid", {
    method: "POST", headers: { authorization: "Bearer example" }, body: JSON.stringify({ action, user_id }),
  }));
}

test("disabled, anonymous, missing and banned callers cannot change access", async () => {
  for (const props of [{status: "disabled"}, {status: null}, {is_anonymous:true},
    {banned_until:"2099-01-01T00:00:00Z"}]) {
    actor = { id: "me", status:"active", role:"admin", ...props };
    for (const action of ["activate", "reactivate", "invite", "disable", "update_role"]) {
      assert.ok([401,403].includes((await request(action)).status));
    }
  }
  assert.deepEqual(mutations, []);
});

test("password setup confirms existing access without changing the profile", async () => {
  assert.equal((await request("activate")).status, 200);
  assert.equal((await request("reactivate")).status, 403);
  actor.role = null;
  assert.equal((await request("activate")).status, 403);
  assert.deepEqual(mutations, []);
});

test("only an active admin can restore a disabled colleague and cannot change self or a super admin", async () => {
  actor.role = "admin";
  assert.equal((await request("reactivate", actor.id)).status, 403);
  target.role = "super_admin";
  assert.equal((await request("reactivate")).status, 403);
  target.role = "team_member";
  assert.equal((await request("reactivate")).status, 200);
  assert.deepEqual(mutations, [["auth","colleague","none"], ["profile","colleague","active"]]);
  assert.equal((await request("disable")).status, 200);
  assert.equal(target.status, "disabled");
});

test("Auth failure cannot report a successful restoration", async () => {
  actor.role = "super_admin";
  failAuth = true;
  assert.equal((await request("reactivate")).status, 503);
  assert.equal(target.status, "disabled");
});

// Run with node --test supabase/tests/first-admin-retirement.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

function lastProvisioningDefinition(directory) {
  const folder = new URL(directory, import.meta.url);
  const statements = readdirSync(folder).filter(name => name.endsWith(".sql")).sort()
    .map(name => readFileSync(new URL(name, folder), "utf8")).join("\n");
  const start = statements.toLowerCase().lastIndexOf("create or replace function public.bootstrap_first_admin(");
  assert.notEqual(start, -1);
  const relevant = statements.slice(start);
  const sql = relevant.match(/^CREATE OR REPLACE FUNCTION public\.bootstrap_first_admin\([\s\S]*?\$\$;|^(?:GRANT|REVOKE) [^;]*bootstrap_first_admin\(uuid\)[^;]*;/gmi);
  assert.ok(sql);
  return sql.join("\n");
}

test("both database installation paths retire first-admin setup", () => {
  const legacy = lastProvisioningDefinition("../migrations/");
  const current = lastProvisioningDefinition("../../drizzle/migrations/");
  assert.equal(legacy, current);
  assert.match(current, /SECURITY INVOKER/i);
  assert.match(current, /AS \$\$\s*SELECT false;\s*\$\$;/i);
  assert.match(current, /REVOKE ALL ON FUNCTION public\.bootstrap_first_admin\(uuid\) FROM PUBLIC, anon, authenticated;/i);
  assert.deepEqual(current.match(/^GRANT .*bootstrap_first_admin.*$/gmi), [
    "GRANT EXECUTE ON FUNCTION public.bootstrap_first_admin(uuid) TO service_role;",
  ]);
});

test("no intermediate Supabase restore step enables self-provisioning", () => {
  const folder = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(folder).filter(x => x.endsWith(".sql"))) {
    const sql = readFileSync(new URL(file, folder), "utf8");
    const definitions = sql.match(/CREATE OR REPLACE FUNCTION public\.bootstrap_first_admin\([\s\S]*?\$\$;/gi) ?? [];
    for (const definition of definitions) {
      assert.match(definition, /SECURITY INVOKER/i, file);
      assert.match(definition, /AS \$\$\s*SELECT false;\s*\$\$;/i, file);
      assert.match(sql, /REVOKE ALL ON FUNCTION public\.bootstrap_first_admin\(uuid\) FROM PUBLIC, anon, authenticated;/i, file);
    }
  }
});

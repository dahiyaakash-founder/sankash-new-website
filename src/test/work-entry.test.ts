import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authenticateCronRequest } from "../../supabase/functions/_shared/cron-auth";
import { workEntry } from "../../supabase/functions/_shared/work/entry";

// The generated check runs on the server, so the app's type check has to be told about this one name.
declare global { const Deno: { env: { get(name: string): string | undefined } }; }

const JOB = { trigger: "schedule" };
let secret: string | undefined;
const owner = vi.fn(), run = vi.fn(), background = vi.fn();
const call = (body: unknown, authorization?: string) => workEntry(
  new Request("https://example.test/ops-work-sync", { method: "POST", body: JSON.stringify(body), headers: authorization ? { Authorization: authorization } : {} }),
  { scheduler: authenticateCronRequest, owner, run, background });

beforeEach(() => {
  secret = "invented-job-credential";
  vi.stubGlobal("Deno", { env: { get: (name: string) => name === "LOVABLE_CRON_SECRET" ? secret : undefined } });
  background.mockReset(); owner.mockReset().mockResolvedValue(200); run.mockReset().mockResolvedValue({ result: "checked" });
});
afterEach(() => vi.unstubAllGlobals());

describe("who may start a sync", () => {
  it("runs once for the job credential without the owner check", async () => {
    expect(await call(JOB, `Bearer ${secret}`)).toEqual({ status: 202, body: { result: "accepted" } });
    expect(background).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledOnce(); expect(owner).not.toHaveBeenCalled();
  });
  it("answers the job before the run ends, claims nothing about it, and survives a failed run", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let fail = (_: Error) => {}; run.mockReturnValue(new Promise((_, no) => { fail = no; }));
    expect(await call(JOB, `Bearer ${secret}`)).toEqual({ status: 202, body: { result: "accepted" } });
    fail(new Error("private detail")); await expect(background.mock.calls[0][0]).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledExactlyOnceWith("ops_sync_run_failed");
  });
  it("refuses a missing or wrong job credential and never falls back to the owner", async () => {
    expect((await call(JOB)).status).toBe(401);
    expect((await call(JOB, "Bearer owner-session")).status).toBe(401);
    expect(owner).not.toHaveBeenCalled(); expect(run).not.toHaveBeenCalled();
  });
  it("refuses the job when the platform credential is not set", async () => {
    secret = undefined;
    expect((await call(JOB, "Bearer anything")).status).toBe(500);
    expect(owner).not.toHaveBeenCalled(); expect(run).not.toHaveBeenCalled();
  });
  it("keeps Sync now for the verified owner", async () => {
    expect(await call({}, "Bearer owner-session")).toEqual({ status: 200, body: { result: "checked" } }); // the real result, waited for
    expect(background).not.toHaveBeenCalled();
    expect(owner).toHaveBeenCalledExactlyOnceWith("Bearer owner-session"); expect(run).toHaveBeenCalledOnce();
  });
  it.each([401, 403])("refuses anyone else on the owner path (%i), including the job credential", async (status) => {
    owner.mockResolvedValue(status);
    expect((await call({}, `Bearer ${secret}`)).status).toBe(status);
    expect(run).not.toHaveBeenCalled();
  });
  it("refuses any other request body before either check", async () => {
    for (const body of [{ trigger: "owner" }, { ...JOB, source: "x" }, [], null]) expect((await call(body, `Bearer ${secret}`)).status).toBe(400);
    expect(owner).not.toHaveBeenCalled(); expect(run).not.toHaveBeenCalled();
  });
});

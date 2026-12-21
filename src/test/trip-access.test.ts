import { describe, expect, it, vi } from "vitest";
import { authorizeTrip, internalRequest, type TripAction } from "../../supabase/functions/_shared/trip-access";
import { selectTripFiles } from "../../supabase/functions/_shared/trip-files";
import { saveReviewSession, withReviewSession } from "@/lib/trip-review-session";

const first = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const second = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const token = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const guest = { lead_id: first, review_token: token };
const authority = {
  internal: false,
  resolveGuest: async (id: string, proof: string, action: TripAction) =>
    id === first && proof === token && action !== "outcome" && action !== "enrich" ? first : null,
  visibleStaffLead: async (_: string): Promise<string | null> => null,
};

describe("trip permissions", () => {
  it.each(["analyze", "contact", "refresh"] as const)("binds guest %s to an issued receipt", async action => {
    expect(await authorizeTrip(guest, action, authority)).toEqual({ kind: "guest", leadId: first });
    for (const body of [{ lead_id: first }, { ...guest, lead_id: second }, { ...guest, review_token: second }, { lead_id: [first] }]) {
      expect(await authorizeTrip(body, action, authority)).toBeNull();
    }
    const expired = { ...authority, resolveGuest: async () => null };
    expect(await authorizeTrip(guest, action, expired)).toBeNull();
  });

  it("requires a staff-scoped result for the same lead, even on an authenticated session", async () => {
    const staff = { ...authority, visibleStaffLead: async () => first };
    for (const action of ["outcome", "analyze", "refresh"] as const) {
      expect(await authorizeTrip({ lead_id: first }, action, staff)).toEqual({ kind: "staff", leadId: first });
      expect(await authorizeTrip({ lead_id: second }, action, staff)).toBeNull();
      expect(await authorizeTrip({ lead_id: first, role: "admin" }, action, authority)).toBeNull();
    }
    expect(await authorizeTrip({ lead_id: first }, "enrich", staff)).toBeNull();
    expect(await authorizeTrip({ lead_id: first }, "contact", staff)).toBeNull();
  });

  it("never turns an invalid or unprivileged request into a batch", async () => {
    const internal = { ...authority, internal: true };
    for (const action of ["refresh", "outcome", "enrich"] as const) {
      expect(await authorizeTrip({}, action, authority)).toBeNull();
      expect(await authorizeTrip({}, action, internal)).toEqual({ kind: "queue", leadId: null });
      expect(await authorizeTrip({ lead_id: first }, action, internal)).toEqual({ kind: "service", leadId: first });
      for (const broken of [null, [], "", { lead_id: "" }, { lead_id: null }]) {
        expect(await authorizeTrip(broken, action, internal)).toBeNull();
      }
    }
    const overlyBroad = { ...authority, resolveGuest: async () => first };
    for (const action of ["outcome", "enrich"] as const) {
      expect(await authorizeTrip(guest, action, overlyBroad)).toBeNull();
    }
    const request = new Request("https://example.invalid", { headers: { authorization: "Bearer fake-worker" } });
    expect(internalRequest(request, undefined)).toBe(false);
    expect(internalRequest(request, "another")).toBe(false);
    expect(internalRequest(request, "fake-worker")).toBe(true);
  });

  it("keeps guest credentials out of unrelated requests and drops expired receipts", () => {
    vi.useFakeTimers();
    try {
      const request = { lead_id: first };
      saveReviewSession(first, token);
      expect(withReviewSession(request)).toEqual(guest);
      expect(request).toEqual({ lead_id: first });
      expect(withReviewSession({ lead_id: second })).toEqual({ lead_id: second });
      vi.advanceTimersByTime(2 * 60 * 60 * 1000);
      expect(withReviewSession(request)).toEqual(request);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("file selection for one verified trip", () => {
  const origin = "https://storage.example.invalid";
  const prefix = origin + "/storage/v1/object/public/";
  const attachments = ["inbound.pdf", "return.png"].map((file, i) => ({
    id: i ? second : first, storage_path: first + "/" + file,
  }));
  const files = attachments.map(file => ({
    file_name: file.storage_path.split("/")[1], file_url: prefix + "lead-attachments/" + file.storage_path,
  }));
  const quote = prefix + "quote-files/customer.pdf";
  it("retains the full two-file itinerary and supports the linked quote fallback", () => {
    expect(selectTripFiles(origin, first, files, attachments, null)?.map(f => f.path))
      .toEqual(attachments.map(a => a.storage_path));
    expect(selectTripFiles(origin, first, [{ file_name: "a.pdf", file_url: quote }], attachments, quote))
      .toEqual([{ bucket: "quote-files", path: "customer.pdf", name: "a.pdf" }]);
  });
  it("looks up private files by registered ID and refuses an unverified quote", () => {
    const request = [{ file_name: "ticket.png", file_url: "attachment:" + second }];
    expect(selectTripFiles(origin, first, request, attachments, null)?.[0].path).toBe(attachments[1].storage_path);
    expect(selectTripFiles(origin, first, request, [attachments[0]], null)).toBeNull();
    expect(selectTripFiles(origin, first, request, attachments, null, first)).toBeNull();
    expect(selectTripFiles(origin, first, [{file_name:"a.pdf", file_url:"quote:old.pdf"}], [], null)).toBeNull();
  });
  it("rejects mixed-lead, unrelated, unregistered, repeated or off-site inputs before reading any file", () => {
    expect(selectTripFiles(origin, second, files, attachments, null)).toBeNull();
    expect(selectTripFiles(origin, first, files, [], null)).toBeNull();
    expect(selectTripFiles(origin, first, [files[1]], attachments, null, first)).toBeNull();
    expect(selectTripFiles(origin, first, [files[0], files[0]], attachments, null)).toBeNull();
    for (const url of ["https://other.example.invalid/file.pdf", quote, files[0].file_url + "?v=1", prefix + "quote-files/../file.pdf"]) {
      expect(selectTripFiles(origin, first, [files[1], { ...files[0], file_url: url }], attachments, null)).toBeNull();
    }
  });
});

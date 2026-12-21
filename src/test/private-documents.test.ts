import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { quotePath } from "../../supabase/functions/_shared/trip-files";
import { signStaffDocument, uploadLeadAttachment } from "@/lib/attachments-service";
import { saveReviewSession } from "@/lib/trip-review-session";

const mocks = vi.hoisted(() => ({
  sign: vi.fn(), upload: vi.fn(), rpc: vi.fn(), insert: vi.fn(), bucket: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    storage: { from: (bucket: string) => {
      mocks.bucket(bucket);
      return { createSignedUrl: mocks.sign, upload: mocks.upload };
    } },
    rpc: mocks.rpc, from: () => ({ insert: mocks.insert }),
  },
}));

describe("private travel documents", () => {
  const project = "https://local.example.invalid";
  const original = project + "/storage/v1/object/public/quote-files/stay.pdf";
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("VITE_SUPABASE_URL", project);
    mocks.sign.mockResolvedValue({ data: { signedUrl: "ephemeral" } });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("signs the exact requested file on every action for only 60 seconds", async () => {
    const doc = { leadId: "trip-a", storagePath: "trip-a/ticket.png" };
    await signStaffDocument(doc);
    await signStaffDocument(doc, "ticket.png");
    expect(mocks.bucket).toHaveBeenCalledWith("lead-attachments");
    expect(mocks.sign.mock.calls).toEqual([
      [doc.storagePath, 60, undefined], [doc.storagePath, 60, { download: "ticket.png" }],
    ]);
  });

  it("accepts historical project references and current private quote identifiers", async () => {
    expect(quotePath(original, project)).toBe("stay.pdf");
    await signStaffDocument({ quoteRef: "quote:stay.pdf" });
    expect(mocks.bucket).toHaveBeenCalledWith("quote-files");
    expect(mocks.sign).toHaveBeenCalledWith("stay.pdf", 60, undefined);
  });

  it("uses a private key for the older storage hostname and rejects other projects", async () => {
    const old = original.replace(project, "https://getrckogktmhklqtsjmu.supabase.co");
    await signStaffDocument({ quoteRef: old });
    expect(mocks.sign).toHaveBeenCalledWith("stay.pdf", 60, undefined);
    expect(quotePath(original.replace(project, "https://other.supabase.co"), project)).toBeNull();
  });

  it("refuses foreign links and mismatched lead folders before signing", async () => {
    for (const ref of ["https://untrusted.invalid/stay.pdf", original + "?token=foo", "quote:../stay.pdf"]) {
      expect(quotePath(ref, project)).toBeNull();
    }
    await expect(signStaffDocument({leadId: "a", storagePath: "b/ticket.pdf"})).rejects.toThrow();
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it("surfaces access denial without falling back to a public URL", async () => {
    mocks.sign.mockResolvedValue({data:null, error:{message:"access denied"}});
    await expect(signStaffDocument({quoteRef: original})).rejects.toThrow("File unavailable");
  });

  it("uses a trip receipt for the upload and refuses an expired or missing guest session", async () => {
    const pdf = new File(["test"], "stay.pdf", {type:"application/pdf"});
    await expect(uploadLeadAttachment(pdf, "never-issued")).rejects.toThrow("expired");
    expect(mocks.upload).not.toHaveBeenCalled();
    mocks.upload.mockResolvedValue({error:null});
    mocks.rpc.mockImplementation(async (_, args) => ({data:args._id}));
    saveReviewSession("trip-b", "test-receipt");
    const file = await uploadLeadAttachment(pdf, "trip-b");
    expect(mocks.rpc).toHaveBeenCalledWith("register_trip_attachment", expect.objectContaining({
      _id:file.id, _lead_id:"trip-b", _storage_path:file.storage_path, _token:"test-receipt",
    }));
  });
});

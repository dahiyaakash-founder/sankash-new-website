import { useState } from "react";
import { Copy, Download, QrCode } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { trackEvent } from "@/lib/analytics";
import { AGENT_LINK, QR_DARK, QR_SIZE, downloadQr, qrPath } from "@/lib/agent-quote";

// A generic link and QR for any quote. Nothing opens or is sent on its own.
export default function AddEmiToQuote() {
  const [status, setStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(AGENT_LINK);
      setStatus("Link copied.");
      trackEvent("agent_quote_link", { source_type: "agent_quote", action: "copy_link" });
    } catch {
      setStatus("Copying isn't available here. Select the link above and copy it.");
    }
  }
  function download() {
    trackEvent("agent_quote_link", { source_type: "agent_qr", action: "download_qr" });
    try { downloadQr(); setStatus(""); }
    catch { setStatus("The image couldn't be prepared here. You can still copy the link."); }
  }
  return <Dialog onOpenChange={() => setStatus("")}>
    <DialogTrigger asChild>
      <Button type="button" variant="outline" size="lg" className="gap-2 w-full sm:w-auto">
        <QrCode size={18} aria-hidden="true" /> Add EMI to a quote
      </Button>
    </DialogTrigger>
    <DialogContent className="w-[calc(100vw-1.5rem)] max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl p-5 gap-4">
      <DialogHeader className="text-left">
        <DialogTitle className="font-heading">Add EMI to a quote</DialogTitle>
        <DialogDescription>
          Put this link or QR on any quote. Your customer checks the monthly cost on the SanKash calculator and keeps the booking with you, their own agent.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-2">
        <label htmlFor="agent-quote-link" className="text-xs font-semibold">Customer link</label>
        <textarea id="agent-quote-link" readOnly rows={2} value={AGENT_LINK} onFocus={e => e.currentTarget.select()}
          className="block w-full min-w-0 resize-none rounded-lg border bg-accent px-3 py-2 text-xs leading-5 break-all select-all" />
        <Button type="button" className="gap-2 w-full" onClick={copy}><Copy size={16} aria-hidden="true" /> Copy customer link</Button>
      </div>
      <div className="flex flex-col items-start gap-3 min-[420px]:flex-row min-[420px]:items-center min-[420px]:gap-4">
        <svg role="img" aria-label="QR code for the SanKash EMI calculator" data-testid="agent-qr" viewBox={"0 0 " + QR_SIZE + " " + QR_SIZE}
          shapeRendering="crispEdges" className="w-32 h-32 shrink-0 rounded-lg border">
          <rect width={QR_SIZE} height={QR_SIZE} fill="#ffffff" />
          <path d={qrPath()} fill={QR_DARK} />
        </svg>
        <div className="space-y-2 min-w-0">
          <p className="text-xs text-muted-foreground">For printed quotes. Opens the same calculator.</p>
          <Button type="button" variant="outline" size="sm" className="gap-2 max-w-full" onClick={download}>
            <Download size={15} aria-hidden="true" /> Download QR (PNG)
          </Button>
        </div>
      </div>
      <p role="status" className="text-xs text-primary-deep min-h-4">{status}</p>
      <p className="text-xs text-muted-foreground">
        The link and QR are the same for every quote. They carry no login, phone number, amount or agency details, and nothing is sent to your customer from here. EMI is subject to eligibility and lender approval.
      </p>
    </DialogContent>
  </Dialog>;
}

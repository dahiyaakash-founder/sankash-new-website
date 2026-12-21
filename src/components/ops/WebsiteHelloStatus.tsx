import { useEffect, useState } from "react";
import { MessageCircle, RefreshCw } from "lucide-react";
import { getHelloStatus, stopHello, type HelloStatus } from "@/lib/website-hello-ops";
import { Button } from "@/components/ui/button";

const names: Record<number, string> = {
  630635: "Jaya", 630640: "Shibani", 631180: "Ayushi", 630633: "Nanci",
};
const routes = { jaya: "Jaya", shibani: "Shibani", ayushi: "Ayushi", nanci: "Nanci" };
function explain(s: HelloStatus) {
  switch (s.state) {
    case "held": return "WhatsApp automation is off for this enquiry. Follow up directly.";
    case "manual": return s.reason === "no_opt_in" || s.reason === "no_phone"
      ? "No WhatsApp opt-in or eligible mobile. Use the requested contact method."
      : "Automatic acknowledgement skipped. Check the contact preference and follow up in Ops.";
    case "suppressed": return "WhatsApp is blocked for this number. Do not message.";
    case "queued": return "Waiting to send the acknowledgement.";
    case "sending": return "Submission in progress. Don’t send again.";
    case "waiting":
    case "checking": return "Waiting for a matching open chat. Follow up in Ops if needed.";
    case "existing": return s.agent_id
      ? "Existing owner retained. Coordinate with them before following up."
      : "There is an open chat. Check ownership in Hello.";
    case "assigned": return "Hello confirmed the owner at handoff.";
    default: return "Check Hello before following up. Do not resend automatically.";
  }
}

export default function WebsiteHelloStatus({ leadId, onLegacy }: { leadId: string; onLegacy?: (id: string) => void }) {
  const [status, setStatus] = useState<HelloStatus | null>(null);
  const [revision, setRevision] = useState(0);
  const [stopping, setStopping] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const { data, error } = await getHelloStatus(leadId);
        if (error) throw error;
        if (active) {
          setStatus(data);
          onLegacy?.(data ? "" : leadId);
          setProblem("");
        }
      } catch {
        if (active) setProblem("Unable to verify the WhatsApp status. Check Hello before contacting this person.");
      }
    }
    void load();
    return () => { active = false; };
  }, [leadId, revision, onLegacy]);

  async function stop() {
    if (!window.confirm("Record a WhatsApp opt-out for the number on this enquiry? Future automated website acknowledgements to it will stop.")) return;
    setStopping(true);
    try {
      const { data, error } = await stopHello(leadId);
      if (error || data !== true) throw new Error();
      setStatus(s => s && { ...s, state: "suppressed" });
      setProblem("");
    } catch {
      setProblem("Opt-out could not be confirmed. Do not message this customer. Please try again.");
    } finally {
      setStopping(false);
    }
  }

  if (!status && !problem) return null;
  return (
    <section className="rounded-xl border bg-card p-4 space-y-2 text-sm" aria-label="MSG91 Hello">
      <div className="flex flex-wrap items-center gap-2">
        <MessageCircle size={16} aria-hidden="true" />
        <h2 className="font-semibold">MSG91 Hello</h2>
        {status && <span className="font-mono text-xs">{status.reference}</span>}
        <Button size="sm" variant="ghost" onClick={() => setRevision(n=>n+1)} aria-label="Refresh Hello status">
          <RefreshCw size={14} />
        </Button>
      </div>
      {problem && <p role="alert" className="text-destructive">{problem}</p>}
      {status && !problem && <>
        <p role="status">{explain(status)}</p>
        <p className="text-xs text-muted-foreground">
          {status.agent_id ? "Hello owner at check · " + (names[status.agent_id] ?? "Agent " + status.agent_id)
            : "Intended Hello owner · " + routes[status.route]}
          {status.channel_id && " · Channel " + status.channel_id}
          {status.accepted && " · Acknowledgement accepted by MSG91. Delivery unconfirmed."}
        </p>
      </>}
      <div className="flex flex-wrap items-center gap-3">
        <a href="https://control.msg91.com/" target="_blank" rel="noopener noreferrer" className="text-primary underline">
          Open MSG91
        </a>
        {status && status.reason !== "no_phone" && status.reason !== "phone_changed" && status.state !== "suppressed" && (
          <Button size="sm" variant="outline" disabled={stopping} onClick={stop}>Record WhatsApp opt-out</Button>
        )}
      </div>
    </section>
  );
}

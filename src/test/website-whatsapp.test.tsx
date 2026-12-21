import { beforeEach as startPilotPreview, afterEach as endPilotPreview } from "vitest";
startPilotPreview(() => window.history.replaceState(null, "", "/#website-pilot"));
endPilotPreview(() => window.history.replaceState(null, "", "/"));
import { findHello } from "@/lib/website-hello-ops";
import { webcrypto } from "node:crypto";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { EnquiryChat, WhatsAppOptIn } from "@/components/WhatsAppSupportLink";
import WebsiteHelloStatus from "@/components/ops/WebsiteHelloStatus";
import { enquiryReference, whatsappChoice } from "@/lib/website-whatsapp";
import { trackEvent } from "@/lib/analytics";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/analytics",()=>({trackEvent:vi.fn(),trackSupportClick:vi.fn()}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{rpc}}));
const lead = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const mobile = "9000000000";
afterEach(()=>{ vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("SanKash website handoff",()=>{
  it("recognizes only exact references for a scoped search",async()=>{
    expect(findHello("SK-1")).toBeNull();
    expect(findHello("other@example.invalid")).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValueOnce({data:lead});
    expect(await findHello(" sk-17bb3d808618 ")).toEqual({data:lead});
    expect(rpc).toHaveBeenCalledExactlyOnceWith("website_hello_find",{_reference:"SK-17BB3D808618"});
  });
  it("is optional, stays off on invalid numbers and must be renewed when the number changes",()=>{
    const view = (phone:string)=><form><WhatsAppOptIn phone={phone} busy={false}/></form>;
    const {container,rerender} = render(view(""));
    const choice = (phone:string)=>whatsappChoice(new FormData(container.querySelector("form")!),phone);
    expect(screen.queryByRole("checkbox")).toBeNull();
    rerender(view(mobile));
    expect(choice(mobile).granted).toBe(false);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(choice(mobile)).toEqual({version:"website_enquiry_v1",granted:true});
    expect(choice("").granted).toBe(false);
    rerender(view("8000000000"));
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    rerender(view("x"));
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("keeps the internal reference out of the customer message, page and analytics",async()=>{
    vi.stubGlobal("crypto",webcrypto);
    expect(await enquiryReference(lead.toUpperCase())).toEqual("SK-17BB3D808618");
    render(<EnquiryChat leadId={lead} topic="emi"/>);
    expect(screen.queryByText(/SK-/)).toBeNull();
    const link=screen.getByRole("link");
    const url = new URL(link.getAttribute("href")!);
    expect(url.origin+url.pathname).toEqual("https://wa.me/919289306006");
    expect(url.searchParams.get("text")).toBe("Hi, I’d like to discuss my holiday EMI enquiry.");
    expect(link.getAttribute("href")).not.toContain(lead);
    link.addEventListener("click",event=>event.preventDefault());
    fireEvent.click(link);
    expect(trackEvent).toHaveBeenCalledExactlyOnceWith("website_whatsapp_open",{source_type:"emi"});
  });

  it("still offers a clean chat when the reference is unavailable",async()=>{
    render(<EnquiryChat leadId="not-a-lead" topic="agent"/>);
    expect(screen.getByRole("link")).toHaveAttribute("target","_blank");
    expect(screen.getByRole("link").getAttribute("href")).not.toContain("not-a-lead");
  });

  it("distinguishes provider acceptance from confirmed assignment in Ops",async()=>{
    const status={reference:"SK-17BB3D808618", opted_in:true,route:"jaya",accepted:true};
    rpc.mockResolvedValueOnce({data:{...status,state:"waiting"}})
      .mockResolvedValueOnce({data:{...status,state:"assigned",channel_id:101,agent_id:630635}});
    render(<WebsiteHelloStatus leadId={lead}/>);
    expect(await screen.findByText(/delivery unconfirmed/i)).toHaveTextContent("Intended Hello owner · Jaya");
    expect(screen.getByRole("status")).toHaveTextContent("Waiting for a matching open chat");
    fireEvent.click(screen.getByRole("button",{name:"Refresh Hello status"}));
    expect(await screen.findByText(/Hello owner at check/)).toHaveTextContent("Jaya · Channel 101");
    expect(screen.getByRole("status")).toHaveTextContent("Hello confirmed");
  });

  it("requires confirmation to stop, and only confirms a saved stop",async()=>{
    const confirm=vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    vi.stubGlobal("confirm",confirm);
    rpc.mockResolvedValueOnce({data:{reference:"SK-17BB3D808618", opted_in:true,route:"jaya",state:"held"}})
      .mockResolvedValueOnce({data:false}).mockResolvedValueOnce({data:true});
    render(<WebsiteHelloStatus leadId={lead}/>);
    const stop=await screen.findByText("Record WhatsApp opt-out");
    fireEvent.click(stop);
    expect(rpc).toHaveBeenCalledTimes(1);
    fireEvent.click(stop);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be confirmed");
    fireEvent.click(stop);
    await waitFor(()=>expect(screen.getByRole("status")).toHaveTextContent("Do not message"));
    expect(rpc).toHaveBeenLastCalledWith("stop_website_hello",{_lead_id:lead});
  });
});

import { describe,it,expect,vi,afterEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import OpsHello from "@/pages/ops/OpsHello";

const {rpc} = vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{rpc}}));
vi.mock("@/hooks/use-auth",()=>({useAuth:()=>({role:"team_member",user:{},signOut:vi.fn()})}));
const row = {lead_id:"abc",reference:"SK-17BB3D808618",source:"traveler_emi_enquiry",created_at:"2026-12-21T05:00:00Z",
  route:"jaya",inbox_state:"assigned",inbox_agent_id:630635,inbox_channel_id:177,state:"manual",accepted:false};
const show = ()=>render(<MemoryRouter><OpsHello/></MemoryRouter>);
afterEach(()=>{cleanup();vi.clearAllMocks();});
describe("Website enquiry monitor",()=>{
  it("keeps verified inbox ownership separate from WhatsApp and the link in protected Ops",async()=>{
    rpc.mockResolvedValueOnce({data:{rows:[row],total:1}});
    show();
    expect(await screen.findByText("Assigned to Jaya")).toBeVisible();
    expect(screen.getByText("No automated message")).toBeVisible();
    expect(screen.getByRole("link",{name:row.reference})).toHaveAttribute("href","/ops/leads/abc");
    expect(screen.getByRole("button",{name:"Older"})).toBeDisabled();
    expect(rpc).toHaveBeenCalledExactlyOnceWith("website_hello_list",{_limit:25,_offset:0});
  });
  it("shows pending acceptance, verified delivery, then an opt-out even if a previous reply exists",async()=>{
    const sent={...row,accepted:true,state:"waiting"};
    for(const item of [sent,{...sent,delivery:"delivered"},{...sent,state:"suppressed",replied_at:row.created_at}]){
      rpc.mockResolvedValueOnce({data:{rows:[item],total:1}});
    }
    show();
    expect(await screen.findByText("Accepted · delivery pending")).toBeVisible();
    fireEvent.click(screen.getByRole("button",{name:"Refresh"}));
    expect(await screen.findByText("Delivered")).toBeVisible();
    fireEvent.click(screen.getByRole("button",{name:"Refresh"}));
    expect(await screen.findByText("Opted out")).toBeVisible();
  });
  it("does not show a proposed owner as confirmed and clears stale rows after losing access",async()=>{
    rpc.mockResolvedValueOnce({data:{rows:[{...row,inbox_state:"review",inbox_agent_id:null}],total:26}})
      .mockResolvedValueOnce({data:null,error:"forbidden"});
    show();
    expect(await screen.findByText("Needs review")).toBeVisible();
    expect(screen.queryByText("Assigned to Jaya")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Older"}));
    await waitFor(()=>expect(rpc).toHaveBeenLastCalledWith("website_hello_list",{_limit:25,_offset:25}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Open Leads");
    expect(screen.queryByText(row.reference)).not.toBeInTheDocument();
  });
});

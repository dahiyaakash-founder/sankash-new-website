import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

    // Verify caller identity
    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user: caller } } = await callerClient.auth.getUser();
    if (!caller) {
      return new Response(JSON.stringify({ error: "Invalid session" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Admin client for privileged operations
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const body = await req.json();
    const { action } = body;
    // ── ACTIVATE (self-service, no admin check needed) ──
    if (action === "activate") {
      await adminClient.from("profiles").update({ status: "active" }).eq("user_id", caller.id);
      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Check caller is super_admin or admin
    const { data: isSuperAdmin } = await adminClient.rpc("has_role", {
      _user_id: caller.id,
      _role: "super_admin",
    });
    const { data: isAdmin } = await adminClient.rpc("has_role", {
      _user_id: caller.id,
      _role: "admin",
    });
    if (!isSuperAdmin && !isAdmin) {
      return new Response(JSON.stringify({ error: "Only admins can manage team" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── INVITE ──
    if (action === "invite") {
      const { email, full_name, role, supervisor_id } = body;
      if (!email || !full_name || !role) {
        return new Response(JSON.stringify({ error: "Missing required fields" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Validate role
      const validRoles = ["admin", "team_supervisor", "team_member"];
      if (!validRoles.includes(role)) {
        return new Response(JSON.stringify({ error: "Invalid role" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Only Auth may decide that an address is new. Never attach privileges
      // or change credentials on an identity that already exists.
      const { data: created, error: createError } = await adminClient.auth.admin.createUser({
        email: email.trim(),
        email_confirm: true,
        user_metadata: { full_name },
      });
      if (createError || !created?.user) {
        const duplicate = createError?.code === "email_exists" || createError?.code === "user_already_exists";
        return new Response(JSON.stringify({
          error: duplicate ? "An account already exists for this address." : "Could not create staff account.",
        }), {
          status: duplicate ? 409 : 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Create the profile first and grant access last. A provisioning error
      // must never be reported to staff as a successful invitation.
      const userId = created.user.id;
      try {
        const { error: profileError } = await adminClient.from("profiles").upsert({
          user_id: userId,
          full_name,
          status: "active",
          supervisor_id: supervisor_id || null,
        }, { onConflict: "user_id" });
        if (profileError) throw profileError;
        const { error: roleError } = await adminClient.from("user_roles").insert({ user_id: userId, role });
        if (roleError) throw roleError;
      } catch {
        // This ID came only from a successful, create-only Auth call. Auth
        // deletion cascades roles; profiles have no Auth foreign key.
        const { error: authCleanupError } = await adminClient.auth.admin.deleteUser(userId);
        const { error: profileCleanupError } = await adminClient.from("profiles").delete().eq("user_id", userId);
        if (authCleanupError || profileCleanupError) {
          console.error("New staff account rollback failed", { userId });
        }
        return new Response(JSON.stringify({ error: "Staff provisioning failed. Check the provisioning log before retrying." }), {
          status: 503,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── UPDATE ROLE ──
    if (action === "update_role") {
      const { user_id, new_role } = body;
      if (!user_id || !new_role) {
        return new Response(JSON.stringify({ error: "Missing fields" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Prevent changing super_admin role
      const { data: targetIsSuperAdmin } = await adminClient.rpc("has_role", {
        _user_id: user_id,
        _role: "super_admin",
      });
      if (targetIsSuperAdmin) {
        return new Response(JSON.stringify({ error: "Cannot change super_admin role" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Cannot assign super_admin
      if (new_role === "super_admin") {
        return new Response(JSON.stringify({ error: "Cannot assign super_admin role" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      await adminClient.from("user_roles").update({ role: new_role }).eq("user_id", user_id);

      // If promoted to supervisor/admin, clear their supervisor_id
      if (new_role === "admin" || new_role === "team_supervisor") {
        // Clear supervisor for promoted users (supervisors report to admin directly)
        if (new_role === "admin") {
          await adminClient.from("profiles").update({ supervisor_id: null }).eq("user_id", user_id);
        }
      }

      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── SET SUPERVISOR ──
    if (action === "set_supervisor") {
      const { user_id, supervisor_id } = body;
      if (!user_id) {
        return new Response(JSON.stringify({ error: "Missing user_id" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      await adminClient.from("profiles").update({ supervisor_id: supervisor_id || null }).eq("user_id", user_id);

      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── DISABLE USER ──
    if (action === "disable") {
      const { user_id } = body;

      // Prevent disabling self or super_admin
      if (user_id === caller.id) {
        return new Response(JSON.stringify({ error: "Cannot disable yourself" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const { data: targetIsSuperAdmin } = await adminClient.rpc("has_role", {
        _user_id: user_id,
        _role: "super_admin",
      });
      if (targetIsSuperAdmin) {
        return new Response(JSON.stringify({ error: "Cannot disable super_admin" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Ban user in auth
      await adminClient.auth.admin.updateUserById(user_id, { ban_duration: "876000h" });

      // Update profile status
      await adminClient.from("profiles").update({ status: "disabled" }).eq("user_id", user_id);

      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── REACTIVATE USER ──
    if (action === "reactivate") {
      const { user_id } = body;

      // Unban user
      await adminClient.auth.admin.updateUserById(user_id, { ban_duration: "none" });

      // Update profile status
      await adminClient.from("profiles").update({ status: "active" }).eq("user_id", user_id);

      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "reinvite") {
      return new Response(JSON.stringify({ error: "Use Forgot password on the Ops login page." }), {
        status: 410,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Unknown action" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

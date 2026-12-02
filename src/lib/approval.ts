import { supabase } from "@/integrations/supabase/client";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "inactive";

export interface UserApproval {
  userId: string;
  email: string;
  status: ApprovalStatus;
  createdAt: string;
}

// These tables are newer than the generated Supabase types, hence the casts.
interface ApprovalRow {
  user_id: string;
  email: string | null;
  status: ApprovalStatus;
  created_at: string;
}

/** Whether the signed-in account may use Admin, and whether it can approve others. */
export const getAccountAccess = async (): Promise<{
  status: ApprovalStatus | null;
  isAdmin: boolean;
}> => {
  const { data: session } = await supabase.auth.getSession();
  const uid = session.session?.user?.id;
  if (!uid) return { status: null, isAdmin: false };

  const [approval, admin] = await Promise.all([
    supabase.from("user_approvals" as never).select("status").eq("user_id", uid).maybeSingle(),
    supabase.from("app_admins" as never).select("user_id").eq("user_id", uid).maybeSingle(),
  ]);
  const isAdmin = Boolean(admin.data);
  const status = (approval.data as { status?: ApprovalStatus } | null)?.status ?? null;
  // An admin never waits for approval.
  return { status: isAdmin ? "approved" : status, isAdmin };
};

export const listUserApprovals = async (): Promise<UserApproval[]> => {
  const { data, error } = await supabase
    .from("user_approvals" as never)
    .select("user_id, email, status, created_at")
    .order("created_at", { ascending: false });
  if (error) {
    console.error("Failed to load user approvals:", error);
    return [];
  }
  return ((data ?? []) as unknown as ApprovalRow[]).map((r) => ({
    userId: r.user_id,
    email: r.email ?? "",
    status: r.status,
    createdAt: r.created_at,
  }));
};

export const setUserApproval = async (
  userId: string,
  status: ApprovalStatus,
): Promise<boolean> => {
  const { data, error } = await supabase
    .from("user_approvals" as never)
    .update({ status, decided_at: new Date().toISOString() } as never)
    .eq("user_id", userId)
    .select("user_id");
  if (error) {
    console.error("Failed to update approval:", error);
    return false;
  }
  return Boolean(data && (data as unknown[]).length > 0);
};

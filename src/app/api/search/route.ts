import { handler } from "@/lib/api";
import { db } from "@/lib/db";

/** Names for the jump-to box. Read only. */
export const GET = handler(async () => {
  const { data, error } = await db().from("companies").select("id,name,domain,status, contacts(first_name,last_name)").order("updated_at", { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  return {
    companies: (data || []).map((c) => ({
      id: c.id as string, name: c.name as string, domain: (c.domain || "") as string, status: c.status as string,
      people: ((c.contacts || []) as { first_name: string | null; last_name: string | null }[]).map((p) => [p.first_name, p.last_name].filter(Boolean).join(" ")).join(", "),
    })),
  };
});

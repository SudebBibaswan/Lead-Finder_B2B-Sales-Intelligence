import { db } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { AddDomains } from "./add-domains";
import { ImportCsv } from "./import-csv";
import { CompanyTable, type Row } from "./table";

export const metadata = { title: "Companies" };

export default async function Companies() {
  const { data } = await db()
    .from("companies")
    .select("id,name,domain,funding_stage,funding_amount,funding_date,segment,status,status_reason,score,tier,signals,evidence,headcount_estimate,updated_at, contacts(first_name,last_name,position,email,verification,is_primary)")
    .order("updated_at", { ascending: false })
    .limit(500);
  return (
    <>
      <PageHeader title="Companies" sub="Every company the agent has looked at, and the reason behind each decision." actions={<><ImportCsv /><AddDomains /></>} />
      <CompanyTable rows={(data || []) as unknown as Row[]} />
    </>
  );
}

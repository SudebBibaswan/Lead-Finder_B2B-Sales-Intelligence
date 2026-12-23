import { liveSnapshot } from "@/lib/live";
import { Live } from "./live";
export const metadata = { title: "Live" };
export default async function LivePage() {
  return <Live initial={await liveSnapshot()} />;
}

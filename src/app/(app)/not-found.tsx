import { LinkButton } from "@/components/ui";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-[520px] py-20 text-center">
      <h1 className="text-[20px] font-semibold">Nothing at this address</h1>
      <p className="mt-2 text-muted">The company or conversation may have been removed, or the link is incomplete.</p>
      <div className="mt-5"><LinkButton href="/companies" primary>See all companies</LinkButton></div>
    </div>
  );
}

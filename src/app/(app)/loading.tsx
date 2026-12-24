export default function Loading() {
  return (
    <div role="status" aria-label="Loading">
      <div className="skeleton h-8 w-48" />
      <div className="skeleton mt-3 h-4 w-80 max-w-full" />
      <div className="skeleton mt-8 h-40 w-full" />
      <div className="mt-5 grid gap-5 lg:grid-cols-2"><div className="skeleton h-72" /><div className="skeleton h-72" /></div>
    </div>
  );
}

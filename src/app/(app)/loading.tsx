export default function Loading() {
  return (
    <div className="animate-pulse" aria-busy="true" aria-label="Loading">
      <div className="mb-6 h-6 w-56 rounded bg-line" />
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="h-24 rounded-lg border border-line bg-surface" />
        ))}
      </div>
      <div className="h-72 rounded-lg border border-line bg-surface" />
    </div>
  );
}

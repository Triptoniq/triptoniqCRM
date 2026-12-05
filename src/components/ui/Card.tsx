export function Card({
  title,
  className = "",
  children,
}: {
  title?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`rounded-tt border border-tt-line bg-tt-card p-4 ${className}`}
    >
      {title && (
        <h3 className="mb-3 font-display text-tt-h3 font-semibold">{title}</h3>
      )}
      {children}
    </div>
  );
}

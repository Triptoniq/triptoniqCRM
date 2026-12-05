/** Empty state — teaches: bold first line + 2-step "how this flows" hint. */
export function EmptyState({
  title,
  children,
}: {
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="pt-[18px] pb-1.5 px-2 text-center text-tt-md text-tt-muted">
      <div className="mb-1 text-[13.5px] font-bold text-tt-ink">{title}</div>
      {children}
    </div>
  );
}

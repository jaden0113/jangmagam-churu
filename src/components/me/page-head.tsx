import { RefreshButton } from "./auto-refresh";

export function PageHead({
  eyebrow,
  title,
  action,
}: {
  eyebrow?: string;
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex items-end justify-between gap-3">
      <div>
        {eyebrow ? <p className="text-xs text-gold">{eyebrow}</p> : null}
        <h1 className="font-serif text-2xl leading-tight">{title}</h1>
      </div>
      <div className="flex items-center gap-2">
        {action}
        <RefreshButton />
      </div>
    </div>
  );
}

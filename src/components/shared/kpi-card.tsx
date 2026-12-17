import { useId } from "react";

import { Card } from "@/components/ui/card";

type KpiCardProps = {
  label: string;
  /** `null` or `undefined` shows "—", never 0 or NaN. */
  value: string | number | null | undefined;
  /** Short context under the value, for example the period or the sample size. */
  description?: string;
};

/** One headline number with a label. A labelled group for assistive tech. */
export function KpiCard({ label, value, description }: KpiCardProps) {
  const labelId = useId();
  const empty = value === null || value === undefined;

  return (
    <Card role="group" aria-labelledby={labelId} className="gap-1 px-4 shadow-card">
      <p id={labelId} className="text-sm font-medium text-muted-foreground">
        {label}
      </p>
      <p className="text-3xl font-semibold tracking-tight tabular-nums">
        {empty ? (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">No data</span>
          </>
        ) : (
          value
        )}
      </p>
      {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
    </Card>
  );
}

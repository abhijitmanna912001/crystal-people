import {
  CRITERIA,
  CRITERION_LABELS,
  type CriterionScores,
} from "@/types/performance";

/** The three criterion scores of one review, each as "label, value / 5". */
export function CriterionScoreList({ scores }: { scores: CriterionScores }) {
  return (
    <dl className="grid grid-cols-3 gap-3">
      {CRITERIA.map((criterion) => (
        <div key={criterion} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{CRITERION_LABELS[criterion]}</dt>
          <dd className="text-base font-semibold tabular-nums">
            {scores[criterion]}
            <span className="text-xs font-normal text-muted-foreground"> / 5</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

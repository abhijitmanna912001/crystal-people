"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatMonthShort } from "@/features/reviews/months";
import {
  DEFAULT_FILTERS,
  SORT_LABELS,
  SORT_OPTIONS,
  filterAndSortRows,
  hasActiveFilters,
  type SortOption,
  type TeamFilters,
  type TeamRow,
} from "@/features/reviews/team-overview";

import { ReviewStatusBadge } from "./review-status-badge";

type EmployeeTableProps = {
  rows: readonly TeamRow[];
  /** Department names for the filter. */
  departments: readonly string[];
};

/** "4.2", or an em dash with a text alternative when there is no score. */
function Score({ value }: { value: number | null }) {
  if (value === null) {
    return (
      <>
        <span aria-hidden="true">—</span>
        <span className="sr-only">No score</span>
      </>
    );
  }
  return <>{value.toFixed(1)}</>;
}

function lastReviewedText(row: TeamRow): string {
  return row.lastReviewMonth ? formatMonthShort(row.lastReviewMonth) : "No reviews yet";
}

function isSortOption(value: string): value is SortOption {
  return (SORT_OPTIONS as readonly string[]).includes(value);
}

function isStatusFilter(value: string): value is TeamFilters["status"] {
  return value === "all" || value === "completed" || value === "pending";
}

/**
 * The dashboard's employee table with search, filters and sorting. The only
 * Client Component on the page: it needs state for the controls. Filter state
 * is local, not in the URL, so the route stays fully static.
 */
export function EmployeeTable({ rows, departments }: EmployeeTableProps) {
  const id = useId();
  const [filters, setFilters] = useState<TeamFilters>(DEFAULT_FILTERS);

  const visible = useMemo(() => filterAndSortRows(rows, filters), [rows, filters]);
  const active = hasActiveFilters(filters);

  function clearFilters() {
    // Keep the chosen sort order: clearing removes filters, not the ordering.
    setFilters((current) => ({ ...DEFAULT_FILTERS, sort: current.sort }));
  }

  const clearButton = (className?: string) => (
    <Button type="button" variant="outline" className={className} onClick={clearFilters}>
      Clear filters
    </Button>
  );

  return (
    <section aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className="mb-3 text-base font-semibold">
        Employees
      </h2>
      <Card className="gap-0 px-0 py-0 shadow-card">
        {/* One column on mobile. From sm: search on its own row, then a
            two-column grid. From xl: a single row (where the sidebar leaves room). */}
        <div className="grid gap-3 border-b p-4 sm:grid-cols-2 xl:flex xl:items-end">
          <div className="flex flex-col gap-2 sm:col-span-2 xl:flex-1">
            <Label htmlFor={`${id}-search`}>Search employees</Label>
            <Input
              id={`${id}-search`}
              type="search"
              className="h-10"
              placeholder="Search by name"
              autoComplete="off"
              value={filters.query}
              onChange={(event) => {
                const query = event.target.value;
                setFilters((current) => ({ ...current, query }));
              }}
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-department`}>Department</Label>
            <Select
              value={filters.department}
              onValueChange={(department) =>
                setFilters((current) => ({ ...current, department }))
              }
            >
              <SelectTrigger id={`${id}-department`} className="w-full xl:w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All departments</SelectItem>
                {departments.map((department) => (
                  <SelectItem key={department} value={department}>
                    {department}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-status`}>Review status</Label>
            <Select
              value={filters.status}
              onValueChange={(status) => {
                if (isStatusFilter(status)) setFilters((current) => ({ ...current, status }));
              }}
            >
              <SelectTrigger id={`${id}-status`} className="w-full xl:w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-sort`}>Sort by</Label>
            <Select
              value={filters.sort}
              onValueChange={(sort) => {
                if (isSortOption(sort)) setFilters((current) => ({ ...current, sort }));
              }}
            >
              <SelectTrigger id={`${id}-sort`} className="w-full xl:w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SORT_OPTIONS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {SORT_LABELS[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Mobile: its own full-width row below the controls. Tablet: fills the
              grid cell beside Sort by, bottom-aligned with the select (not with
              its label). Desktop: natural width at the end of the row. */}
          {active ? clearButton("w-full sm:self-end xl:w-auto") : null}
        </div>

        <p role="status" className="border-b px-4 py-2 text-sm text-muted-foreground">
          Showing {visible.length} of {rows.length} employees
        </p>

        {visible.length === 0 ? (
          <EmptyState
            title="No employees match your filters"
            description="Try a different name, department or status."
            action={clearButton()}
          />
        ) : (
          <Table>
            <TableCaption className="sr-only">
              Employee performance. Scores are averages across all of an employee&apos;s reviews
              on a scale of 1 to 5. Status is for the current review period.
            </TableCaption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead scope="col" className="md:min-w-44 px-4">
                  Employee
                </TableHead>
                <TableHead scope="col" className="whitespace-normal">
                  Avg. score (all reviews)
                </TableHead>
                <TableHead scope="col" className="hidden whitespace-normal xl:table-cell">
                  Output Quality
                </TableHead>
                <TableHead scope="col" className="hidden xl:table-cell">
                  Attendance
                </TableHead>
                <TableHead scope="col" className="hidden xl:table-cell">
                  Teamwork
                </TableHead>
                <TableHead scope="col">Status</TableHead>
                <TableHead scope="col" className="hidden px-4 lg:table-cell">
                  Last reviewed
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((row) => (
                <TableRow
                  key={row.id}
                  className="relative has-[a:focus-visible]:bg-muted/50"
                >
                  {/* The row header holds the row's one link. Its ::after
                      stretches over the whole row, so the row is clickable
                      without a second link or an onClick handler. */}
                  <TableHead
                    scope="row"
                    className="h-auto md:min-w-44 px-4 py-3 font-normal whitespace-normal"
                  >
                    <Link
                      href={`/manager/employees/${row.id}`}
                      className="font-medium after:absolute after:inset-0 hover:underline"
                    >
                      {row.name}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {row.jobTitle} · {row.department}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground lg:hidden">
                      Last reviewed: {lastReviewedText(row)}
                    </span>
                  </TableHead>
                  <TableCell className="font-medium tabular-nums">
                    <Score value={row.overall} />
                  </TableCell>
                  <TableCell className="hidden tabular-nums xl:table-cell">
                    <Score value={row.outputQuality} />
                  </TableCell>
                  <TableCell className="hidden tabular-nums xl:table-cell">
                    <Score value={row.attendance} />
                  </TableCell>
                  <TableCell className="hidden tabular-nums xl:table-cell">
                    <Score value={row.teamwork} />
                  </TableCell>
                  <TableCell>
                    <ReviewStatusBadge status={row.status} />
                  </TableCell>
                  <TableCell
                    className={
                      row.lastReviewMonth
                        ? "hidden px-4 lg:table-cell"
                        : "hidden px-4 text-muted-foreground lg:table-cell"
                    }
                  >
                    {lastReviewedText(row)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </section>
  );
}

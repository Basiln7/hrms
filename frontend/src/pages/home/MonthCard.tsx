import { Link } from 'react-router-dom';
import { ArrowRight, TriangleAlert } from 'lucide-react';
import type { MyDashboardPayload } from '@delta-hrms/shared';
import { SummaryTiles } from '../../components/attendance';
import { dayCount, shortMonth } from '../../lib/format';

const plural = (count: number, one: string, many: string) => `${dayCount(count)} ${count === 1 ? one : many}`;

/** This month so far, in numbers the engine added up. */
export function MonthCard({ month }: { month: MyDashboardPayload['month'] }) {
  const s = month.summary;
  const name = shortMonth(month.from);
  const nothingYet = s.workingDays === 0 && s.workedMinutes === 0 && s.lateEntries === 0;

  return (
    <section className="month" aria-labelledby="home-month">
      <div className="card-head">
        <div>
          <h2 className="card-title" id="home-month">
            This month
          </h2>
          <p className="card-sub">{nothingYet ? name : `${name} · ${plural(s.workingDays, 'working day', 'working days')} so far`}</p>
        </div>
        <Link className="link" to="/attendance">
          Calendar <ArrowRight size={15} />
        </Link>
      </div>

      {nothingYet ? (
        <p className="muted">Nothing counted yet this month.</p>
      ) : (
        <>
          <SummaryTiles summary={s} brief />
          {s.unresolvedDays > 0 && (
            <p className="note warn">
              <TriangleAlert size={16} aria-hidden="true" />
              <span>
                {plural(s.unresolvedDays, 'day has', 'days have')} no check-out, and {s.unresolvedDays === 1 ? 'stays' : 'stay'} unresolved until corrected.
              </span>
            </p>
          )}
        </>
      )}
    </section>
  );
}

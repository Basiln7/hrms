import { Link } from 'react-router-dom';
import { Megaphone, Settings2 } from 'lucide-react';
import type { AnnouncementFeedPayload } from '@delta-hrms/shared';
import { AnnouncementList } from '../components/announcements';
import { LoadError, SkeletonLines } from '../components/states';
import { Empty } from '../components/ui';
import { useAuth, useMe } from '../context/AuthContext';
import { useLoad } from '../lib/useLoad';

/**
 * The announcements that are showing for the signed-in person now. Which those are is the
 * server's decision on every request: the page takes no filter and no employee.
 */
export default function Announcements() {
  const { can } = useAuth();
  const { company } = useMe();
  const { data, error, reload } = useLoad<AnnouncementFeedPayload>('/announcements');

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Announcements</h1>
          <p>{data ? (data.items.length === 0 ? 'News from the company.' : data.unread === 0 ? 'All read.' : `${data.unread} new.`) : 'News from the company.'}</p>
        </div>
        {can('announcements.manage') && (
          <div className="head-actions">
            <Link className="btn ghost" to="/announcements/manage">
              <Settings2 size={17} aria-hidden="true" /> Manage announcements
            </Link>
          </div>
        )}
      </div>

      <section className="card" aria-label="Announcements">
        {error && !data ? (
          <LoadError message={error} onRetry={reload} />
        ) : !data ? (
          <SkeletonLines lines={6} />
        ) : data.items.length === 0 ? (
          <Empty icon={<Megaphone size={30} />} title="No announcements right now" body="Posts for you appear here." />
        ) : (
          <AnnouncementList items={data.items} timeZone={company.timeZone} onRead={reload} />
        )}
      </section>
    </>
  );
}

'use client';

import { FC, ReactNode } from 'react';
import clsx from 'clsx';
import ImageWithFallback from '@gitroom/react/helpers/image.with.fallback';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { ChartSocial } from '@gitroom/frontend/components/analytics/chart-social';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import {
  ChannelPerformance,
  PerformanceBucket,
  PerformancePerson,
  PerformancePost,
  PerformanceReport,
} from '@gitroom/frontend/components/performance/performance.types';

const HOUR_BLOCK = 3;

export const formatNumber = (value: number) => value.toLocaleString();

const formatShare = (value: number | null) =>
  value === null ? '—' : `${value}%`;

const formatDay = (day: string) => newDayjs(day).format('MMM D');

export const PerformanceCard: FC<{
  title?: string;
  description?: string;
  className?: string;
  children: ReactNode;
}> = ({ title, description, className, children }) => (
  <section
    className={clsx(
      'flex flex-col gap-[12px] rounded-[12px] border border-newTableBorder bg-newTableHeader p-[16px]',
      className
    )}
  >
    {(title || description) && (
      <div className="flex flex-col gap-[4px]">
        {title && <h3 className="text-[16px] font-[600]">{title}</h3>}
        {description && (
          <p className="text-[13px] text-newTableText">{description}</p>
        )}
      </div>
    )}
    {children}
  </section>
);

const StatTile: FC<{ label: string; value: string; note?: string }> = ({
  label,
  value,
  note,
}) => (
  <div className="flex flex-col gap-[4px] rounded-[12px] border border-newTableBorder bg-newTableHeader px-[16px] py-[14px]">
    <div className="text-[12px] uppercase tracking-wide text-newTableText">
      {label}
    </div>
    <div className="text-[26px] font-[600]">{value}</div>
    {note && <div className="text-[12px] text-newTableText">{note}</div>}
  </div>
);

export const PerformanceSummary: FC<{ performance: ChannelPerformance }> = ({
  performance,
}) => {
  const t = useT();
  const { summary, previous } = performance;
  const before = (value: number | undefined) =>
    value === undefined
      ? undefined
      : `${t('performance_before', 'Period before')}: ${formatNumber(value)}`;
  return (
    <div className="grid grid-cols-2 gap-[12px] md:grid-cols-3 xl:grid-cols-6">
      <StatTile
        label={t('performance_posts', 'Posts')}
        value={formatNumber(summary.posts)}
        note={`${formatNumber(summary.postsPerDay)} ${t(
          'performance_per_day',
          'a day'
        )}`}
      />
      <StatTile
        label={t('performance_median_likes', 'Median likes')}
        value={formatNumber(summary.medianLikes)}
        note={before(previous?.medianLikes)}
      />
      <StatTile
        label={t('performance_median_impressions', 'Median impressions')}
        value={formatNumber(summary.medianImpressions)}
        note={before(previous?.medianImpressions)}
      />
      <StatTile
        label={t('performance_total_likes', 'Total likes')}
        value={formatNumber(summary.totalLikes)}
        note={before(previous?.totalLikes)}
      />
      <StatTile
        label={t('performance_total_impressions', 'Total impressions')}
        value={formatNumber(summary.totalImpressions)}
        note={before(previous?.totalImpressions)}
      />
      <StatTile
        label={t('performance_followers', 'Followers')}
        value={
          summary.followers ? formatNumber(summary.followers.current) : '—'
        }
        note={
          summary.followers && summary.followers.change !== null
            ? `${summary.followers.change >= 0 ? '+' : ''}${formatNumber(
                summary.followers.change
              )} ${t('performance_in_this_period', 'in this period')}`
            : undefined
        }
      />
    </div>
  );
};

const tableHeadClass =
  'px-[8px] py-[6px] text-end text-[12px] font-[500] uppercase tracking-wide text-newTableText first:text-start';
const tableCellClass = 'px-[8px] py-[8px] text-end first:text-start';

const StatsTable: FC<{
  firstColumn: string;
  rows: Array<{ key: string; name: string } & PerformanceBucket>;
}> = ({ firstColumn, rows }) => {
  const t = useT();
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[14px]">
        <thead>
          <tr className="border-b border-newTableBorder">
            <th className={tableHeadClass}>{firstColumn}</th>
            <th className={tableHeadClass}>
              {t('performance_posts', 'Posts')}
            </th>
            <th className={tableHeadClass}>
              {t('performance_median_likes', 'Median likes')}
            </th>
            <th className={tableHeadClass}>
              {t('performance_median_impressions', 'Median impressions')}
            </th>
            <th className={tableHeadClass}>
              {t('performance_best_post', 'Best post')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.key}
              className="border-b border-newTableBorder last:border-b-0"
            >
              <td className={tableCellClass}>{row.name}</td>
              <td className={tableCellClass}>{formatNumber(row.posts)}</td>
              <td className={tableCellClass}>
                {formatNumber(row.medianLikes)}
              </td>
              <td className={tableCellClass}>
                {formatNumber(row.medianImpressions)}
              </td>
              <td className={tableCellClass}>
                {formatNumber(row.bestLikes)}{' '}
                <span className="text-newTableText">
                  {t('performance_likes_unit', 'likes')}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export const PerformancePeriods: FC<{ performance: ChannelPerformance }> = ({
  performance,
}) => {
  const t = useT();
  const byDay = performance.periodUnit === 'day';
  const rows = performance.periods.map((period) => ({
    ...period,
    key: period.start,
    name: byDay
      ? formatDay(period.start)
      : `${formatDay(period.start)} – ${formatDay(period.end)}`,
  }));
  return (
    <PerformanceCard
      title={
        byDay
          ? t('performance_by_day', 'Posts and results by day')
          : t('performance_by_week', 'Posts and results by week')
      }
      description={t(
        'performance_periods_description',
        'If you post more and the median falls, the extra posts are not reaching more people.'
      )}
    >
      <div className="grid grid-cols-1 gap-[12px] md:grid-cols-2">
        <div className="flex flex-col gap-[6px]">
          <div className="text-[13px] text-newTableText">
            {t('performance_posts', 'Posts')}
          </div>
          <div className="h-[120px]">
            <ChartSocial
              data={rows.map((row) => ({ date: row.key, total: row.posts }))}
              color="blue"
              valueMode="sum"
              maxBuckets={rows.length}
            />
          </div>
        </div>
        <div className="flex flex-col gap-[6px]">
          <div className="text-[13px] text-newTableText">
            {t('performance_median_likes', 'Median likes')}
          </div>
          <div className="h-[120px]">
            <ChartSocial
              data={rows.map((row) => ({
                date: row.key,
                total: row.medianLikes,
              }))}
              color="green"
              valueMode="average"
              maxBuckets={rows.length}
            />
          </div>
        </div>
      </div>
      <StatsTable
        firstColumn={
          byDay ? t('performance_day', 'Day') : t('performance_week', 'Week')
        }
        rows={rows}
      />
    </PerformanceCard>
  );
};

const hourLabel = (key: string) => {
  const start = Number(key);
  const format = (hour: number) =>
    newDayjs()
      .hour(hour % 24)
      .minute(0)
      .format('h A');
  return `${format(start)} – ${format(start + HOUR_BLOCK)}`;
};

export const PerformanceBreakdowns: FC<{ performance: ChannelPerformance }> = ({
  performance,
}) => {
  const t = useT();
  const kindNames: Record<string, string> = {
    text: t('performance_kind_text', 'Text only'),
    image: t('performance_kind_image', 'With an image'),
    video: t('performance_kind_video', 'With a video'),
    link: t('performance_kind_link', 'With a link'),
    quote: t('performance_kind_quote', 'Quote post'),
  };
  const lengthNames: Record<string, string> = {
    short: t('performance_length_short', 'Short (up to 100 characters)'),
    medium: t('performance_length_medium', 'Medium (101 to 280)'),
    long: t('performance_length_long', 'Long (over 280)'),
  };
  const sourceNames: Record<string, string> = {
    platform: t('performance_source_platform', 'Posted on the platform'),
    direct: t('performance_source_direct', 'Scheduled here, no pipeline'),
  };
  const weekdayNames = [
    t('sunday', 'Sunday'),
    t('monday', 'Monday'),
    t('tuesday', 'Tuesday'),
    t('wednesday', 'Wednesday'),
    t('thursday', 'Thursday'),
    t('friday', 'Friday'),
    t('saturday', 'Saturday'),
  ];
  const named = (
    buckets: PerformanceBucket[],
    nameOf: (bucket: PerformanceBucket) => string
  ) => buckets.map((bucket) => ({ ...bucket, name: nameOf(bucket) }));
  return (
    <div className="grid grid-cols-1 gap-[16px] xl:grid-cols-2">
      <PerformanceCard title={t('performance_by_kind', 'By kind of post')}>
        <StatsTable
          firstColumn={t('performance_kind', 'Kind')}
          rows={named(
            performance.kinds,
            (bucket) => kindNames[bucket.key] || bucket.key
          )}
        />
      </PerformanceCard>
      <PerformanceCard
        title={t('performance_by_source', 'By where it came from')}
      >
        <StatsTable
          firstColumn={t('performance_source', 'Source')}
          rows={named(
            performance.sources,
            (bucket) => bucket.label || sourceNames[bucket.key] || bucket.key
          )}
        />
      </PerformanceCard>
      <PerformanceCard title={t('performance_by_length', 'By length')}>
        <StatsTable
          firstColumn={t('performance_length', 'Length')}
          rows={named(
            performance.lengths,
            (bucket) => lengthNames[bucket.key] || bucket.key
          )}
        />
      </PerformanceCard>
      <PerformanceCard
        title={t('performance_by_weekday', 'By day of the week')}
      >
        <StatsTable
          firstColumn={t('performance_day', 'Day')}
          rows={named(
            performance.weekdays,
            (bucket) => weekdayNames[Number(bucket.key)] || bucket.key
          )}
        />
      </PerformanceCard>
      <PerformanceCard
        className="xl:col-span-2"
        title={t('performance_by_hour', 'By time of day')}
        description={`${t(
          'performance_times_shown_in',
          'Times are shown in'
        )} ${performance.timezone}.`}
      >
        <StatsTable
          firstColumn={t('performance_time', 'Time')}
          rows={named(performance.hours, (bucket) => hourLabel(bucket.key))}
        />
      </PerformanceCard>
    </div>
  );
};

const PostRow: FC<{ post: PerformancePost; timezone: string }> = ({
  post,
  timezone,
}) => {
  const t = useT();
  const published = newDayjs(post.publishedAt)
    .tz(timezone)
    .format('MMM D, h:mm A');
  return (
    <div className="flex flex-col gap-[6px] border-b border-newTableBorder py-[10px] last:border-b-0">
      <div className="break-words text-[14px] line-clamp-3">
        {post.content || t('performance_no_text', '(No text)')}
      </div>
      <div className="flex flex-wrap items-center gap-x-[14px] gap-y-[4px] text-[12px] text-newTableText">
        <span className="font-[600] text-textColor">
          {formatNumber(post.likes)} {t('performance_likes_unit', 'likes')}
        </span>
        <span>
          {formatNumber(post.impressions)}{' '}
          {t('performance_impressions_unit', 'impressions')}
        </span>
        <span>
          {formatNumber(post.replies)}{' '}
          {t('performance_replies_unit', 'replies')}
        </span>
        <span>
          {formatNumber(post.reposts)}{' '}
          {t('performance_reposts_unit', 'reposts')}
        </span>
        <span>{published}</span>
        {post.url && (
          <a
            className="hover:underline"
            href={post.url}
            target="_blank"
            rel="noreferrer"
          >
            {t('performance_open_post', 'Open post')}
          </a>
        )}
      </div>
    </div>
  );
};

export const PerformanceTopPosts: FC<{ performance: ChannelPerformance }> = ({
  performance,
}) => {
  const t = useT();
  return (
    <PerformanceCard title={t('performance_top_posts', 'Top posts')}>
      <div className="flex flex-col">
        {performance.topPosts.map((post) => (
          <PostRow
            key={post.externalPostId}
            post={post}
            timezone={performance.timezone}
          />
        ))}
      </div>
    </PerformanceCard>
  );
};

const PeopleList: FC<{
  people: PerformancePerson[];
  unit: string;
}> = ({ people, unit }) => {
  const t = useT();
  return (
    <div className="flex flex-col">
      {people.map((person) => {
        const name =
          person.name ||
          person.username ||
          t('performance_unknown_person', 'Unknown account');
        return (
          <div
            key={person.externalId}
            className="flex items-center gap-[10px] border-b border-newTableBorder py-[8px] last:border-b-0"
          >
            <ImageWithFallback
              fallbackSrc="/no-picture.jpg"
              src={person.picture || '/no-picture.jpg'}
              className="rounded-full"
              alt={name}
              width={28}
              height={28}
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px]">
                {person.profileUrl ? (
                  <a
                    className="hover:underline"
                    href={person.profileUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {name}
                  </a>
                ) : (
                  name
                )}
              </div>
              <div className="truncate text-[12px] text-newTableText">
                {[
                  person.username ? `@${person.username}` : null,
                  person.followersCount !== null
                    ? `${formatNumber(person.followersCount)} ${t(
                        'performance_followers_unit',
                        'followers'
                      )}`
                    : null,
                  person.follower === false
                    ? t('performance_not_a_follower', 'does not follow you')
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
            <div className="shrink-0 text-[14px] font-[600]">
              {formatNumber(person.count)}{' '}
              <span className="text-[12px] font-[400] text-newTableText">
                {unit}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
};

const Fact: FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex flex-col gap-[2px]">
    <div className="text-[20px] font-[600]">{value}</div>
    <div className="text-[12px] text-newTableText">{label}</div>
  </div>
);

export const PerformancePeople: FC<{ performance: ChannelPerformance }> = ({
  performance,
}) => {
  const t = useT();
  const { likers, replies, coverage } = performance;
  const sizeNames: Record<string, string> = {
    under_1k: t('performance_size_under_1k', 'Under 1,000 followers'),
    '1k_10k': t('performance_size_1k_10k', '1,000 to 10,000'),
    '10k_100k': t('performance_size_10k_100k', '10,000 to 100,000'),
    over_100k: t('performance_size_over_100k', 'Over 100,000'),
    unknown: t('performance_size_unknown', 'Size not known'),
  };
  const trackedSince = coverage.interactionsTrackedSince
    ? `${t(
        'performance_tracked_since',
        'Counted from likes and replies recorded since'
      )} ${newDayjs(coverage.interactionsTrackedSince).format('MMM D, YYYY')}.`
    : undefined;
  return (
    <div className="grid grid-cols-1 gap-[16px] xl:grid-cols-2">
      <PerformanceCard
        title={t('performance_who_likes', 'Who likes your posts')}
        description={trackedSince}
      >
        {likers.people ? (
          <>
            <div className="grid grid-cols-2 gap-[12px] sm:grid-cols-4">
              <Fact
                label={t('performance_people_who_liked', 'People who liked')}
                value={formatNumber(likers.people)}
              />
              <Fact
                label={t(
                  'performance_top_10_share',
                  'Of likes from the top 10'
                )}
                value={formatShare(likers.top10Share)}
              />
              <Fact
                label={t(
                  'performance_top_20_share',
                  'Of likes from the top 20'
                )}
                value={formatShare(likers.top20Share)}
              />
              <Fact
                label={t(
                  'performance_non_follower_share',
                  'Of likes from non-followers'
                )}
                value={formatShare(likers.nonFollowerShare)}
              />
            </div>
            <PeopleList
              people={likers.top}
              unit={t('performance_likes_unit', 'likes')}
            />
          </>
        ) : (
          <p className="text-[14px] text-newTableText">
            {t(
              'performance_no_likers',
              'No likes were recorded for this period.'
            )}
          </p>
        )}
      </PerformanceCard>
      <PerformanceCard
        title={t('performance_who_you_reply_to', 'Who you reply to')}
        description={trackedSince}
      >
        {replies.total ? (
          <>
            <div className="grid grid-cols-2 gap-[12px] sm:grid-cols-4">
              <Fact
                label={t('performance_replies_sent', 'Replies sent')}
                value={formatNumber(replies.total)}
              />
              <Fact
                label={t('performance_replies_per_day', 'A day')}
                value={formatNumber(replies.perDay)}
              />
              <Fact
                label={t('performance_people_replied_to', 'People replied to')}
                value={formatNumber(replies.people)}
              />
              <Fact
                label={t('performance_reply_back_rate', 'Got a reply back')}
                value={formatShare(replies.replyBackRate)}
              />
            </div>
            <div className="flex flex-col">
              {replies.bySize.map((size) => (
                <div
                  key={size.key}
                  className="flex items-center justify-between border-b border-newTableBorder py-[6px] text-[14px] last:border-b-0"
                >
                  <span>{sizeNames[size.key] || size.key}</span>
                  <span className="text-newTableText">
                    {formatNumber(size.replies)}{' '}
                    {t('performance_replies_unit', 'replies')} ·{' '}
                    {formatNumber(size.people)}{' '}
                    {t('performance_people_unit', 'people')}
                  </span>
                </div>
              ))}
            </div>
            <PeopleList
              people={replies.top}
              unit={t('performance_replies_unit', 'replies')}
            />
          </>
        ) : (
          <p className="text-[14px] text-newTableText">
            {t(
              'performance_no_replies',
              'No replies were recorded for this period.'
            )}
          </p>
        )}
      </PerformanceCard>
    </div>
  );
};

/**
 * The written report, shown as the assistant's first message in the report's
 * chat. While it is being written, or when that failed, the message says so.
 */
export const PerformanceReportMessage: FC<{ report: PerformanceReport }> = ({
  report,
}) => {
  const t = useT();
  const content = report.status === 'READY' ? report.report : null;
  return (
    <>
      {report.status === 'PENDING' && (
        <p className="text-[14px] text-newTableText">
          {t(
            'performance_report_pending',
            'Writing the report. This takes about a minute.'
          )}
        </p>
      )}
      {report.status === 'FAILED' && (
        <p className="text-[14px] text-red-500">
          {report.error ||
            t('performance_report_failed', 'The report could not be written.')}
        </p>
      )}
      {content && (
        <div className="flex flex-col gap-[16px]">
          <p className="text-[16px] font-[500]">{content.headline}</p>
          {!!content.findings.length && (
            <div className="flex flex-col gap-[8px]">
              <h4 className="text-[13px] font-[600] uppercase tracking-wide text-newTableText">
                {t('performance_report_findings', 'What the numbers say')}
              </h4>
              <ul className="flex flex-col gap-[8px]">
                {content.findings.map((finding, index) => (
                  <li key={index} className="text-[14px]">
                    <span className="font-[600]">{finding.title}.</span>{' '}
                    {finding.detail}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!!content.changes.length && (
            <div className="flex flex-col gap-[8px]">
              <h4 className="text-[13px] font-[600] uppercase tracking-wide text-newTableText">
                {t('performance_report_changes', 'What to change, in order')}
              </h4>
              <ol className="flex flex-col gap-[10px]">
                {content.changes.map((change, index) => (
                  <li key={index} className="flex gap-[10px] text-[14px]">
                    <span className="shrink-0 font-[600]">{index + 1}.</span>
                    <div className="flex flex-col gap-[2px]">
                      <span className="font-[600]">{change.title}</span>
                      <span>{change.detail}</span>
                      <span className="text-[13px] text-newTableText">
                        {change.evidence}
                      </span>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {!!content.limits.length && (
            <div className="flex flex-col gap-[6px]">
              <h4 className="text-[13px] font-[600] uppercase tracking-wide text-newTableText">
                {t('performance_report_limits', 'What this cannot show')}
              </h4>
              <ul className="flex flex-col gap-[4px]">
                {content.limits.map((limit, index) => (
                  <li key={index} className="text-[13px] text-newTableText">
                    {limit}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-[12px] text-newTableText">
            {t('performance_report_written', 'Written')}{' '}
            {newDayjs(report.createdAt).format('MMM D, YYYY h:mm A')} ·{' '}
            {report.model}
          </p>
        </div>
      )}
    </>
  );
};

/**
 * The card around a report. The report itself is read in its chat, which is
 * passed in as children; the card adds the button that writes one.
 */
export const PerformanceReportCard: FC<{
  report: PerformanceReport | null | undefined;
  loading: boolean;
  requesting: boolean;
  onRequest: () => void;
  children?: ReactNode;
}> = ({ report, loading, requesting, onRequest, children }) => {
  const t = useT();
  const pending = report?.status === 'PENDING';
  const written = report?.status === 'READY' && !!report.report;
  return (
    <PerformanceCard
      title={t('performance_what_to_change', 'What to change')}
      description={t(
        'performance_report_description',
        'A written review of these numbers and your posts, made by an AI model when you ask for it.'
      )}
    >
      {children}
      {!loading && !pending && (
        <div className="flex flex-wrap items-center gap-[12px]">
          <Button
            onClick={onRequest}
            loading={requesting}
            disabled={requesting || !!report?.current}
          >
            {written
              ? t('performance_report_again', 'Write a new report')
              : t('performance_report_write', 'Write the report')}
          </Button>
          {report?.current && (
            <span className="text-[13px] text-newTableText">
              {t(
                'performance_report_current',
                'This report uses the latest numbers. You can write a new one after the next collection.'
              )}
            </span>
          )}
        </div>
      )}
    </PerformanceCard>
  );
};

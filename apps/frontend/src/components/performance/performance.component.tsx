'use client';

import { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import ImageWithFallback from '@gitroom/react/helpers/image.with.fallback';
import { Button } from '@gitroom/react/form/button';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  ChannelMenu,
  ChannelsSidebar,
  groupChannelsByCustomer,
} from '@gitroom/frontend/components/launches/channels.sidebar';
import {
  resolveChannelId,
  setLastChannelId,
} from '@gitroom/frontend/components/launches/helpers/last-channel';
import { useIntegrationList } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import {
  getTimezone,
  newDayjs,
} from '@gitroom/frontend/components/layout/set.timezone';
import { PerformanceWindowDays } from '@gitroom/frontend/components/performance/performance.types';
import { PerformanceChat } from '@gitroom/frontend/components/performance/performance.chat';
import { usePerformance } from '@gitroom/frontend/components/performance/use.performance';
import { usePerformanceChannels } from '@gitroom/frontend/components/performance/use.performance.channels';
import { usePerformanceReport } from '@gitroom/frontend/components/performance/use.performance.report';
import { useRequestPerformanceReport } from '@gitroom/frontend/components/performance/use.request.performance.report';
import { useRequestPerformanceCollect } from '@gitroom/frontend/components/performance/use.request.performance.collect';
import {
  formatNumber,
  PerformanceBreakdowns,
  PerformanceCard,
  PerformancePeople,
  PerformancePeriods,
  PerformanceReportCard,
  PerformanceSummary,
  PerformanceTopPosts,
} from '@gitroom/frontend/components/performance/performance.sections';

const dayOptions: PerformanceWindowDays[] = [7, 30, 90];
const COLLECT_POLL_MS = 15_000;
const COLLECT_WAIT_MS = 10 * 60_000;

type PendingCollect = {
  integrationId: string;
  snapshotAt: string | null;
  sawQueued: boolean;
};

export const Performance: FC = () => {
  const t = useT();
  const toaster = useToaster();
  const [days, setDays] = useState<PerformanceWindowDays>(30);
  const [selectedIntegrationId, setSelectedIntegrationId] = useState<string>();
  const [timezone, setTimezone] = useState('UTC');
  const { data: allIntegrations = [], isLoading: integrationsLoading } =
    useIntegrationList();
  const { data: channels, isLoading: channelsLoading } =
    usePerformanceChannels();
  const integrations = useMemo(() => {
    const providers = new Set(channels?.providers || []);
    return allIntegrations.filter((integration) =>
      providers.has(integration.identifier)
    );
  }, [allIntegrations, channels]);
  const groupedIntegrations = useMemo(
    () => groupChannelsByCustomer(integrations),
    [integrations]
  );

  useEffect(() => {
    setTimezone(getTimezone());
  }, []);

  useEffect(() => {
    const nextId = resolveChannelId({
      eligibleIds: integrations.map((integration) => integration.id),
      currentId: selectedIntegrationId,
      fallbackId: groupedIntegrations[0]?.values[0]?.id,
    });
    if (nextId !== selectedIntegrationId) {
      setSelectedIntegrationId(nextId);
    }
  }, [groupedIntegrations, integrations, selectedIntegrationId]);

  const selectedIntegration = integrations.find(
    (integration) => integration.id === selectedIntegrationId
  );
  const supported = !!selectedIntegration;
  const [collecting, setCollecting] = useState(false);
  const [pendingCollect, setPendingCollect] = useState<PendingCollect>();
  // The report the user just asked for: its chat asks the assistant to write it.
  const [writeReportId, setWriteReportId] = useState<string>();
  const shown = useRef({ integrationId: selectedIntegrationId, days });
  shown.current = { integrationId: selectedIntegrationId, days };
  const {
    data: performance,
    isLoading: performanceLoading,
    error: performanceError,
    mutate: mutatePerformance,
  } = usePerformance(
    supported ? selectedIntegrationId : undefined,
    days,
    timezone,
    collecting ? COLLECT_POLL_MS : 0
  );
  const {
    data: reportData,
    isLoading: reportLoading,
    mutate: mutateReport,
  } = usePerformanceReport(supported ? selectedIntegrationId : undefined, days);
  const { requestReport, isRequesting: requestingReport } =
    useRequestPerformanceReport(selectedIntegrationId);
  const { requestCollect, isRequesting: requestingCollect } =
    useRequestPerformanceCollect(selectedIntegrationId);

  const available = performance?.available ? performance : undefined;
  const queued =
    !!available &&
    (available.coverage.captureQueued || available.coverage.deepCaptureQueued);

  // A collection asked for here is over when new numbers arrive, when the
  // queue empties again, or after a while if neither is ever seen.
  useEffect(() => {
    if (
      !pendingCollect ||
      available?.integrationId !== pendingCollect.integrationId
    ) {
      return;
    }
    if (
      available.coverage.lastSnapshotAt !== pendingCollect.snapshotAt ||
      (pendingCollect.sawQueued && !queued)
    ) {
      setPendingCollect(undefined);
      return;
    }
    if (queued && !pendingCollect.sawQueued) {
      setPendingCollect({ ...pendingCollect, sawQueued: true });
    }
  }, [available, pendingCollect, queued]);

  useEffect(() => {
    if (!pendingCollect) {
      return;
    }
    const timer = setTimeout(
      () => setPendingCollect(undefined),
      COLLECT_WAIT_MS
    );
    return () => clearTimeout(timer);
  }, [pendingCollect?.integrationId, pendingCollect?.snapshotAt]);

  useEffect(() => {
    setCollecting(
      queued || pendingCollect?.integrationId === selectedIntegrationId
    );
  }, [pendingCollect, queued, selectedIntegrationId]);

  const writeReport = useCallback(async () => {
    try {
      const asked = shown.current;
      const result = await requestReport(days, timezone);
      // The user moved to another channel or period while it was starting.
      // The report is loaded, and offers to be written, when they come back.
      if (
        shown.current.integrationId !== asked.integrationId ||
        shown.current.days !== asked.days
      ) {
        return;
      }
      await mutateReport(result, { revalidate: false });
      if (result.report?.status === 'READY') {
        setWriteReportId(result.report.id);
      }
    } catch (error) {
      toaster.show(
        error instanceof Error
          ? error.message
          : t('performance_report_failed', 'The report could not be written.'),
        'warning'
      );
    }
  }, [days, mutateReport, requestReport, t, timezone, toaster]);

  const reportWriteSent = useCallback(() => setWriteReportId(undefined), []);

  const collect = useCallback(async () => {
    try {
      const result = await requestCollect();
      toaster.show(
        result.message ||
          t(
            'analytics_collection_started',
            'Analytics collection started. This may take a few minutes.'
          ),
        'success'
      );
      if (selectedIntegrationId) {
        setPendingCollect({
          integrationId: selectedIntegrationId,
          snapshotAt: available?.coverage.lastSnapshotAt || null,
          sawQueued: false,
        });
      }
      await mutatePerformance();
    } catch (error) {
      toaster.show(
        error instanceof Error
          ? error.message
          : t(
              'analytics_collection_failed',
              'Unable to start analytics collection'
            ),
        'warning'
      );
    }
  }, [
    available,
    mutatePerformance,
    requestCollect,
    selectedIntegrationId,
    t,
    toaster,
  ]);

  if (integrationsLoading || channelsLoading) {
    return (
      <div className="bg-newBgColorInner flex flex-1 items-center justify-center">
        <LoadingComponent />
      </div>
    );
  }

  const collectButton = (
    <Button
      secondary
      onClick={collect}
      loading={requestingCollect}
      disabled={requestingCollect || collecting}
    >
      {collecting
        ? t('performance_collecting', 'Collecting posts…')
        : t('performance_collect_180', 'Collect the last 180 days')}
    </Button>
  );

  return (
    <>
      <ChannelsSidebar
        integrationCount={integrations.length}
        showAddProvider={false}
      >
        {(collapsed) => (
          <ChannelMenu
            collapsed={collapsed}
            integrations={integrations}
            selectedIds={selectedIntegrationId ? [selectedIntegrationId] : []}
            onSelect={(integration) => {
              setLastChannelId(integration.id);
              setSelectedIntegrationId(integration.id);
            }}
          />
        )}
      </ChannelsSidebar>
      <main className="bg-newBgColorInner flex-1 overflow-y-auto p-[20px] text-textColor">
        <div className="mx-auto flex max-w-[1400px] flex-col gap-[20px]">
          <div className="flex flex-wrap items-center justify-between gap-[12px]">
            <div className="flex min-w-0 items-center gap-[10px]">
              {selectedIntegration && (
                <ImageWithFallback
                  fallbackSrc="/no-picture.jpg"
                  src={selectedIntegration.picture || '/no-picture.jpg'}
                  className="rounded-[8px]"
                  alt={selectedIntegration.identifier}
                  width={36}
                  height={36}
                />
              )}
              <div className="min-w-0">
                <h2 className="truncate text-[20px] font-[600]">
                  {selectedIntegration?.name || t('performance', 'Performance')}
                </h2>
                {selectedIntegration && (
                  <p className="truncate text-[13px] text-newTableText">
                    {selectedIntegration.display ||
                      selectedIntegration.identifier}
                  </p>
                )}
              </div>
            </div>
            {supported && (
              <div className="flex rounded-[8px] bg-btnSimple p-[4px]">
                {dayOptions.map((option) => (
                  <button
                    key={option}
                    className={clsx(
                      'rounded-[6px] px-[12px] py-[6px] text-[13px]',
                      days === option && 'bg-newBgColorInner shadow-sm'
                    )}
                    onClick={() => setDays(option)}
                  >
                    {option} {t('performance_days', 'days')}
                  </button>
                ))}
              </div>
            )}
          </div>

          {integrations.length === 0 && (
            <PerformanceCard>
              <p className="py-[24px] text-center text-[14px] text-newTableText">
                {t(
                  'performance_no_channels',
                  'No channel here has Performance yet. Add a channel that supports it to see how its posts do.'
                )}
              </p>
            </PerformanceCard>
          )}

          {supported && performanceLoading && (
            <div className="flex flex-1 items-center justify-center py-[48px]">
              <LoadingComponent />
            </div>
          )}

          {supported && !performanceLoading && performanceError && (
            <PerformanceCard>
              <p className="py-[24px] text-center text-[14px] text-red-500">
                {t(
                  'performance_load_failed',
                  'Performance could not be loaded. Try again in a moment.'
                )}
              </p>
            </PerformanceCard>
          )}

          {!!available && !available.coverage.collectedPosts && (
            <PerformanceCard
              title={t('performance_empty_title', 'No posts collected yet')}
              description={t(
                'performance_empty_description',
                'This page is built from your posts and their numbers, collected once a day. Collect the last 180 days now to fill it. This reads each post once, and a platform that charges for reading posts will charge for it.'
              )}
            >
              <div>{collectButton}</div>
            </PerformanceCard>
          )}

          {!!available && !!available.coverage.collectedPosts && (
            <>
              <PerformanceSummary performance={available} />
              <PerformanceReportCard
                report={reportData?.report}
                loading={reportLoading}
                requesting={requestingReport}
                onRequest={writeReport}
              >
                {!!reportData?.report && !!selectedIntegrationId && (
                  <PerformanceChat
                    report={reportData.report}
                    integrationId={selectedIntegrationId}
                    days={days}
                    timezone={timezone}
                    write={writeReportId === reportData.report.id}
                    onWriteSent={reportWriteSent}
                  />
                )}
              </PerformanceReportCard>
              {available.summary.posts ? (
                <>
                  <PerformancePeriods performance={available} />
                  <PerformanceBreakdowns performance={available} />
                  <PerformanceTopPosts performance={available} />
                </>
              ) : (
                <PerformanceCard>
                  <p className="py-[24px] text-center text-[14px] text-newTableText">
                    {t(
                      'performance_no_posts_in_period',
                      'No posts in this period.'
                    )}
                  </p>
                </PerformanceCard>
              )}
              <PerformancePeople performance={available} />
              <PerformanceCard
                title={t('performance_about', 'About these numbers')}
              >
                <p className="text-[13px] text-newTableText">
                  {formatNumber(available.coverage.collectedPosts)}{' '}
                  {t('performance_posts_collected', 'posts collected.')}{' '}
                  {available.coverage.lastSnapshotAt &&
                    `${t(
                      'performance_last_collected',
                      'Last collected'
                    )} ${newDayjs(available.coverage.lastSnapshotAt).format(
                      'MMM D, YYYY h:mm A'
                    )}.`}{' '}
                  {t(
                    'performance_about_description',
                    'Replies and reposts you make are not counted as posts. Numbers are collected once a day: the last 7 days every day, 30 days on Sundays and 180 days on the 1st. Older posts that have not been collected are missing until then.'
                  )}{' '}
                  {t(
                    'performance_collect_cost',
                    'Collecting the last 180 days now reads each post again, and a platform that charges for reading posts will charge for it.'
                  )}
                </p>
                <div>{collectButton}</div>
              </PerformanceCard>
            </>
          )}
        </div>
      </main>
    </>
  );
};

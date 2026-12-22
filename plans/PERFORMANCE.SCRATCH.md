# Post++ Performance page (X first)

## Context

On 2026-12-21 I read Sean's X posts by hand in Chrome and wrote a report: volume against results per week, which kinds of post travel, who he replies to, and what to change. He wants that report inside Post++, for each channel, kept current from the analytics the app already collects.

What the code already gives us for X:

- A daily snapshot of every original post with impressions, likes, replies, reposts, quotes and bookmarks (`ChannelAnalyticsPostMetricSnapshot`, written by `channel-analytics-snapshot.activity.ts`). Window: 7 days daily, 30 days on Sundays, 180 days on the 1st.
- Inbound likes and replies, and Sean's own outbound replies, each with the other person (`ChannelInteractionEvent`, `ChannelAudienceMember.followersCount`).
- Which pipeline a post came from (`Post.pipelineQueueItem.pipeline`).

What is missing: snapshots hold numbers only, with no text, time or kind of post; nothing reads per-post values back; there is no page.

Decisions Sean made: X first; a "Performance" entry in the sidebar below Followers; numbers plus an AI-written "what to change" section from a reasonably powerful model; for replies, "who you reply to" is enough.

My assumptions (say if any is wrong):

- "Performance tab" means a new sidebar item directly below Followers, at `/performance`.
- The AI report is made only when someone presses a button, never on a schedule, so it spends money only when asked. One report per channel per day (snapshots change once a day).
- Model: OpenAI `gpt-5.2`, the strongest model the app already calls (`load.tools.service.ts`), through the existing `OPENAI_API_KEY`. `PERFORMANCE_REPORT_MODEL` in `.env` overrides it.

## Stage 1: save facts about each post

- [x] **Schema** (`libraries/nestjs-libraries/src/database/prisma/schema.prisma`) plus a hand-written SQL migration in `migrations/` in the style of `20261211100000_pipeline_queue_item_skipped_integrations`:
  - `ChannelAnalyticsPost`: `organizationId`, `integrationId`, `externalPostId`, `publishedAt`, `url`, `content`, `media` (Json list of `image` / `video`), `hasLink`, `quotedExternalPostId`, `metrics` (Json, latest lifetime value per metric key), `metricsAt`. Unique on `[integrationId, externalPostId]`, index on `[integrationId, publishedAt]`.
  - `ChannelAnalyticsSyncState.requestedWindowDays Int?` for a one-off deep capture.
  - `ChannelPerformanceReport`: `organizationId`, `integrationId`, `windowDays`, `status` (PENDING / READY / FAILED), `model`, `snapshotAt`, `input` Json, `report` Json, `error`, `requestedByUserId`, timestamps. Index on `[integrationId, createdAt]`.
- [x] **Capture format** (`integrations/social/social.integrations.interface.ts`): add optional `posts?: ChannelAnalyticsPostFacts[]` to the `post_lifetime` page, and `postFacts?: boolean` on `ChannelAnalyticsSnapshotCapability`. Generic, so other channels can fill it in later.
- [x] **X provider** (`x.provider.ts`, `captureAnalyticsSnapshot` near line 4250): in the existing `client.v2.tweets` lookup also ask for `created_at`, `text`, `note_tweet`, `attachments`, `referenced_tweets`, `entities`, with `attachments.media_keys` and `media.fields: type`. No extra API calls. Return `posts` and set `postFacts: true`.
- [x] **Persist** (`channel-analytics.service.ts` `persistCapturePage`, `channel-analytics.repository.ts` `persistPostLifetimePage`): validate facts, upsert `ChannelAnalyticsPost`, and write the page's values into `metrics` / `metricsAt`.
- [x] **Deep capture**: `captureWindowDays()` in the activity uses `requestedWindowDays` when set (activity parameters stay as they are, so no new workflow version); `writeSuccessfulState` clears it. `requestCapture` takes an optional `windowDays`.
- [x] `IntegrationManager.getPerformanceIntegrations()` beside `getAnalyticsSnapshotIntegrations()`.

## Stage 2: the numbers

New `ChannelPerformanceService` in `database/prisma/channel-analytics/`, registered in `database.module.ts`. Queries go in the existing repositories, Prisma only.

- [x] `ChannelAnalyticsRepository.getPerformancePosts(org, integration, from, to)`: `ChannelAnalyticsPost` rows, joined in code to `Post` by `releaseId` for `creationMethod` and pipeline name.
- [x] `ChannelInteractionRepository`: inbound likes by person for the window; outbound replies with the other person's `followersCount`; whether they replied back in the same conversation.
- [x] `getPerformance(org, integrationId, days, timezone)` returns:
  - summary: posts, posts per day, median and total impressions and likes, follower change
  - per week: posts, median likes, median impressions, totals
  - by kind (quote, video, image, link, text; first match wins), by length, by time of day, by day of week, by pipeline (including "posted on X")
  - top 10 posts
  - likers: distinct people, share of likes from the top 10 and top 20, share from non-followers
  - replies: count, per day, distinct people, most-replied-to, split by the other person's follower size, reply-back rate
  - coverage: first and last snapshot, posts without facts, interaction tracking state
- [x] DTOs in `dtos/analytics/`; `PerformanceController` at `/performance` (`channels`, `:integrationId`), added to `api.module.ts`. Window 7 / 30 / 90 like `DashboardAnalyticsDto`.

## Stage 3: the AI report

- [x] `OpenaiService.generatePerformanceReport(input)` in `openai/openai.service.ts`, following `rerankTriageCandidates`: `chat.completions.parse` with `zodResponseFormat`. Output: headline, "what the numbers say" items, ordered changes (each with its evidence), and limits.
- [x] Input: the Stage 2 numbers, about 60 posts with text and numbers (best, worst and a spread), the channel strategy (`resolveChannelStrategy`) and the channel's context documents. Prompt rules: use only supplied numbers, label inferences, order by impact, plain words.
- [x] `channel-performance-report.activity.ts` and `channel-performance-report.workflow.v1.ts` in `apps/orchestrator`, registered in `app.module.ts` and `workflows/index.ts`. Started from the service like `refreshTokenWorkflow` in `refresh.integration.service.ts`, with workflow id `channel-performance-report-<integrationId>`.
- [x] Endpoints: `GET /performance/:integrationId/report` (latest) and `POST` (start one). Refuse when a report already exists for the latest snapshot.
- [x] Add `PERFORMANCE_REPORT_MODEL` to `.env.example`.

## Stage 4: the page

- [x] Sidebar item after Followers in `apps/frontend/src/components/layout/top.menu.tsx`; routes `app/(app)/(site)/performance/page.tsx` and `[integrationId]/page.tsx`.
- [x] `components/performance/`: `performance.component.tsx` inside `ChannelsSidebar` (`launches/channels.sidebar.tsx`), one SWR hook per file with `useFetch` (pattern: `pipelines/use.pipeline.list.ts`), a 7 / 30 / 90 switch, and sections for summary, weeks (chart.js, as in `analytics/chart-social.tsx`), one shared breakdown table, top posts, likers, replies, and the report with its Generate button and a pending state.
- [x] Empty state for a channel with no facts yet: explain, and offer "Collect the last 180 days" (calls the deep capture).
- [x] Colors and spacing from `colors.scss`, `global.scss` and the tailwind config; all words through `useT`.

## Stage 5: docs, tests, checks

- [x] `apps/frontend/src/help/performance.md` (the help pages' real folder; `docs/help` is a generated copy), links from `followers.md` and `dashboard.md`, `pnpm help:build` and `pnpm docs:build:nav`; short entries in `docs/features.md`, `database.md`, `backend-api.md`, `workflows.md`.
- [x] Specs beside the code: X capture (`x.provider.analytics.spec.ts`), service and repository, `openai.service.spec.ts`, the new workflow and activity, the page components. Add new spec paths to `jest.pipelines.config.js` where its list does not already cover them.
- [x] `pnpm exec prettier --write` and `pnpm typecheck:changed` while working; one `pnpm check` at the end. Result on 2026-12-21: lint, format and typecheck pass; 1,398 tests pass and 1 fails. The failing one is `apps/frontend/src/components/platform-analytics/render.analytics.spec.tsx` ("loads dashboard analytics for the selected integration": it imports the testing library inside a test). It fails the same way with this work's one change to `chart-social.tsx` taken out, so it was already broken, and it was left alone.
- [x] A final pass by a second agent comparing the new code with nearby existing code, as the repo's AGENTS.md asks.

## What changed from the plan while building (2026-12-21)

- **One page, not two routes.** The page is `/performance` only. The channel is picked in the sidebar and remembered, like the Dashboard. There is no `[integrationId]/page.tsx`.
- **Reports are per period.** One report for each of 7, 30 and 90 days per collection, not one per channel per day. The workflow id is `channel-performance-report-<reportId>`.
- **The help page lives in `apps/frontend/src/help`.** `docs/help` is copied from there by `pnpm docs:build:nav`. Running it also refreshed three copies that were already out of date (`agent.md`, `pipelines.md`, `settings.md`).
- **The migration was generated, not hand-written:** `prisma migrate diff` between the old and new schema files, with no database involved.
- **Day boundaries.** Periods are counted in whole local days, named first and then read in the viewer's timezone, so a clock change inside the period does not shift a boundary by an hour. A test caught this.

## What the second agent's review changed (2026-12-21)

- **A report is paid for once.** A lock in Redis lets one request through for a channel and period (5 minutes), and another lets one worker write a given report. A request that never finished is closed before a new one starts, the worker refuses a report older than 15 minutes, and the workflow itself stops after 15 minutes.
- **The report endpoint asks for the AI permission**, like the Agent endpoints (`Sections.AI`).
- **Report writes are scoped to the organization** and only touch a report that is still pending.
- **The page never shows the AI provider's own error text.** It goes to the log.
- **"Collecting posts…" can no longer stick.** It ends when new numbers arrive, when the queue empties, or after 10 minutes.
- **Only channels that support Performance are listed**, as on the Followers page.
- **The deep capture call moved into the service** (`requestDeepCapture`), and the workflow start carries the organization search attribute like the others.
- **The second "Collect the last 180 days" button** (under "About these numbers") now says that a platform that charges for reading posts will charge for it.
- Left as they are, on purpose: the model comes from `PERFORMANCE_REPORT_MODEL` (default `gpt-5.2`) while other calls use `gpt-4.1`, because a stronger model was asked for; the length groups use 100 and 280 characters for every channel.

## What could not be checked on this machine

- **The local database was left alone.** It has no `_prisma_migrations` table (it is kept with `prisma db push`) and is months behind the schema. Bringing it up to date would create 4 tables but also drop 21 tables that are not in the Prisma schema, so `pnpm prisma-migrate-deploy` is the wrong tool there and `db push` is destructive. Verification step 1 was not run.
- **No live look at the page.** The backend's port 3000 was in use by another project's dev server, Temporal was not running, and sign-in is by passkey. Verification steps 3 to 6 (the page in Chrome, a real 180-day collection, the comparison with the hand count, a real report) are still to do, after a deploy or on a working local stack.
- **The backend will not start without Temporal** (it stops at startup when port 7233 is closed), and no Temporal server is installed here, so a try at running it on another port against a scratch database ended there.
- **Checked on a scratch database instead** (made beside the dev one, filled with made-up posts, dropped afterwards): the migration file, applied to the old schema, gives exactly the new schema; and the real queries ran for 7, 30 and 90 days, an empty channel, an unsupported channel, a report written and read back, and a request from another organization, which was refused.
- What was checked as well: specs for the X capture, the capture service and repository, the performance service (windows, weeks, kinds, hours, sources, likers, replies, reports), the OpenAI call, the workflow, the snapshot activity's window, and render tests of every page section.

## Not in this plan

- Other channels (they capture account totals only today).
- Likes on Sean's own replies.
- The dashboard's daily chart dropping what a post earns before its first snapshot.
- Scheduled reports, and profile checks (pinned post, bio, link).

## Verification

1. `pnpm prisma-migrate-deploy` on the dev database, then `pnpm dev`.
2. Specs pass and `pnpm check` is clean.
3. In the Chrome tab, open `http://localhost:4200/performance`: the sidebar item shows below Followers, an X channel lists, and the empty state appears before any capture.
4. If the dev database has a connected X channel, press "Collect the last 180 days", wait for the capture, and confirm the tables fill. If it has none, say so and check this step after Sean deploys.
5. Against the live @headzoo data, compare with the hand count from 2026-12-21: the "center a div" post tops the list at about 1,650 likes, text posts beat quote posts on median likes, and replies run at about 24 a day.
6. Press Generate once: the report goes pending, then shows, quotes only numbers from the page, and the button stays off until the next snapshot.

No commits; Sean does those.

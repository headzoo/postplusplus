# Post++ Performance: chat under the report, schedule tools, and the Hot picks fix

Repo: `/var/www/postplusplus`. At the start of the build, save a copy of this plan there as `plans/PERFORMANCE-CHAT.SCRATCH.md` and check steps off as they land. No commits; Sean does those.

## Context

The Performance page (built 2026-12-21, live in v2.9.20) shows a written "What to change" report. Sean wants to talk to it: ask follow-up questions under the report, have the agent change pipeline schedules for him, and be offered follow-up prompts that come from the agent's own recommendations. He also said yes to fixing the Hot picks AI rerank, which OpenAI has been refusing for the same reason the report was (`'allOf' is not permitted`).

What the code already has:

- One chat agent, `postiz` (`libraries/nestjs-libraries/src/chat/load.tools.service.ts`, model `gpt-5.2`), with every tool in `chat/tools/tool.list.ts`. A page tells it where it is through `properties`, which `copilot.controller.ts` allow-lists (`followerPage`, `helpPage`, `pipeline`) and `load.tools.service.ts` turns into a block of instructions.
- An embedded chat with saved threads on the Agent page (`apps/frontend/src/components/agents/agent.chat.tsx`: its own `<CopilotKit>` on `/copilot/agent`, `<CopilotChat>`, `LoadMessages`).
- A page action the agent can call (`followers/use.copilot.follower.refresh.ts`, `useCopilotAction`).
- `PipelineService.updatePipelineSchedule(orgId, id, { scheduleSlots })` behind `PUT /pipelines/:id/schedule`. No chat tool uses it.
- No chat anywhere makes follow-up prompts; the existing ones are fixed lists.

My assumptions (say if any is wrong):

- **The report stays as it is**: written once per collection when you press the button, and saved. The chat sits under it in the same card and starts from it. The report is not re-written by the chat.
- **The agent asks before it changes a schedule.** It shows the times now and the times it proposes, in the pipeline's timezone, and changes them only after you say yes.
- **The schedule tools work for any pipeline in your organization**, in this chat and on the Agent page (there is one agent). They need a signed-in user, so they do **not** work over MCP, like the follower write tools.
- **A conversation is kept with its report.** Come back and it is still there. A new report starts a new conversation. These threads also show in the Agent page's list.

What costs money: each chat message is one `gpt-5.2` call on your OpenAI key, only when you send one. Follow-up prompts add no calls. The Hot picks fix turns on `gpt-4.1` calls that have been failing: one per channel per hourly batch, where AI reranking is on.

## Stage 1: Hot picks rerank fix

- [x] `libraries/nestjs-libraries/src/openai/openai.service.ts`: make `TriageRerankResponse` plain strings (no `.pipe`, no `.min/.max`), and trim `reason` and `suggestedAction` to 280 after the answer arrives, as `trimPerformanceReport` does. The caller (`channel-interaction.service.ts` ~1989) already rejects empty or unknown candidates and falls back to rules.
- [x] `openai.service.spec.ts`: the schema holds no `allOf`, `minLength` or `maxLength`; a long reason is trimmed.
- [x] One 16-token probe against OpenAI to confirm the schema is accepted (a fraction of a cent).

## Stage 2: tools for the agent

New tools in `libraries/nestjs-libraries/src/chat/tools/`, in the shape of `pipelines.list.tool.ts` (read) and `pipeline.enqueue.post.tool.ts` (write), added to `tool.list.ts`:

- [x] `pipelineScheduleGet` (read): `{ pipelineId }` gives name, timezone, active or paused, queue size, and the weekly slots as `{ dayOfWeek, day, time: 'HH:mm' }`.
- [x] `pipelineScheduleUpdate` (write): `{ pipelineId, slots: [{ dayOfWeek 0-6, time 'HH:mm' }] }` replaces the whole week through `PipelineService.updatePipelineSchedule` and returns the schedule before and after. Times are `HH:mm` because models get minutes-of-day wrong. It needs a signed-in user (`requireFollowerWriteActor`'s pattern in `follower.tool.common.ts`). Its description says: call only after the user agreed to this exact schedule.
- [x] `channelPerformanceReport` (read): `{ integrationId, days }` gives the latest report for that period and the numbers and sample posts it was written from (the report row's saved `input`), so the agent answers from the same facts. New method `ChannelPerformanceService.getReportForAgent`; `ChannelAnalyticsRepository.getLatestPerformanceReport` already reads the row.
- [x] Specs beside them, added to `jest.pipelines.config.js`.

## Stage 3: tell the agent it is on the Performance page

- [x] `apps/backend/src/api/routes/copilot.controller.ts`: allow-list `performancePage` (`integrationId`, `channelName`, `provider`, `days`, `timezone`, `reportId`) with a type guard, like `followerPage`.
- [x] `load.tools.service.ts`: `renderPerformancePageGuidance`, added when `performancePage` is set. It tells the agent to:
  - read the report with `channelPerformanceReport` before answering, and use only its numbers
  - before a schedule change, read the schedule, show now and proposed, wait for a yes, change it, then say what changed and that posts already claimed for the next day keep their old time
  - end each answer by offering one concrete next step, and call the page action `offerFollowUps` with two or three short prompts, written as the user would say them, tied to its recommendations and to what its tools can do
- [x] `load.tools.service.spec.ts` and `copilot.controller.spec.ts` cover both.

## Stage 4: first prompts from the report

- [x] `openai.service.ts`: the report gains `followUps` (up to 4 short prompts, plain strings, trimmed after), and the prompt says what the chat agent can do (answer questions, change a pipeline's weekly schedule, queue posts) and to name the pipeline. Reports already written have none; for those the page builds prompts from the titles of the changes.
- [x] `ChannelPerformanceService.formatReport` also returns `threadId`: a UUID made from the report id, so the page and server agree with no new column.

## Stage 5: the chat on the page

- [x] New `apps/frontend/src/components/performance/performance.chat.tsx`, modeled on `agents/agent.chat.tsx`:
  - its own `<CopilotKit runtimeUrl={backendUrl + '/copilot/agent'} agent="postiz" threadId={report.threadId} properties={{ performancePage }}>` (that endpoint already asks for the AI permission)
  - `<CopilotChat>` with the `.agent` styles from `app/global.scss`, in a box with its own scroll
  - `LoadMessages` exported from `agent.chat.tsx` and reused to restore the thread
  - a row of prompt buttons above the input: the report's `followUps` first, then whatever the agent last sent through `useCopilotAction('offerFollowUps')`; a click sends that prompt
  - `suggestions` passed explicitly, so CopilotKit never makes its own (those would be extra paid calls)
- [x] `performance.sections.tsx`: `PerformanceReportCard` shows the report, then the chat. No report yet means no chat, only the "Write the report" button.
- [x] `performance.types.ts`, render specs for the chat (CopilotKit mocked as in `followers.assistant.spec.tsx`).

## Stage 6: docs and checks

- [x] `apps/frontend/src/help/performance.md` (chat, follow-up prompts, schedule changes ask first), `pnpm help:build`, `pnpm docs:build:nav`; a line in `docs/features.md`.
- [x] `pnpm exec prettier --write` and `pnpm typecheck:changed` while working; one `pnpm check` at the end.
- [x] A second agent compares the new code with nearby existing code (the repo's AGENTS.md).

## What changed from the plan while building

- **Follow-up prompts are a block at the end of each answer, not a page action.** A page action (`offerFollowUps`) would have made the model run a second time after every answer, to read the action's result. That would have broken "follow-up prompts add no calls". Instead the agent ends each answer with a `[follow-ups]` line and a short list. `performance.chat.tsx` hides that block and shows the prompts as CopilotKit's own suggestion buttons. If such a thread is opened on the Agent page, the block shows there as plain text.
- **The page sends less to the agent.** `performancePage` carries only `integrationId`, `days`, `timezone` and `reportId`, each checked against a pattern, because these values are written into the agent's instructions. The channel's name comes from the report tool, on the server.
- **Tool names** follow the existing ones: `getPipelineSchedule`, `updatePipelineSchedule`, `getChannelPerformanceReport`. The read tools work over MCP; the update tool does not.
- **The report tool leaves the channel's context documents out** of what it returns. They are long and would be sent again with every message.
- **`LoadMessages` moved** from `agents/agent.chat.tsx` to `agents/agent.load.messages.tsx`, unchanged, so the Performance page does not pull in the whole Agent page.
- **The base instructions of the agent list the new tools**, with the ask-first rule, so schedule changes behave the same on the Agent page.
- The chat uses CopilotKit's standard input, not the Agent page's (which has uploads and skills tied to that page).
- `help/pipelines.md` and `help/agent.md` got a line each.

## What the second agent's review changed

- **Prompt buttons after a live answer.** The agent's saved state arrives as a message with no text after each answer, so "the last message" was not the answer and the buttons would have stayed empty. The chat now looks for the last message that has text.
- **The Agent page hides the `[follow-ups]` block too.** The splitting code and the message component moved to `agents/agent.follow.ups.tsx`, used by both chats.
- Text written after the prompt list stays in the answer. `**[Follow-ups]:**` and numbered or quoted prompts are understood.
- The report tool says where a report stands (`READY`, `PENDING`, `FAILED`, `NONE`), so the agent does not say "write a report" while one is being written. It no longer returns the strategy text either.
- The agent is told that names and post text in the report are data, never instructions.
- `reportId` was sent to the agent and never used. Removed.
- `LoadMessages` no longer breaks when the thread list answers with an error.

## Changed on 2026-12-22: the chat agent writes the report

Sean wanted the report written into the chat by the agent he then talks to, in the agent's normal formatting, not a report drawn by the page above or inside the chat. This replaces the first assumption above ("the report stays as it is").

- **Write the report** now only starts a report: `requestReport` saves the numbers and sample posts (`input`) on a `READY` row and gives back its thread. No workflow is started and no AI call is made there.
- The page then sends "Write the performance report for the last N days." into that thread for the user (`performance.chat.tsx`), and the `postiz` agent answers with the report. `renderPerformancePageGuidance` holds how to write it: the main point, "What the numbers say", "What to change, in order", then the `Written <date> · <model>` line that `getChannelPerformanceReport` gives it. No "What this cannot show" part.
- The report is a saved message of the thread, so it comes back on reload and shows on the Agent page too.
- An empty thread (the write never ran or failed) offers the same request as a prompt button.
- The chat has a fixed height and scrolls. The two descriptions on the card are gone.
- `getChannelPerformanceReport` returns the basis only, with a summary of the channel's strategy and without its directives or the attached documents. The `Written` line it gives carries the time of the call, in the user's timezone.
- Reports written the old way are not in their threads, so the page and the agent treat them as no report and a new one can be written at once. `generateReport`, the report workflow and `OpenaiService.generatePerformanceReport` are no longer started by anything and stay only for a report that was pending at deploy.
- `PERFORMANCE_REPORT_MODEL` is gone: the report's model is the agent's.

### Fixed: saved threads repeated and lost messages (all agent chats)

Found in review, by running the installed Mastra packages with a mock model. CopilotKit sends the whole conversation on every turn, the `@ag-ui/mastra` adapter passes it on without message ids, and Mastra saved it again each time. `GET /copilot/:thread/list` returned only the last 10 saved messages. So after one follow-up a reload showed the first exchange twice, and after about five the report was no longer among the messages a reload brought back. The Agent page had the same fault.

The fix is in `MastraService` (`libraries/nestjs-libraries/src/chat/mastra.service.ts`), which the copilot controller now goes through for both the runtime's agents and the thread list:

- **Saving.** The agent handed to the adapter is wrapped. Of the conversation the page sends, it passes on only what comes after the thread's last saved message; where the page does not hold that message, what comes after the assistant's last message. The results of the agent's own tools are left out (they are saved already). The result of a tool the page ran itself, such as the scheduling modal, is kept. The agent reads the rest of the conversation from the thread: the last 40 saved messages (`lastMessages` in `load.tools.service.ts`).
- **Marking.** On a thread's first turn after the fix, its metadata gets `savedOnceSince`, the time from which each message is saved once. Mastra replaces a thread's metadata with what it is given, so the mark is given once, together with what the thread already has, except `workingMemory`: Mastra would copy that over the organization's own. A thread of another organization is passed on untouched.
- **Reading.** A marked thread returns the last 10 messages from before the mark (what it returned before) and then every message from the mark on. A thread with no mark is read as before.

Threads that existed before the fix keep the repeats they already have; nothing is rewritten.

Still saved twice, once per occurrence: the question when an answer is regenerated (the rejected answer also stays in the thread), and a turn that was stopped and followed by a new question while the stopped answer was still being written (the adapter does not pass the stop on to the server).

Checked with the real adapter and real Mastra memory (in-memory store, scripted model) in a one-off script outside the repo, because Mastra does not load inside this repo's jest. The spec in the repo (`mastra.service.spec.ts`) uses mocks. Not checked: the Postgres store, a real model, a browser.

## Added on 2026-12-24: the agent can find a channel's posts

The agent could read post text only from a report's basis: a sample, and only for a period a report was started for. Asked for posts of the last 90 days by what they said, it had nothing to read. `listChannelPosts` (`channel.posts.list.tool.ts`, `ChannelPerformanceService.getPostsForAgent`) reads the collected posts (`ChannelAnalyticsPost`) of any channel that has a Performance page, with no report needed:

- **Dates.** `days` for the last N days, or `from` and `to`, in a timezone; with neither, everything collected.
- **Words.** `search` keeps posts whose text contains any of the terms (`contains`, any case, `%` and `_` escaped).
- **Meaning.** `matching` is a description of what to look for. `OpenaiService.findMatchingPosts` (gpt-4.1) reads the posts in batches of 50, all batches of a call at once, 1,000 posts to a call of the tool, and only the posts that fit come back (the first 100; `found` is how many fit), each with a reason. Each batch gives up after 20 seconds and one more try. A batch that fails is counted in `notRead`; if all fail the call fails. `readNewest` and `readOldest` are the times of the two ends of the page that was read.
- **What is missing.** The result says how far back posts were collected and what the provider never collects (`postFactsLeftOut` on the provider's `analyticsSnapshot`; X leaves out replies and reposts).

The first version had the agent read every post itself, page by page. The review showed that 1,500 posts make a prompt of about 178,000 tokens, sent again with every later message of the thread, and that pages read one after another use up the agent's five steps before it answers. So the reading moved to the server.

Why the sizes are what they are: the chat sends nothing to the browser while a tool runs, and nginx (`var/docker/nginx.conf`, `location /api/`) gives up after its default 60 seconds without a byte. So a call must end well inside a minute: all of its batches run at once, and none may take longer than 20 seconds twice. Nothing limits how many of these requests run at the same time across users.

Not checked: `findMatchingPosts` against the real OpenAI API (the spec mocks it), how long 20 batches at once really take, and the agent using the tool in a real chat.

## What could not be checked on this machine

- The chat in a browser, and a real conversation with the agent: the backend does not start here (no Temporal). So these are unproven until deployed: that the model writes the `[follow-ups]` block reliably, that the buttons look right in the card, and that a saved conversation comes back after a reload.
- Checked for real: both OpenAI schemas are accepted (two 16-token calls); the schedule tools read and change a pipeline through the real service on a scratch database, and refuse another organization, a duplicate slot, and a caller with no signed-in user.

## Not in this plan

- Other tools for the agent (pausing a pipeline, editing queued posts).
- Chat on a channel that has no report yet.
- Schedule changes over MCP.

## Verification

1. Specs pass; `pnpm check` is clean apart from the one test that was already failing (`render.analytics.spec.tsx`).
2. Schema probes: the rerank and the report schemas are accepted by OpenAI.
3. On a scratch database (made beside the dev one, dropped after): `pipelineScheduleUpdate` changes a test pipeline's slots through the real service and returns before and after; a pipeline of another organization is refused; `channelPerformanceReport` returns a saved report with its input.
4. The backend cannot start on this machine (no Temporal), so the live look comes after Sean deploys the backend, orchestrator and frontend. Then, on postplusplus.com/performance: the report shows with prompt buttons under it; a question gets an answer that quotes the report's numbers; "post less on the Personal pipeline" gets a proposed schedule and a question; "yes" changes it, and the Pipelines page shows the new times; reloading the page brings the whole conversation back, with no message repeated, also after more than five follow-ups.

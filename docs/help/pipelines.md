# Pipelines

A Pipeline is a recurring publishing system for a **fixed set of channels** and a **timezone**. You define weekly slots, queue content **without picking dates**, and Post++ projects each queued item onto the next free slot. Optional **Pipeline autopost** watches RSS feeds and appends new items to that queue.

Open **Pipelines** from the main navigation. This is different from scheduling each post yourself on the [Calendar](/help/calendar#scheduling).

## What Pipelines are

One Pipeline combines three pieces:

| Piece           | Where                                           | Role                                      |
| --------------- | ----------------------------------------------- | ----------------------------------------- |
| Recurring slots | **Weekly schedule** on the Pipeline detail page | Day/time windows in the Pipeline timezone |
| Queued content  | **Queue**                                       | Ordered posts waiting for slots           |
| RSS → queue     | **Pipeline autopost**                           | Feed watchers that enqueue new items      |

In-app: _Schedule recurring posting slots for a fixed set of channels. Queue content without picking dates — the server projects the next available slot in the Pipeline timezone._

## Create and edit a Pipeline

1. Click **Create Pipeline**.
2. Set **Pipeline name**, **Timezone**, **Pipeline color**, and **Channels**. For a Discord channel, also choose the channel in your server that this Pipeline posts to. Every post in the Pipeline uses it, unless you pick another one for a post in the composer.
3. Optionally attach [context documents](/help/docs#use-with-pipelines).
4. Optionally attach up to **three reference images** from your [media library](/help/media) (images only, not videos).
5. **Save** — toast **Pipeline created successfully**.

Creating a Pipeline does **not** add weekly slots yet. Open the card’s **Schedule** button (detail page) to configure times.

On the list you can **Edit**, **Delete**, pause/resume with the slider (**Active** / **Paused**), and filter by channel in the left sidebar. Empty: **No Pipelines yet**. Channel filter empty: **No Pipelines for this channel**.

## Weekly schedule

On `/pipelines/[id]`:

1. Open **Weekly schedule**.
2. Hover an hour and click **+** (top of hour; optionally add `:30` afterward).
3. Click a pill to **Edit slot time**, set the minute, **Apply**.
4. Drag to move; use **X** to remove.
5. Click **Save** (required)—**Reset** discards unsaved edits.

Times use the **Pipeline timezone**. Conflict toast: **A slot already exists at this time for this day.**

The assistant can also change a schedule for you, in the chat of a [Performance report](/help/performance#ask-about-the-report) or on the [Agent](/help/agent) page. It shows the schedule now and the one it proposes, and changes it only after you agree.

## Queue content without picking dates

From the post composer on the [Calendar](/help/calendar#scheduling):

1. Choose publishing mode **Pipelines** (active Pipelines only; otherwise **No active Pipelines** / **Create Pipeline**).
2. Channels lock to the Pipeline’s set; the date picker becomes the projected next slot.
3. Click **Add to Pipeline** — toast **Added to Pipeline**.

There is no “add blank item” button on the Queue panel itself; content enters through the composer, RSS autopost, or the public API.

## Manage the queue

On the Pipeline detail **Queue**:

- Drag or use ↑↓ to reorder; **Shuffle** randomizes order.
- Menu: **Edit**, **Now**, **Schedule**, **Copy to**, **Remove**, **Delete**, and **Move to…** (only Pipelines with the **same channel set**).
- **Copy to** opens a modal to pick another Pipeline with the same channels. The post is **cloned** into that Pipeline’s queue (end of queue → next projected slot). The original stays put.
- Statuses include queued, publishing, published, and failed. Each status appears in its own panel, with the newest publishing, failed, and published items first.
- For **published** items, **Edit**, **Now**, and **Schedule** stay available. **Schedule** clones the content into a new queue entry at the **end of the queue** for the next projected Pipeline slot; the original published item stays in Pipeline history. **Now** publishes immediately and removes the item from Pipeline history. **Remove** and **Delete** stay unavailable for published history.
- Cards show **Pipeline time:** for the projected slot.

**Remove** takes the item out of the Pipeline but keeps posts as drafts. **Delete** soft-deletes the channel posts. **Publish now** detaches and publishes immediately. Drag a projected item onto the calendar to pin it to an exact time (detaches from the Pipeline). Scheduling a published item clones it back into the queue for the next available recurring slot while keeping the published history entry.

## Loop the queue

Turn on **Loop queue** in the **Queue** header to keep a Pipeline posting after its queue runs out. When the queue is empty, the posts it published go back in, in the same order, and the cycle starts again.

- Only posts that go out **after you turn it on** are looped. Older published posts stay in history.
- Posts that **failed** come back too, and are tried again on the next pass.
- **Not looped:** posts from Pipeline autopost, posts with their own repeat interval, posts you deleted, and posts a [Rule](/help/rules) removed from the platform.
- New posts join the end of the current queue and are part of later passes.
- To take a post out of the loop, **Remove** or **Delete** it while it is queued. Edits to a queued post carry into later passes.
- The queue does not refill while the Pipeline is paused, or while one of its channels is disabled or needs reconnecting.
- **Schedule** on a published post that is already in the loop publishes it one extra time.
- Turning it off stops refills. Posts already queued still publish once.

A short queue on a busy schedule repeats often, and some platforms reject or limit duplicate posts. To remove a channel from a looping Pipeline, turn **Loop queue** off and let the queue finish, or clear it, first. Turning it back on starts a new loop, so only posts that go out after that are included.

To repeat **one** post on a fixed interval instead, use **Repeat Post Every...** in the composer. Those posts appear under **Recurring** and take the first open slot once their interval has passed.

## Pipeline autopost

On the detail page, **Pipeline autopost** watches RSS and appends to **this** Pipeline’s queue for **every** Pipeline channel (no per-feed channel picker).

1. **Add an autopost**.
2. Fill **Title**, **URL**, **Should we sync the current last post?**, **Autogenerate content**, optional **Post content**, **Generate Picture?**, and **Active**.
3. Click **Send Test** until you see **RSS valid!** (failures: **Could not use this RSS feed**).
4. **Save**, then edit/delete or toggle Active from the list.

This is **not** the same as Settings **Auto Post**, which posts RSS to channels you pick outside a Pipeline queue. See [Settings → Auto Post](/help/settings#webhooks-and-auto-post).

## Pause, resume, and delete

- **Pause** — next slot shows **Paused**; queue is kept. Composer also shows the Pipeline as paused.
- **Resume** — projections continue.
- **Delete** — the schedule is removed; queued items are **kept as drafts** on the calendar (confirm copy explains this).

Removing a channel is blocked while items are still queued. Adding one copies the queued posts to it. If you change where a Discord channel posts, the posts still waiting follow.

## Pipeline Schedule overview

From the Pipelines list, the secondary **Schedule** button opens `/pipelines/schedule` (**Pipeline Schedule**)—a week grid comparing configured slots across Pipelines (**Active** colors vs **Paused**). You can drag or remove slots there and choose a **Display timezone**. Empty: **No configured Pipeline schedules this week.**

That overview is different from each card’s **Schedule** button, which opens one Pipeline’s detail editor.

## Context documents

Optional Markdown from [Context](/help/docs) helps agents draft for this Pipeline. Assignments reference the library (not copies). Skills cannot be attached—deselect them before saving.

## Reference images

Optional images from your organization **media library** (up to three per Pipeline). They are not copied—assignments point at existing media rows.

When the agent generates an image with this Pipeline as context, Post++ automatically uses these references to guide style and branding. Ask explicitly for something **off brand** if you want prompt-only generation instead.

On the Pipeline list, attached images appear as compact thumbnails on each card. On the detail page, the **Reference images** panel shows the full set. Edit the Pipeline to add, remove, or replace images. You cannot attach a fourth image from the picker.

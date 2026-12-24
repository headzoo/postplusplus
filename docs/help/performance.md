# Performance

Performance shows how a channel's posts are doing and what to change. Open it from **Performance** in the main navigation, below **Followers**. It answers questions the [Dashboard](/help/dashboard) charts don't: whether posting more is helping, which kinds of post travel, who likes your posts, and who you spend your replies on.

Performance is available for **X** channels. Only channels that support it are listed in the sidebar.

## Pick a channel and a period

1. Select a channel in the **Channels** sidebar. Post++ remembers the last one you picked.
2. Choose **7**, **30** or **90** days. The period ends today and uses your timezone.

Only your own posts are counted. Replies and reposts you make are not posts here.

## The first time

A new channel shows **No posts collected yet**. The page is built from your posts and their numbers, which Post++ collects once a day: the last 7 days every day, 30 days on Sundays and 180 days on the 1st of the month.

To fill the page now, click **Collect the last 180 days**. Collection takes a few minutes and the page fills when it finishes. On X this reads each post once, and X bills for those reads. Collection can be started once an hour for a channel, and shares that limit with **Collect analytics** on the Dashboard.

## What the page shows

| Section                                       | What it tells you                                                                                              |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Summary**                                   | Posts, median likes, median impressions, your best post and followers, each beside the period before           |
| **Posts and results by week**                 | How many posts you made each week and the median likes of those posts. With 7 days it shows days               |
| **By kind of post**                           | Text only, with an image, with a video, with a link, or a quote post                                           |
| **By where it came from**                     | Each pipeline, posts scheduled in Post++ without a pipeline, and posts made on the platform itself             |
| **By length**                                 | Short, medium and long posts                                                                                   |
| **By day of the week** and **By time of day** | When you posted, in your timezone                                                                              |
| **Top posts**                                 | The ten posts with the most likes, with a link to each                                                         |
| **Who likes your posts**                      | How many different people liked your posts, and how much of your likes come from the same ten or twenty people |
| **Who you reply to**                          | How many replies you sent, who got the most, how big those accounts are, and how often you got a reply back    |

Most rows show a **median**: the middle post, with half doing better and half worse. One post that takes off raises a total and an average a lot, and the median very little, so it is the better guide to what a normal post of that kind does.

A post that fits two kinds is counted once, in this order: quote post, video, image, link, text only.

## Likes and replies need tracking

**Who likes your posts** and **Who you reply to** use the same interaction tracking as [Followers](/help/followers). If they are empty, [authorize tracking](/help/settings#channels-and-connection-health) for the channel in Settings. They only cover the time since tracking was turned on.

**Got a reply back** counts a reply of yours as answered when the same person replied to you within a week (in the same conversation, when the platform names it).

## The written report

**What to change** is a chat with the Post++ assistant. The assistant writes the report there, as a message, from the numbers on the page, a sample of your posts and the channel's strategy.

1. Click **Write the report**. The page asks the assistant for the report, and it is written into the chat while you watch. It takes about a minute.
2. Read **What the numbers say**, then **What to change, in order**. Each change names the numbers behind it.
3. The last line says when the report was written and by which model.

A report is started only when you click the button. You can write one for each period (7, 30 and 90 days), and a new one after the next daily collection brings new numbers. Until then the button stays off.

## Ask about the report

The assistant that wrote the report is the one you talk to, in the same conversation. It has the numbers behind the report and the sample of posts, so you can ask what a finding means, which posts did worst, or how to carry out a change.

- **Prompt buttons.** After the report, and after each answer, the assistant offers a few prompts that follow from what it just said. Click one to send it, or type your own.
- **Schedule changes.** The assistant can change a [Pipeline's weekly schedule](/help/pipelines#weekly-schedule), for example to post less or at other times. It first shows the schedule now and the one it proposes, in the Pipeline's timezone, and changes it only after you agree. Posts a slot has already picked up, about a day ahead, keep their old time.
- **Find posts.** The assistant can go through every post collected for the channel, not only the report's sample, and for any dates, whatever period the page shows. Ask for the posts that contain words you name, or for posts by what they are about or how they sound, for example your posts on a topic in the last 90 days. It lists what it finds with the date, a link and a short reason, and says how many posts were read. For a question about topic or tone, an AI model reads the posts against a description of what you asked for, 1,000 posts at a time, and marks the ones it is unsure about. When more than 100 of those 1,000 fit, the assistant gets the first 100 and tells you how many fit, so you can narrow the dates or the question. If some posts could not be read, it says how many. A long post is judged by its first 1,000 characters. As on the rest of the page, only what was collected is read: on X that leaves out your replies and reposts.
- **One conversation per report.** The conversation is saved with its report and is there when you come back. A new report starts a new conversation. These conversations also appear under **Threads** on the [Agent](/help/agent#threads) page.

The report and each answer are written by an AI model. Nothing is sent until you click **Write the report**, send a message or click a prompt.

## Limits

- Numbers are a day old at most times. The page shows when they were last collected.
- A post older than the last collection that reached it keeps the numbers it had then.
- Posts that were never collected are missing. A channel connected recently only has what the 180-day collection could reach.
- Impressions come from the platform and are not available for every post.

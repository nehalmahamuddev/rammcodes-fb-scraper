# Page Auto Poster

Monitors a Facebook Source Page for new posts, tracks them with their media and engagement metrics, and manages their review and publication to an owned Target Page.

## Language

**Source Page**:
The external Facebook page monitored for new content (such as `rammcodes`).
_Avoid_: Origin page, scraped page, feed

**Target Page**:
The owned Facebook page where content is published (such as `Ntech Solutions`).
_Avoid_: Destination page, output page, channel

**Source Post**:
A post captured from a Source Page along with its original caption, media, upload time, and engagement metrics.
_Avoid_: Scraped item, record, row

**Publication**:
The lifecycle state and edited payload (caption, media, target reference) tracking whether and how a Source Post is delivered to a Target Page.
_Avoid_: Repost, queue item, job

**Publication Status**:
The state of a Source Post in the publishing workflow: `imported` (historical backfill excluded from auto-publish), `pending_review` (newly captured, awaiting approval), `approved` (queued for delivery), `published` (live on the Target Page), `skipped` (dismissed), or `failed` (delivery errored).
_Avoid_: State, flag, stage

**Caption Template**:
An optional configured prefix or footer applied to a Source Post's caption when preparing a Publication.
_Avoid_: Watermark, signature, prompt

**Unsupported Media**:
A Publication flag marking media formats (such as Videos or Reels) that cannot be auto-published and require manual handling from the dashboard.
_Avoid_: Error post, broken media

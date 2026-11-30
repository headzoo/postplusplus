const dayMs = 24 * 60 * 60 * 1000;

// First occurrence strictly after `now`. Matches UTC day steps of `intervalInDays`
// added onto the series anchor (the same spacing the calendar uses).
export const nextRecurrenceDate = (
  anchor: Date,
  intervalInDays: number,
  now = new Date()
) => {
  const start = new Date(anchor).getTime();
  const nowMs = now.getTime();
  const step = intervalInDays * dayMs;
  if (!Number.isFinite(start) || !Number.isFinite(step) || step <= 0) {
    return new Date(start);
  }
  if (start > nowMs) {
    return new Date(start);
  }

  const steps = Math.ceil((nowMs - start) / step);
  let occurrence = start + Math.max(steps, 1) * step;
  if (occurrence <= nowMs) {
    occurrence += step;
  }
  return new Date(occurrence);
};

export const isFutureRecurrence = (
  post: {
    state?: string | null;
    intervalInDays?: number | null;
    publishDate?: string | Date | null;
  },
  now = new Date()
) => {
  if (post.state !== 'PUBLISHED' || !post.intervalInDays || !post.publishDate) {
    return false;
  }
  return new Date(post.publishDate).getTime() > now.getTime();
};

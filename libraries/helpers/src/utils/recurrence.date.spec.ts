import { isFutureRecurrence, nextRecurrenceDate } from './recurrence.date';

describe('nextRecurrenceDate', () => {
  const anchor = new Date('2026-01-01T10:00:00.000Z');

  it('keeps an anchor that is still in the future', () => {
    const now = new Date('2025-12-01T10:00:00.000Z');
    expect(nextRecurrenceDate(anchor, 7, now).toISOString()).toBe(
      anchor.toISOString()
    );
  });

  it('returns the next weekly occurrence after now', () => {
    const now = new Date('2026-01-10T12:00:00.000Z');
    expect(nextRecurrenceDate(anchor, 7, now).toISOString()).toBe(
      '2026-01-15T10:00:00.000Z'
    );
  });

  it('skips an occurrence that is due at this exact moment', () => {
    const now = new Date('2026-01-08T10:00:00.000Z');
    expect(nextRecurrenceDate(anchor, 7, now).toISOString()).toBe(
      '2026-01-15T10:00:00.000Z'
    );
  });

  it('keeps the later occurrence on the same day when it has not happened yet', () => {
    const now = new Date('2026-01-08T09:00:00.000Z');
    expect(nextRecurrenceDate(anchor, 7, now).toISOString()).toBe(
      '2026-01-08T10:00:00.000Z'
    );
  });
});

describe('isFutureRecurrence', () => {
  it('is true only for a published recurring occurrence still in the future', () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const past = new Date(Date.now() - 86_400_000).toISOString();
    expect(
      isFutureRecurrence({
        state: 'PUBLISHED',
        intervalInDays: 7,
        publishDate: future,
      })
    ).toBe(true);
    expect(
      isFutureRecurrence({
        state: 'PUBLISHED',
        intervalInDays: 7,
        publishDate: past,
      })
    ).toBe(false);
    expect(
      isFutureRecurrence({
        state: 'QUEUE',
        intervalInDays: 7,
        publishDate: future,
      })
    ).toBe(false);
  });
});

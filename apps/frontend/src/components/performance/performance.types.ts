export type PerformanceWindowDays = 7 | 30 | 90;

export type PerformancePostKind = 'quote' | 'video' | 'image' | 'link' | 'text';

export type PerformanceStats = {
  posts: number;
  medianLikes: number;
  medianImpressions: number;
  totalLikes: number;
  totalImpressions: number;
  bestLikes: number;
};

export type PerformanceBucket = PerformanceStats & {
  key: string;
  label?: string;
};

export type PerformancePeriod = PerformanceStats & {
  start: string;
  end: string;
};

export type PerformancePost = {
  externalPostId: string;
  publishedAt: string;
  url: string | null;
  content: string | null;
  kind: PerformancePostKind;
  source: { key: string; label?: string };
  impressions: number;
  likes: number;
  replies: number;
  reposts: number;
  quotes: number;
  bookmarks: number;
};

export type PerformancePerson = {
  externalId: string;
  name: string | null;
  username: string | null;
  picture: string | null;
  profileUrl: string | null;
  followersCount: number | null;
  follower: boolean | null;
  count: number;
};

export type ChannelPerformance = {
  available: true;
  integrationId: string;
  days: PerformanceWindowDays;
  timezone: string;
  from: string;
  to: string;
  coverage: {
    lastSnapshotAt: string | null;
    collectedPosts: number;
    captureQueued: boolean;
    deepCaptureQueued: boolean;
    interactionsTrackedSince: string | null;
  };
  summary: PerformanceStats & {
    postsPerDay: number;
    totalReplies: number;
    totalReposts: number;
    followers: { current: number; change: number | null } | null;
  };
  previous: (PerformanceStats & { postsPerDay: number }) | null;
  periodUnit: 'day' | 'week';
  periods: PerformancePeriod[];
  kinds: PerformanceBucket[];
  lengths: PerformanceBucket[];
  hours: PerformanceBucket[];
  weekdays: PerformanceBucket[];
  sources: PerformanceBucket[];
  topPosts: PerformancePost[];
  likers: {
    totalLikes: number;
    people: number;
    top10Share: number | null;
    top20Share: number | null;
    nonFollowerShare: number | null;
    top: PerformancePerson[];
  };
  replies: {
    total: number;
    perDay: number;
    people: number;
    replyBackRate: number | null;
    top: PerformancePerson[];
    bySize: Array<{ key: string; replies: number; people: number }>;
  };
};

export type ChannelPerformanceResponse =
  | ChannelPerformance
  | { available: false; integrationId: string; days: PerformanceWindowDays };

export type PerformanceReportContent = {
  headline: string;
  findings: Array<{ title: string; detail: string }>;
  changes: Array<{ title: string; detail: string; evidence: string }>;
  limits: string[];
  // Missing on reports written before the chat was added.
  followUps?: string[];
};

export type PerformanceReport = {
  id: string;
  threadId: string;
  status: 'PENDING' | 'READY' | 'FAILED';
  windowDays: number;
  model: string;
  snapshotAt: string | null;
  createdAt: string;
  current: boolean;
  report: PerformanceReportContent | null;
  error: string | null;
};

export type PerformanceReportResponse = { report: PerformanceReport | null };

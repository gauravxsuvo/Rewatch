import type {
  ModerationActionBody,
  ModerationActionResult,
  Page,
  ReportCreateBody,
} from '@rewatch/contracts';
import { apiClient } from '@/lib/api/client';

/** Calls to the reporting and moderation API from the browser. */
export const moderationApi = {
  report: (body: ReportCreateBody) =>
    apiClient<{ reported: true }>('/reports', { method: 'POST', body }),

  /** Records a decision (moderators). */
  decide: (body: ModerationActionBody) =>
    apiClient<ModerationActionResult>('/admin/actions', { method: 'POST', body }),

  /** The next page of an admin list: `path` already has its filters, `cursor` is from the previous page. */
  more: <T>(path: string, cursor: string) =>
    apiClient<Page<T>>(
      `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}`,
    ),
};

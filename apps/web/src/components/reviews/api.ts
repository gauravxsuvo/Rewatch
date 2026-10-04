import type {
  Comment,
  CommentCreateBody,
  LikeResult,
  MediaSummary,
  Page,
  Review,
  ReviewCreateBody,
  ReviewSort,
  ReviewUpdateBody,
} from '@rewatch/contracts';
import { apiClient } from '@/lib/api/client';

/** What a thread of comments hangs under. */
export type CommentSubject = { kind: 'review' | 'list' | 'discussion'; id: string };

const SUBJECT_ROUTE = { review: 'reviews', list: 'lists', discussion: 'discussions' } as const;
const subjectPath = (subject: CommentSubject) =>
  `/${SUBJECT_ROUTE[subject.kind]}/${subject.id}/comments`;

/** Calls to the reviews and comments API from the browser. */
export const reviewsApi = {
  forMedia: (mediaId: string, sort: ReviewSort, cursor?: string | null) => {
    const query = new URLSearchParams({ sort, limit: '10' });
    if (cursor) query.set('cursor', cursor);
    return apiClient<Page<Review>>(`/media/${mediaId}/reviews?${query}`);
  },
  mine: (mediaId: string) => apiClient<Page<Review>>(`/me/reviews?mediaId=${mediaId}`),
  /** The text of a review even behind its spoiler shield. */
  reveal: (id: string) => apiClient<Review>(`/reviews/${id}?reveal=true`),
  create: (body: ReviewCreateBody) => apiClient<Review>('/reviews', { method: 'POST', body }),
  update: (id: string, body: ReviewUpdateBody) =>
    apiClient<Review>(`/reviews/${id}`, { method: 'PATCH', body }),
  remove: (id: string) => apiClient<null>(`/reviews/${id}`, { method: 'DELETE' }),
  like: (id: string) => apiClient<LikeResult>(`/reviews/${id}/like`, { method: 'POST' }),
  unlike: (id: string) => apiClient<LikeResult>(`/reviews/${id}/like`, { method: 'DELETE' }),

  /** `reveal` lifts the spoiler shield of a discussion the viewer chose to read. */
  comments: (subject: CommentSubject, cursor?: string | null, reveal = false) => {
    const query = new URLSearchParams({ limit: '20' });
    if (cursor) query.set('cursor', cursor);
    if (reveal) query.set('reveal', 'true');
    return apiClient<Page<Comment>>(`${subjectPath(subject)}?${query}`);
  },
  replies: (commentId: string, cursor?: string | null, reveal = false) => {
    const query = new URLSearchParams({ limit: '20' });
    if (cursor) query.set('cursor', cursor);
    if (reveal) query.set('reveal', 'true');
    return apiClient<Page<Comment>>(`/comments/${commentId}/replies?${query}`);
  },
  addComment: (subject: CommentSubject, body: CommentCreateBody) =>
    apiClient<Comment>(subjectPath(subject), { method: 'POST', body }),
  editComment: (id: string, body: string) =>
    apiClient<Comment>(`/comments/${id}`, { method: 'PATCH', body: { body } }),
  removeComment: (id: string) => apiClient<null>(`/comments/${id}`, { method: 'DELETE' }),
  likeComment: (id: string) => apiClient<LikeResult>(`/comments/${id}/like`, { method: 'POST' }),
  unlikeComment: (id: string) =>
    apiClient<LikeResult>(`/comments/${id}/like`, { method: 'DELETE' }),

  /** Seasons of a series, or episodes of a season (all pages, up to a sane limit). */
  async children(mediaId: string): Promise<MediaSummary[]> {
    const items: MediaSummary[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const query = new URLSearchParams({ limit: '100' });
      if (cursor) query.set('cursor', cursor);
      const result: Page<MediaSummary> = await apiClient<Page<MediaSummary>>(
        `/media/${mediaId}/children?${query}`,
      );
      items.push(...result.items);
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    return items;
  },
};

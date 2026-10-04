'use client';

import type {
  DiaryCreateBody,
  DiaryCreated,
  MediaProgressDetail,
  MediaState,
  MediaStateUpdate,
  ProgressResult,
  ProgressUpdate,
} from '@rewatch/contracts';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { apiClient } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { describeError } from '@/lib/forms';

/** Calls to the tracking API (all relative to the signed-in viewer). */
export const trackingApi = {
  state: (mediaId: string) => apiClient<MediaState>(`/me/media/${mediaId}`),
  setState: (mediaId: string, body: MediaStateUpdate) =>
    apiClient<MediaState>(`/me/media/${mediaId}`, { method: 'PUT', body }),
  progress: (mediaId: string) => apiClient<MediaProgressDetail>(`/me/media/${mediaId}/progress`),
  setProgress: (mediaId: string, body: ProgressUpdate) =>
    apiClient<ProgressResult>(`/me/media/${mediaId}/progress`, { method: 'POST', body }),
  addToBacklog: (mediaId: string) =>
    apiClient<unknown>('/me/backlog', { method: 'POST', body: { mediaId } }),
  removeFromBacklog: (mediaId: string) =>
    apiClient<null>(`/me/backlog/${mediaId}`, { method: 'DELETE' }),
  log: (body: DiaryCreateBody) => apiClient<DiaryCreated>('/me/diary', { method: 'POST', body }),
};

const CHANGED = 'rewatch:tracking';

/** Tells every tracking widget on the page that something changed (except the sender). */
function announce(source: string) {
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: { source } }));
}

export function errorMessage(error: unknown): string {
  return error instanceof ApiError ? describeError(error) : 'Something went wrong. Try again.';
}

/**
 * Loads one of the viewer's own tracking resources and keeps it fresh: when
 * another widget on the page changes tracking, this one reloads. `change` runs a
 * mutation in order with the others from this widget, announces it, and
 * refreshes the server-rendered parts of the page (averages, counts).
 */
export function useTracked<T>(load: (() => Promise<T>) | null) {
  const router = useRouter();
  const source = useId();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(load !== null);
  const loader = useRef(load);
  const latest = useRef<T | null>(null);
  useEffect(() => {
    loader.current = load;
    latest.current = data;
  });
  const tail = useRef<Promise<unknown>>(Promise.resolve());
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const enabled = load !== null;

  /** Fetches the current value; `keepError` leaves a message already on screen alone. */
  const reload = useCallback(async (keepError = false) => {
    const run = loader.current;
    if (!run) return;
    try {
      setData(await run());
      if (!keepError) setError(null);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void reload();
    const onChanged = (event: Event) => {
      if ((event as CustomEvent<{ source: string }>).detail.source !== source) void reload();
    };
    window.addEventListener(CHANGED, onChanged);
    return () => window.removeEventListener(CHANGED, onChanged);
  }, [enabled, reload, source]);

  useEffect(() => () => clearTimeout(refreshTimer.current), []);

  /** Tells the other widgets, and the server-rendered parts of the page, that this changed. */
  const publish = useCallback(() => {
    announce(source);
    clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => router.refresh(), 250);
  }, [router, source]);

  /** Adopts a value the caller already got from the API (e.g. the result of logging). */
  const commit = useCallback(
    (next: T) => {
      setData(next);
      setError(null);
      publish();
    },
    [publish],
  );

  /**
   * Applies `optimistic` now, runs `request`, and settles on its result. On failure
   * the previous value returns, the error is shown and the server is asked for the
   * truth. Calls run one after another.
   */
  const change = useCallback(
    <R>(
      optimistic: ((current: T) => T) | null,
      request: () => Promise<R>,
      apply: (result: R, current: T | null) => T | null,
    ): Promise<R | undefined> => {
      const previous = latest.current;
      if (previous && optimistic) setData(optimistic(previous));
      setError(null);
      const task = tail.current.then(async () => {
        try {
          const result = await request();
          setData((current) => apply(result, current));
          publish();
          return result;
        } catch (failure) {
          setData(previous);
          setError(errorMessage(failure));
          void reload(true);
          return undefined;
        }
      });
      tail.current = task;
      return task;
    },
    [publish, reload],
  );

  return { data, error, setError, loading, reload, change, commit };
}

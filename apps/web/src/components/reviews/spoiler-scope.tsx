'use client';

import type { MediaKind, MediaSummary } from '@rewatch/contracts';
import { useEffect, useId, useState } from 'react';
import { errorMessage } from '@/components/tracking/use-tracking';
import { Select } from '@/components/ui/select';
import { reviewsApi } from './api';

const label = (item: MediaSummary) =>
  item.position === null ? item.title : `${item.position}. ${item.title}`;

/**
 * For a series or season: how far the spoilers go. A series offers its seasons
 * and then the episodes of the chosen season; a season offers its episodes.
 * Calls `onChange` with the id of the last season or episode covered, or null
 * for "all of it".
 */
export function SpoilerScopePicker({
  media,
  initial,
  onChange,
}: {
  media: { id: string; kind: MediaKind };
  /** The scope the review already has. */
  initial: MediaSummary | null;
  onChange: (through: string | null) => void;
}) {
  const id = useId();
  const isSeries = media.kind === 'series';
  const [seasons, setSeasons] = useState<MediaSummary[]>([]);
  const [seasonId, setSeasonId] = useState('');
  const [episodes, setEpisodes] = useState<MediaSummary[]>([]);
  const [episodeId, setEpisodeId] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Seasons of a series; for a season, its own episodes are the only choice.
  useEffect(() => {
    let cancelled = false;
    reviewsApi
      .children(media.id)
      .then((children) => {
        if (cancelled) return;
        if (isSeries) {
          setSeasons(children);
          const startSeason =
            initial?.kind === 'season'
              ? initial.id
              : initial?.kind === 'episode'
                ? (children.find((season) => season.position === initial.address.path[0])?.id ?? '')
                : '';
          setSeasonId(startSeason);
          if (initial?.kind === 'episode') setEpisodeId(initial.id);
        } else {
          setEpisodes(children);
          if (initial?.kind === 'episode') setEpisodeId(initial.id);
        }
      })
      .catch((failure) => {
        if (!cancelled) setError(errorMessage(failure));
      });
    return () => {
      cancelled = true;
    };
  }, [media.id, isSeries, initial]);

  // Episodes of the chosen season.
  useEffect(() => {
    if (!isSeries || !seasonId) return;
    let cancelled = false;
    reviewsApi
      .children(seasonId)
      .then((children) => {
        if (!cancelled) setEpisodes(children);
      })
      .catch((failure) => {
        if (!cancelled) setError(errorMessage(failure));
      });
    return () => {
      cancelled = true;
    };
  }, [isSeries, seasonId]);

  function pickSeason(value: string) {
    setSeasonId(value);
    setEpisodeId('');
    setEpisodes([]); // the new season's episodes load next
    onChange(value || null);
  }

  function pickEpisode(value: string) {
    setEpisodeId(value);
    onChange(value || (isSeries ? seasonId : '') || null);
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {isSeries ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-season`} className="text-sm font-medium">
            Spoilers go up to
          </label>
          <Select
            id={`${id}-season`}
            value={seasonId}
            onChange={pickSeason}
            className="w-full"
            options={[
              { value: '', label: 'The whole series' },
              ...seasons.map((season) => ({
                value: season.id,
                label: season.position === 0 ? 'Specials' : `Season ${season.position}`,
              })),
            ]}
          />
        </div>
      ) : null}
      {(isSeries ? seasonId !== '' : true) ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-episode`} className="text-sm font-medium">
            {isSeries ? 'Within that season' : 'Spoilers go up to'}
          </label>
          <Select
            id={`${id}-episode`}
            value={episodeId}
            onChange={pickEpisode}
            className="w-full"
            options={[
              { value: '', label: isSeries ? 'The end of the season' : 'The whole season' },
              ...episodes.map((episode) => ({
                value: episode.id,
                label: `Episode ${label(episode)}`,
              })),
            ]}
          />
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger sm:col-span-2">
          {error}
        </p>
      ) : null}
    </div>
  );
}

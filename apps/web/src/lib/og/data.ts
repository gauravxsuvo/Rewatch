import 'server-only';
import type { List, MediaDetail, MediaStats, PersonDetail } from '@rewatch/contracts';
import { apiPublic } from '@/lib/api/server';
import { artworkShape, KIND_LABEL } from '@/lib/media';
import {
  cardIdentity,
  halvesOf,
  hoursOf,
  initialsOf,
  pickShelf,
  printable,
  printableTitle,
  quoteOf,
  snippet,
} from '@/lib/share';
import { fetchArtwork, fetchUpload, SHAPES, type ImageShape } from '@/lib/share-card/images';
import { optional, printedLink } from '@/lib/share-card/read';
import { readReview, type CoverShape } from '@/lib/share-card/review';

export type { CoverShape };
import { readProfile } from '@/lib/share-card/data';

/**
 * What the pictures shown when a link is shared hold. Every read here is made as nobody, so a
 * preview can only ever show what any visitor is shown: a private profile gives its name and
 * picture and nothing else, and a hidden review or list gives no preview at all.
 */

const LARGE: Record<CoverShape, ImageShape> = {
  poster: SHAPES.posterLarge,
  square: SHAPES.squareLarge,
  still: SHAPES.still,
};

const coverOf = (url: string | null, shape: CoverShape) => fetchArtwork(url, LARGE[shape]);

const plainTitle = (title: string, original: string | null = null) =>
  printableTitle(title, original) || 'Untitled';

export interface Cover {
  image: string | null;
  shape: CoverShape;
  /** What to print on a cover that has no picture. */
  title: string;
}

// ── Profile ──────────────────────────────────────────────────────────────────

export interface ProfilePreview {
  name: string;
  username: string;
  showHandle: boolean;
  initials: string;
  avatar: string | null;
  /** The person's own banner, used as the backdrop. */
  banner: string | null;
  bio: string | null;
  stats: Array<{ value: string; label: string }>;
  posters: Cover[];
}

export async function profilePreview(username: string): Promise<ProfilePreview | null> {
  const facts = await readProfile(username, true);
  if (!facts) return null;
  const { profile, stats, favourites } = facts;
  const shelf = pickShelf(favourites);
  const shape: CoverShape = shelf?.square ? 'square' : 'poster';
  const [avatar, banner, ...covers] = await Promise.all([
    fetchUpload(profile.avatarUrl, SHAPES.avatar),
    fetchUpload(profile.bannerUrl, SHAPES.backdrop),
    ...(shelf?.items.slice(0, 3) ?? []).map((item) => coverOf(item.imageUrl, shape)),
  ]);
  const { name, showHandle } = cardIdentity(profile.displayName, profile.username);
  const overview = stats?.overview;
  const bio = profile.bio ? snippet(printable(profile.bio), 120) : '';
  return {
    name,
    username: profile.username,
    showHandle,
    initials: initialsOf(name),
    avatar,
    banner,
    bio: bio || null,
    stats:
      overview && overview.works + overview.episodes + overview.tracks > 0
        ? [
            { value: overview.works.toLocaleString('en'), label: 'titles' },
            { value: hoursOf(overview.minutes), label: 'hours' },
            { value: overview.rewatches.toLocaleString('en'), label: 'rewatches' },
          ]
        : [],
    posters: (shelf?.items.slice(0, 3) ?? []).map((item, index) => ({
      image: covers[index] ?? null,
      shape,
      title: plainTitle(item.title),
    })),
  };
}

// ── Review ───────────────────────────────────────────────────────────────────

export interface ReviewPreview {
  authorName: string;
  initials: string;
  avatar: string | null;
  /** The reviewer's own banner, used as the backdrop. */
  banner: string | null;
  title: string;
  subtitle: string | null;
  cover: Cover;
  halves: number;
  quote: string | null;
  spoilers: boolean;
}

export async function reviewPreview(id: string): Promise<ReviewPreview | null> {
  const facts = await readReview(id, true);
  if (!facts) return null;
  const { review, author } = facts;
  const { media } = review;
  const shape = artworkShape(media.kind);
  const [image, avatar, banner] = await Promise.all([
    coverOf(media.posterUrl, shape),
    fetchUpload(review.author.avatarUrl, SHAPES.avatar),
    fetchUpload(author?.bannerUrl ?? null, SHAPES.backdrop),
  ]);
  const { name } = cardIdentity(review.author.displayName, review.author.username);
  const byline = media.byline && printable(media.byline) === media.byline ? media.byline : null;
  const { quote, spoilers } = quoteOf(review, 160);
  const title = plainTitle(media.title);
  return {
    authorName: name,
    initials: initialsOf(name),
    avatar,
    banner,
    title,
    subtitle: [media.releaseYear, byline].filter(Boolean).join(' · ') || null,
    cover: { image, shape, title },
    halves: halvesOf(review.rating),
    quote,
    spoilers,
  };
}

// ── A film, series, season, episode, album or track ──────────────────────────

export interface MediaPreview {
  /** "Film · 2016". */
  label: string;
  title: string;
  /** What it belongs to, for a season, an episode or a track ("From Severance"). */
  from: string | null;
  byline: string | null;
  genres: string[];
  rating: { halves: number; text: string } | null;
  cover: Cover;
  backdrop: string | null;
}

export async function mediaPreview(id: string): Promise<MediaPreview | null> {
  const media = await optional(apiPublic<MediaDetail>(`/media/${encodeURIComponent(id)}`));
  if (!media) return null;
  const stats = await optional(apiPublic<MediaStats>(`/media/${media.id}/stats`));
  const shape = artworkShape(media.kind);
  const [image, backdrop] = await Promise.all([
    coverOf(
      media.backdropUrl && media.kind === 'episode' ? media.backdropUrl : media.posterUrl,
      shape,
    ),
    // A still behind the title, only for what has one: films and series.
    media.kind === 'film' || media.kind === 'series'
      ? fetchArtwork(media.backdropUrl, SHAPES.backdrop)
      : Promise.resolve(null),
  ]);
  const anime = media.genres.some((genre) => genre.slug === 'anime');
  const kind =
    anime && (media.kind === 'film' || media.kind === 'series') ? 'Anime' : KIND_LABEL[media.kind];
  const parent = media.ancestors[0];
  const title = plainTitle(media.title, media.originalTitle);
  const byline = media.byline && printable(media.byline) === media.byline ? media.byline : null;
  const rated = stats && stats.ratingCount > 0 && stats.ratingAverage !== null;
  return {
    label: [kind, media.releaseYear].filter(Boolean).join(' · '),
    title,
    from: parent && printable(parent.title) === parent.title ? `From ${parent.title}` : null,
    byline,
    genres: media.genres
      .filter((genre) => genre.type !== 'format' && printable(genre.name) === genre.name)
      .slice(0, 3)
      .map((genre) => genre.name),
    rating: rated
      ? {
          halves: halvesOf(Math.round(stats.ratingAverage! * 20)),
          text: `${stats.ratingAverage!.toFixed(1)} from ${stats.ratingCount.toLocaleString('en')} ${stats.ratingCount === 1 ? 'rating' : 'ratings'}`,
        }
      : null,
    cover: { image, shape, title },
    backdrop,
  };
}

// ── List ─────────────────────────────────────────────────────────────────────

export interface ListPreview {
  title: string;
  by: string;
  description: string | null;
  posters: Cover[];
}

export async function listPreview(id: string): Promise<ListPreview | null> {
  const list = await optional(apiPublic<List>(`/lists/${encodeURIComponent(id)}`));
  // A list moderators acted on, or one the public may not open, has no preview.
  if (!list || list.moderation) return null;
  const works = list.preview.slice(0, 4);
  const covers = await Promise.all(
    works.map((work) => coverOf(work.posterUrl, artworkShape(work.kind))),
  );
  const { name } = cardIdentity(list.owner.displayName, list.owner.username);
  const count = `${list.itemCount.toLocaleString('en')} ${list.itemCount === 1 ? 'work' : 'works'}`;
  const description = list.description ? snippet(printable(list.description), 130) : '';
  return {
    title: plainTitle(list.title),
    by: `A list by ${name} · ${count}`,
    description: description || null,
    posters: works.map((work, index) => ({
      image: covers[index] ?? null,
      shape: artworkShape(work.kind),
      title: plainTitle(work.title),
    })),
  };
}

// ── Person or artist ─────────────────────────────────────────────────────────

const ROLE_NOUN: Record<string, string> = {
  director: 'Director',
  creator: 'Creator',
  writer: 'Writer',
  cast: 'Actor',
  composer: 'Composer',
  producer: 'Producer',
  cinematographer: 'Cinematographer',
  editor: 'Editor',
  artist: 'Artist',
  featured_artist: 'Artist',
  songwriter: 'Songwriter',
  performer: 'Performer',
  studio: 'Studio',
};

export interface PersonPreview {
  name: string;
  initials: string;
  portrait: string | null;
  roles: string | null;
  bio: string | null;
}

export async function personPreview(slug: string): Promise<PersonPreview | null> {
  const person = await optional(apiPublic<PersonDetail>(`/people/${encodeURIComponent(slug)}`));
  if (!person) return null;
  const portrait = await fetchArtwork(person.imageUrl, SHAPES.portrait);
  const name = printable(person.name) === person.name ? person.name : '';
  const nouns = [...new Set(person.roles.map((entry) => ROLE_NOUN[entry.role]).filter(Boolean))];
  const roles = person.kind === 'group' ? 'Band' : nouns.slice(0, 3).join(', ');
  const bio = person.bio ? snippet(printable(person.bio), 150) : '';
  return {
    name: name || 'Rewatch',
    initials: initialsOf(name || person.slug),
    portrait,
    roles: roles || null,
    bio: bio || null,
  };
}

/** The link printed on a preview. */
export { printedLink };

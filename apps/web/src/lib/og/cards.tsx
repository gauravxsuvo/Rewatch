import type { CSSProperties, ReactNode } from 'react';
import { nameSize, titleSize } from '@/lib/share';
import { Mark, PALETTES, SANS, SERIF, Stars, toneFor } from '@/lib/share-card/parts';
import type {
  Cover,
  CoverShape,
  ListPreview,
  MediaPreview,
  PersonPreview,
  ProfilePreview,
  ReviewPreview,
} from './data';

/**
 * The 1200 by 630 pictures shown when a link to Rewatch is shared on X, Facebook, WhatsApp,
 * Discord, iMessage and the like. One dark look, like the app, with the person's own banner or
 * the work's still behind it where there is one.
 */

export const OG_CARD = { width: 1200, height: 630 } as const;

const palette = PALETTES.night;
const abs: CSSProperties = { position: 'absolute', display: 'flex' };

function Frame({
  backdrop,
  link,
  footer = true,
  children,
}: {
  backdrop?: string | null;
  link?: string;
  /** The small mark and name along the bottom; the site's own card has them big already. */
  footer?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      style={{
        display: 'flex',
        position: 'relative',
        width: OG_CARD.width,
        height: OG_CARD.height,
        overflow: 'hidden',
        background: palette.bg,
        color: palette.fg,
        fontFamily: SANS,
      }}
    >
      {backdrop ? (
        // eslint-disable-next-line @next/next/no-img-element -- drawn by the image renderer
        <img
          src={backdrop}
          width={OG_CARD.width}
          height={OG_CARD.height}
          alt=""
          style={{
            ...abs,
            left: 0,
            top: 0,
            width: OG_CARD.width,
            height: OG_CARD.height,
            objectFit: 'cover',
          }}
        />
      ) : null}
      <div
        style={{
          ...abs,
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
          backgroundImage: backdrop
            ? 'linear-gradient(90deg, rgba(12,12,14,0.95) 0%, rgba(12,12,14,0.84) 52%, rgba(12,12,14,0.62) 100%)'
            : `radial-gradient(circle 760px at 12% 0%, rgba(${palette.wash},0.2) 0%, rgba(${palette.wash},0) 100%)`,
        }}
      />
      {children}
      {footer ? <Footer link={link} /> : null}
    </div>
  );
}

function Footer({ link }: { link?: string }) {
  return (
    <div
      style={{
        ...abs,
        left: 64,
        right: 64,
        bottom: 36,
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          fontFamily: SERIF,
          fontStyle: 'italic',
          fontSize: 38,
          lineHeight: 1,
        }}
      >
        <Mark palette={palette} size={48} />
        <div style={{ display: 'flex', marginLeft: 12 }}>
          <span>rewatch</span>
          <span style={{ color: palette.accent }}>.</span>
        </div>
      </div>
      {link ? (
        <div style={{ display: 'flex', fontSize: 26, color: palette.muted }}>{link}</div>
      ) : null}
    </div>
  );
}

const COVER: Record<CoverShape, { width: number; height: number }> = {
  poster: { width: 200, height: 300 },
  square: { width: 240, height: 240 },
  still: { width: 320, height: 180 },
};

function CoverImage({
  cover,
  width,
  height,
  radius = 14,
  style,
}: {
  cover: Cover;
  width: number;
  height: number;
  radius?: number;
  style?: CSSProperties;
}) {
  const frame: CSSProperties = {
    width,
    height,
    borderRadius: radius,
    boxShadow: '0 18px 44px rgba(0,0,0,0.5)',
    ...style,
  };
  return cover.image ? (
    // eslint-disable-next-line @next/next/no-img-element -- drawn by the image renderer
    <img
      src={cover.image}
      width={width}
      height={height}
      alt=""
      style={{ ...frame, objectFit: 'cover' }}
    />
  ) : (
    <div
      style={{
        ...frame,
        display: 'flex',
        alignItems: 'flex-end',
        padding: Math.round(width / 11),
        background: toneFor(cover.title),
        color: '#f3efe6',
        fontFamily: SERIF,
        fontSize: Math.max(22, Math.round(width / 9)),
        lineHeight: 1.1,
      }}
    >
      {cover.title.length > 36 ? `${cover.title.slice(0, 35)}…` : cover.title}
    </div>
  );
}

function Avatar({ src, initials, size }: { src: string | null; initials: string; size: number }) {
  return (
    <div
      style={{
        display: 'flex',
        alignSelf: 'flex-start',
        padding: 4,
        borderRadius: 999,
        background: palette.accent,
      }}
    >
      <div
        style={{
          display: 'flex',
          padding: Math.round(size / 18),
          borderRadius: 999,
          background: palette.bg,
        }}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- drawn by the image renderer
          <img
            src={src}
            width={size}
            height={size}
            alt=""
            style={{ width: size, height: size, borderRadius: 999, objectFit: 'cover' }}
          />
        ) : (
          <div
            style={{
              width: size,
              height: size,
              borderRadius: 999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'linear-gradient(145deg, #4a2f2a, #2b3a4a)',
              color: '#f3efe6',
              fontFamily: SERIF,
              fontSize: Math.round(size / 2.6),
            }}
          >
            {initials}
          </div>
        )}
      </div>
    </div>
  );
}

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

// ── Profile ──────────────────────────────────────────────────────────────────

export function ProfileOg({ data, link }: { data: ProfilePreview; link: string }) {
  const posters = data.posters;
  const offsets = posters.length === 1 ? [160] : posters.length === 2 ? [80, 240] : [0, 150, 300];
  return (
    <Frame backdrop={data.banner} link={link}>
      <div style={{ ...abs, left: 64, top: 52, width: 600, flexDirection: 'column' }}>
        <Avatar src={data.avatar} initials={data.initials} size={140} />
        <div
          style={{
            display: 'flex',
            marginTop: 22,
            fontFamily: SERIF,
            fontSize: nameSize(data.name) - 22,
            lineHeight: 1.02,
          }}
        >
          {data.name}
        </div>
        {data.showHandle ? (
          <div style={{ display: 'flex', marginTop: 8, fontSize: 32, color: palette.muted }}>
            @{data.username}
          </div>
        ) : null}
        {data.stats.length > 0 ? (
          <div style={{ display: 'flex', marginTop: 22, fontSize: 28 }}>
            {data.stats.map((stat) => (
              <div key={stat.label} style={{ display: 'flex', marginRight: 26 }}>
                <span style={{ fontWeight: 500 }}>{stat.value}</span>
                <span style={{ color: palette.muted, marginLeft: 8 }}>{stat.label}</span>
              </div>
            ))}
          </div>
        ) : null}
        {data.bio ? (
          <div
            style={{
              display: 'flex',
              marginTop: 18,
              maxWidth: 560,
              fontSize: 25,
              lineHeight: 1.35,
              color: palette.muted,
            }}
          >
            {data.bio}
          </div>
        ) : null}
      </div>

      {posters.length > 0 ? (
        <div style={{ ...abs, left: 660, top: 92, width: 520, height: 440 }}>
          {posters.map((cover, index) => {
            const size = COVER[cover.shape];
            const left = offsets[index] ?? 0;
            const tilt =
              posters.length === 1 ? 0 : [-7, 0, 7][posters.length === 2 ? index * 2 : index];
            return (
              <div
                key={index}
                style={{
                  ...abs,
                  left,
                  top: index === 1 && posters.length === 3 ? 0 : 56,
                  transform: `rotate(${tilt}deg)`,
                }}
              >
                <CoverImage cover={cover} width={size.width + 20} height={size.height + 30} />
              </div>
            );
          })}
        </div>
      ) : (
        <div style={{ ...abs, left: 790, top: 130, opacity: 0.92 }}>
          <Mark palette={palette} size={320} />
        </div>
      )}
    </Frame>
  );
}

// ── Review ───────────────────────────────────────────────────────────────────

export function ReviewOg({ data }: { data: ReviewPreview }) {
  const shape = COVER[data.cover.shape];
  const scale = data.cover.shape === 'poster' ? 1.35 : data.cover.shape === 'square' ? 1.4 : 1.25;
  const width = Math.round(shape.width * scale);
  const height = Math.round(shape.height * scale);
  return (
    <Frame backdrop={data.banner}>
      <div style={{ ...abs, left: 64, top: 70, height: 420, alignItems: 'center' }}>
        <CoverImage cover={data.cover} width={width} height={height} />
      </div>
      <div
        style={{
          ...abs,
          left: 64 + Math.max(width, 300) + 48,
          right: 64,
          top: 64,
          flexDirection: 'column',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', fontSize: 28 }}>
          <Avatar src={data.avatar} initials={data.initials} size={48} />
          <span style={{ marginLeft: 16, fontWeight: 500 }}>{clip(data.authorName, 28)}</span>
          <span style={{ marginLeft: 10, color: palette.muted }}>reviewed</span>
        </div>
        <div
          style={{
            display: 'flex',
            marginTop: 24,
            fontFamily: SERIF,
            fontSize: titleSize(data.title, [68, 58, 48, 40]),
            lineHeight: 1.04,
          }}
        >
          {clip(data.title, 70)}
        </div>
        {data.subtitle ? (
          <div style={{ display: 'flex', marginTop: 8, fontSize: 26, color: palette.muted }}>
            {clip(data.subtitle, 60)}
          </div>
        ) : null}
        {data.halves > 0 ? (
          <div style={{ display: 'flex', marginTop: 22 }}>
            <Stars
              halves={data.halves}
              size={40}
              gap={8}
              color={palette.accent}
              emptyColor={palette.line}
            />
          </div>
        ) : null}
        <div
          style={{
            display: 'flex',
            marginTop: 22,
            fontFamily: SERIF,
            fontStyle: 'italic',
            fontSize: 34,
            lineHeight: 1.3,
            color: data.quote ? palette.fg : palette.muted,
          }}
        >
          {data.quote
            ? `“${data.quote}”`
            : data.spoilers
              ? 'This review has spoilers. Read it on Rewatch.'
              : 'Read the review on Rewatch.'}
        </div>
      </div>
    </Frame>
  );
}

// ── Media ────────────────────────────────────────────────────────────────────

export function MediaOg({ data, link }: { data: MediaPreview; link: string }) {
  const tall = data.cover.shape === 'poster';
  const box = tall
    ? { width: 306, height: 459 }
    : data.cover.shape === 'square'
      ? { width: 420, height: 420 }
      : { width: 500, height: 281 };
  return (
    <Frame backdrop={data.backdrop} link={link}>
      <div style={{ ...abs, left: 64, top: 48, height: 480, alignItems: 'center' }}>
        <CoverImage cover={data.cover} width={box.width} height={box.height} radius={16} />
      </div>
      <div
        style={{ ...abs, left: 64 + box.width + 56, right: 64, top: 84, flexDirection: 'column' }}
      >
        <div
          style={{
            display: 'flex',
            fontWeight: 500,
            fontSize: 24,
            letterSpacing: 4,
            textTransform: 'uppercase',
            color: palette.accent,
          }}
        >
          {data.label}
        </div>
        <div
          style={{
            display: 'flex',
            marginTop: 16,
            fontFamily: SERIF,
            fontSize: titleSize(data.title, [92, 78, 64, 52]),
            lineHeight: 1.02,
          }}
        >
          {clip(data.title, 80)}
        </div>
        {data.from ? (
          <div style={{ display: 'flex', marginTop: 12, fontSize: 28, color: palette.muted }}>
            {clip(data.from, 50)}
          </div>
        ) : null}
        {data.byline ? (
          <div style={{ display: 'flex', marginTop: 14, fontSize: 32, color: palette.muted }}>
            {clip(data.byline, 50)}
          </div>
        ) : null}
        {data.genres.length > 0 ? (
          <div style={{ display: 'flex', marginTop: 26 }}>
            {data.genres.map((genre) => (
              <div
                key={genre}
                style={{
                  display: 'flex',
                  marginRight: 12,
                  padding: '8px 20px',
                  borderRadius: 999,
                  border: `2px solid ${palette.line}`,
                  fontSize: 24,
                }}
              >
                {genre}
              </div>
            ))}
          </div>
        ) : null}
        {data.rating ? (
          <div style={{ display: 'flex', alignItems: 'center', marginTop: 26 }}>
            <Stars
              halves={data.rating.halves}
              size={34}
              gap={6}
              color={palette.accent}
              emptyColor={palette.line}
            />
            <span style={{ marginLeft: 18, fontSize: 28, color: palette.muted }}>
              {data.rating.text}
            </span>
          </div>
        ) : null}
      </div>
    </Frame>
  );
}

// ── List ─────────────────────────────────────────────────────────────────────

export function ListOg({ data, link }: { data: ListPreview; link: string }) {
  const count = data.posters.length;
  return (
    <Frame link={link}>
      <div style={{ ...abs, left: 64, top: 96, width: 560, flexDirection: 'column' }}>
        <div
          style={{
            display: 'flex',
            fontWeight: 500,
            fontSize: 24,
            letterSpacing: 4,
            textTransform: 'uppercase',
            color: palette.accent,
          }}
        >
          List
        </div>
        <div
          style={{
            display: 'flex',
            marginTop: 16,
            fontFamily: SERIF,
            fontSize: titleSize(data.title, [88, 74, 60, 48]),
            lineHeight: 1.04,
          }}
        >
          {clip(data.title, 70)}
        </div>
        <div style={{ display: 'flex', marginTop: 20, fontSize: 28, color: palette.muted }}>
          {clip(data.by, 60)}
        </div>
        {data.description ? (
          <div
            style={{
              display: 'flex',
              marginTop: 16,
              fontSize: 25,
              lineHeight: 1.35,
              color: palette.muted,
            }}
          >
            {data.description}
          </div>
        ) : null}
      </div>
      {count > 0 ? (
        <div style={{ ...abs, left: 640, top: 70, width: 520, height: 470 }}>
          {data.posters.map((cover, index) => {
            const size = COVER[cover.shape];
            const step =
              count > 1 ? Math.min(120, Math.round((520 - size.width - 20) / (count - 1))) : 0;
            return (
              <div
                key={index}
                style={{ ...abs, left: index * step, top: 40 + (index % 2 === 0 ? 0 : 36) }}
              >
                <CoverImage cover={cover} width={size.width + 20} height={size.height + 30} />
              </div>
            );
          })}
        </div>
      ) : (
        <div style={{ ...abs, left: 790, top: 130, opacity: 0.92 }}>
          <Mark palette={palette} size={320} />
        </div>
      )}
    </Frame>
  );
}

// ── Person or artist ─────────────────────────────────────────────────────────

export function PersonOg({ data, link }: { data: PersonPreview; link: string }) {
  return (
    <Frame link={link}>
      <div style={{ ...abs, left: 64, top: 150 }}>
        <Avatar src={data.portrait} initials={data.initials} size={290} />
      </div>
      <div style={{ ...abs, left: 450, right: 64, top: 140, flexDirection: 'column' }}>
        <div
          style={{
            display: 'flex',
            fontFamily: SERIF,
            fontSize: titleSize(data.name, [100, 84, 68, 54]),
            lineHeight: 1.02,
          }}
        >
          {clip(data.name, 50)}
        </div>
        {data.roles ? (
          <div style={{ display: 'flex', marginTop: 18, fontSize: 32, color: palette.accent }}>
            {data.roles}
          </div>
        ) : null}
        {data.bio ? (
          <div
            style={{
              display: 'flex',
              marginTop: 20,
              fontSize: 26,
              lineHeight: 1.4,
              color: palette.muted,
            }}
          >
            {data.bio}
          </div>
        ) : null}
      </div>
    </Frame>
  );
}

// ── The site itself ──────────────────────────────────────────────────────────

export function SiteOg() {
  return (
    <Frame footer={false}>
      <div style={{ ...abs, left: 64, top: 0, bottom: 0, alignItems: 'center' }}>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              fontFamily: SERIF,
              fontStyle: 'italic',
              fontSize: 120,
              lineHeight: 1,
            }}
          >
            <Mark palette={palette} size={150} />
            <div style={{ display: 'flex', marginLeft: 24 }}>
              <span>rewatch</span>
              <span style={{ color: palette.accent }}>.</span>
            </div>
          </div>
          <div
            style={{
              display: 'flex',
              marginTop: 34,
              fontFamily: SERIF,
              fontSize: 62,
              lineHeight: 1.1,
            }}
          >
            Where you keep your taste.
          </div>
          <div
            style={{
              display: 'flex',
              marginTop: 18,
              maxWidth: 900,
              fontSize: 30,
              lineHeight: 1.35,
              color: palette.muted,
            }}
          >
            Track films, series, anime and music, rate and review them, and find the people who
            share your taste.
          </div>
        </div>
      </div>
    </Frame>
  );
}

import { SHARE_CARD, titleSize, type ShareLook } from '@/lib/share';
import { BrandRow, layer, PALETTES, SANS, SERIF, Stars, Wash, Watermark } from './parts';
import type { CoverShape, ReviewCardData } from './review';

/**
 * The 9:16 review card: the work's cover, its title, the stars, a few lines of the review and who
 * wrote it. Everything sits between the top 14% and the bottom 20% of the screen.
 */

const COVER_HEIGHT = 460;

const SIZES: Record<CoverShape, { width: number; height: number }> = {
  poster: { width: 307, height: COVER_HEIGHT },
  square: { width: 440, height: 440 },
  still: { width: 680, height: 383 },
};

function Cover({ data }: { data: ReviewCardData }) {
  const { width, height } = SIZES[data.coverShape];
  const frame = {
    width,
    height,
    borderRadius: 18,
    boxShadow: '0 24px 60px rgba(0,0,0,0.38)',
  } as const;
  return (
    <div style={{ display: 'flex', height: COVER_HEIGHT, alignItems: 'center' }}>
      {data.cover ? (
        // eslint-disable-next-line @next/next/no-img-element -- drawn by the image renderer
        <img
          src={data.cover}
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
            padding: 26,
            background: 'linear-gradient(160deg, #2b3a4a, #17161a)',
            color: '#f3efe6',
            fontFamily: SERIF,
            fontSize: 36,
            lineHeight: 1.1,
          }}
        >
          {data.title.length > 40 ? `${data.title.slice(0, 39)}…` : data.title}
        </div>
      )}
    </div>
  );
}

export function ReviewShareCard({ data, look }: { data: ReviewCardData; look: ShareLook }) {
  const palette = PALETTES[look];
  const title = data.title || 'A review';
  return (
    <div
      style={{
        display: 'flex',
        position: 'relative',
        width: SHARE_CARD.width,
        height: SHARE_CARD.height,
        overflow: 'hidden',
        background: palette.bg,
        color: palette.fg,
        fontFamily: SANS,
      }}
    >
      <Wash palette={palette} />
      <Watermark palette={palette} />
      <BrandRow palette={palette} top={270} />

      <div
        style={{
          ...layer,
          left: 90,
          right: 90,
          top: 392,
          flexDirection: 'column',
          alignItems: 'center',
        }}
      >
        <Cover data={data} />

        <div
          style={{
            display: 'flex',
            marginTop: 38,
            maxWidth: 900,
            fontFamily: SERIF,
            fontSize: titleSize(title, [76, 66, 56, 48]),
            lineHeight: 1.05,
            textAlign: 'center',
            justifyContent: 'center',
          }}
        >
          {title.length > 60 ? `${title.slice(0, 59)}…` : title}
        </div>
        {data.subtitle ? (
          <div
            style={{
              display: 'flex',
              marginTop: 14,
              maxWidth: 900,
              fontSize: 32,
              color: palette.muted,
              textAlign: 'center',
              justifyContent: 'center',
            }}
          >
            {data.subtitle}
          </div>
        ) : null}

        {data.halves > 0 ? (
          <div style={{ display: 'flex', marginTop: 30 }}>
            <Stars
              halves={data.halves}
              size={60}
              gap={14}
              color={palette.accent}
              emptyColor={palette.line}
            />
          </div>
        ) : null}

        <div
          style={{
            display: 'flex',
            marginTop: 38,
            maxWidth: 860,
            fontFamily: SERIF,
            fontStyle: 'italic',
            fontSize: data.quote && data.quote.length > 150 ? 42 : 48,
            lineHeight: 1.28,
            textAlign: 'center',
            justifyContent: 'center',
            color: data.quote ? palette.fg : palette.muted,
          }}
        >
          {data.quote
            ? `“${data.quote}”`
            : data.spoilers
              ? 'This review has spoilers. Read it on Rewatch.'
              : 'Read the review on Rewatch.'}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', marginTop: 46 }}>
          <div
            style={{
              display: 'flex',
              padding: 5,
              borderRadius: 999,
              background: palette.accent,
            }}
          >
            {data.avatar ? (
              // eslint-disable-next-line @next/next/no-img-element -- drawn by the image renderer
              <img
                src={data.avatar}
                width={64}
                height={64}
                alt=""
                style={{ width: 64, height: 64, borderRadius: 999, objectFit: 'cover' }}
              />
            ) : (
              <div
                style={{
                  width: 64,
                  height: 64,
                  borderRadius: 999,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: 'linear-gradient(145deg, #4a2f2a, #2b3a4a)',
                  color: '#f3efe6',
                  fontFamily: SERIF,
                  fontSize: 28,
                }}
              >
                {data.initials}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', marginLeft: 22, fontSize: 34 }}>
            <span style={{ color: palette.muted }}>Review by&nbsp;</span>
            <span style={{ fontWeight: 500 }}>{data.authorName}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

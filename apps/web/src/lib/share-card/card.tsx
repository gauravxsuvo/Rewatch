import { initialsOf, nameSize, SHARE_CARD, type ShareLook } from '@/lib/share';
import type { CardData } from './data';
import {
  BrandRow,
  layer,
  PALETTES,
  SANS,
  SERIF,
  toneFor,
  Wash,
  Watermark,
  type Palette,
} from './parts';

/**
 * The 9:16 card, drawn for the image renderer: flexbox and pixel sizes only, on a 1080 by 1920
 * canvas. What matters is kept clear of the top 14% and bottom 20%, where Instagram and
 * WhatsApp put their own buttons.
 */

function Avatar({ data, palette }: { data: CardData; palette: Palette }) {
  const ring = 8;
  const gap = 10;
  const inner = 204;
  return (
    <div
      style={{
        display: 'flex',
        padding: ring,
        borderRadius: 999,
        background: palette.accent,
      }}
    >
      <div style={{ display: 'flex', padding: gap, borderRadius: 999, background: palette.bg }}>
        {data.avatar ? (
          // eslint-disable-next-line @next/next/no-img-element -- drawn by the image renderer
          <img
            src={data.avatar}
            width={inner}
            height={inner}
            alt=""
            style={{ width: inner, height: inner, borderRadius: 999, objectFit: 'cover' }}
          />
        ) : (
          <div
            style={{
              width: inner,
              height: inner,
              borderRadius: 999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'linear-gradient(145deg, #4a2f2a, #2b3a4a)',
              color: '#f3efe6',
              fontFamily: SERIF,
              fontSize: 80,
            }}
          >
            {initialsOf(data.name)}
          </div>
        )}
      </div>
    </div>
  );
}

function Stats({ stats, palette }: { stats: NonNullable<CardData['stats']>; palette: Palette }) {
  const cells = [
    ['Titles', stats.titles],
    ['Hours', stats.hours],
    ['Rewatches', stats.rewatches],
  ] as const;
  return (
    <div
      style={{
        ...layer,
        left: 86,
        right: 86,
        top: 960,
        padding: '28px 0',
        borderTop: `3px solid ${palette.line}`,
        borderBottom: `3px solid ${palette.line}`,
      }}
    >
      {cells.map(([label, value]) => (
        <div
          key={label}
          style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flex: 1 }}
        >
          <div style={{ display: 'flex', fontFamily: SERIF, fontSize: 80, lineHeight: 1 }}>
            {value}
          </div>
          <div
            style={{
              display: 'flex',
              marginTop: 12,
              fontFamily: SANS,
              fontWeight: 500,
              fontSize: 26,
              letterSpacing: 3,
              textTransform: 'uppercase',
              color: palette.muted,
            }}
          >
            {label}
          </div>
        </div>
      ))}
    </div>
  );
}

function Shelf({ shelf, palette }: { shelf: NonNullable<CardData['shelf']>; palette: Palette }) {
  const width = 196;
  const height = shelf.square ? 196 : 294;
  return (
    <div
      style={{
        ...layer,
        left: 0,
        right: 0,
        top: 1185,
        flexDirection: 'column',
        alignItems: 'center',
      }}
    >
      <div
        style={{
          display: 'flex',
          fontFamily: SANS,
          fontWeight: 500,
          fontSize: 26,
          letterSpacing: 3,
          textTransform: 'uppercase',
          color: palette.muted,
        }}
      >
        {shelf.label}
      </div>
      <div style={{ display: 'flex', marginTop: 28 }}>
        {shelf.items.map((item, index) => (
          <div key={item.id} style={{ display: 'flex', marginLeft: index === 0 ? 0 : 26 }}>
            {item.image ? (
              // eslint-disable-next-line @next/next/no-img-element -- drawn by the image renderer
              <img
                src={item.image}
                width={width}
                height={height}
                alt=""
                style={{ width, height, borderRadius: 14, objectFit: 'cover' }}
              />
            ) : (
              <div
                style={{
                  width,
                  height,
                  borderRadius: 14,
                  padding: 18,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'flex-end',
                  background: toneFor(item.id),
                  color: '#f3efe6',
                }}
              >
                <div style={{ display: 'flex', fontFamily: SERIF, fontSize: 28, lineHeight: 1.1 }}>
                  {item.title.length > 40 ? `${item.title.slice(0, 39)}…` : item.title}
                </div>
                {item.year ? (
                  <div
                    style={{
                      display: 'flex',
                      marginTop: 8,
                      fontFamily: SANS,
                      fontSize: 20,
                      opacity: 0.7,
                    }}
                  >
                    {item.year}
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function ShareCard({ data, look }: { data: CardData; look: ShareLook }) {
  const palette = PALETTES[look];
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
          left: 0,
          right: 0,
          top: 400,
          flexDirection: 'column',
          alignItems: 'center',
        }}
      >
        <Avatar data={data} palette={palette} />
        <div
          style={{
            display: 'flex',
            marginTop: 30,
            maxWidth: 940,
            fontFamily: SERIF,
            fontSize: nameSize(data.name),
            lineHeight: 1.05,
            textAlign: 'center',
          }}
        >
          {data.name}
        </div>
        {data.showHandle ? (
          <div style={{ display: 'flex', marginTop: 12, fontSize: 42, color: palette.muted }}>
            @{data.username}
          </div>
        ) : null}
        <div
          style={{
            display: 'flex',
            marginTop: data.showHandle ? 26 : 38,
            padding: '16px 40px',
            borderRadius: 999,
            border: `4px solid ${palette.line}`,
            fontWeight: 500,
            fontSize: 36,
          }}
        >
          {data.link}
        </div>
      </div>

      {data.stats ? <Stats stats={data.stats} palette={palette} /> : null}
      {data.shelf ? <Shelf shelf={data.shelf} palette={palette} /> : null}
    </div>
  );
}

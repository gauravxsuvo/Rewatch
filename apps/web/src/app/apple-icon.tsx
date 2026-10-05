import { ImageResponse } from 'next/og';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

/** The home screen icon: the mark on the dark ground, full bleed (the phone rounds the corners). */
export default function AppleIcon() {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#0c0c0e',
      }}
    >
      <svg xmlns="http://www.w3.org/2000/svg" width="146" height="146" viewBox="0 0 100 100">
        <g transform="translate(0 -4)">
          <rect
            x="38"
            y="18"
            width="40"
            height="60"
            rx="9"
            fill="none"
            stroke="#f3f1ec"
            strokeWidth="7"
          />
          <rect x="22" y="30" width="40" height="60" rx="9" fill="#0c0c0e" />
          <rect x="22" y="30" width="40" height="60" rx="9" fill="#ff6a3d" />
          <circle cx="52" cy="41" r="4.2" fill="#0c0c0e" />
        </g>
      </svg>
    </div>,
    size,
  );
}

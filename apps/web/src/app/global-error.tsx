'use client';

/**
 * The last resort: the root layout itself failed, so there is no shell, no fonts and no
 * styles to lean on. Plain and self-contained.
 */
export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100dvh',
          display: 'grid',
          placeItems: 'center',
          background: '#0c0c0e',
          color: '#f3f1ec',
          fontFamily: 'system-ui, sans-serif',
          textAlign: 'center',
          padding: '1.5rem',
        }}
      >
        <div>
          <h1 style={{ fontFamily: 'Georgia, serif', fontStyle: 'italic', fontWeight: 400 }}>
            rewatch<span style={{ color: '#ff6a3d' }}>.</span>
          </h1>
          <p style={{ color: '#a6a3ab' }}>
            Something went wrong on our side. It is probably brief, so try again in a moment.
          </p>
          <button
            onClick={reset}
            style={{
              marginTop: '1rem',
              padding: '0.7rem 1.4rem',
              borderRadius: 999,
              border: 0,
              background: '#ff6a3d',
              color: '#160a05',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}

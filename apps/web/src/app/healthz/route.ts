/** Liveness for the platform and the container health check: answers without touching the API. */
export function GET() {
  return new Response('ok', {
    headers: { 'cache-control': 'no-store', 'content-type': 'text/plain' },
  });
}

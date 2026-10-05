import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';
import { browser, signup } from './support/auth';

const ctx = useTestApp();

/**
 * A button that only sends a POST (sign out, follow, mute) has no body and no Content-Type. A hop
 * that does not know the length in advance sends such a request as an empty chunked body, which
 * Fastify takes for a body of an unknown type and refuses with 415, so every one of those buttons
 * stopped working at once. An empty body needs no parser; anything else is still refused.
 */
describe('a request with no body', () => {
  it('is accepted when it arrives as an empty chunked body without a content type', async () => {
    const user = await signup(ctx().app);
    const res = await ctx().app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: { ...browser(user.cookie), 'transfer-encoding': 'chunked' },
    });
    expect(res.statusCode).toBe(204);
    expect(res.cookies.find((c) => c.name === 'rewatch_session')?.value).toBe('');
  });

  it('is accepted with a content length of 0, as a browser sends it', async () => {
    const user = await signup(ctx().app);
    const res = await ctx().app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: { ...browser(user.cookie), 'content-length': '0' },
    });
    expect(res.statusCode).toBe(204);
  });

  it('still refuses a body that has no content type', async () => {
    const user = await signup(ctx().app);
    const res = await ctx().app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: browser(user.cookie),
      payload: 'hello',
    });
    expect(res.statusCode).toBe(415);
    expect(res.json().error.code).toBe('unsupported_media_type');
  });

  it('still refuses text/plain, even with nothing in it (a form can send that without a preflight)', async () => {
    const user = await signup(ctx().app);
    for (const payload of ['', 'hello']) {
      const res = await ctx().app.inject({
        method: 'POST',
        url: '/v1/auth/logout',
        headers: { ...browser(user.cookie), 'content-type': 'text/plain' },
        payload,
      });
      expect(res.statusCode, `text/plain with ${JSON.stringify(payload)}`).toBe(415);
    }
  });
});

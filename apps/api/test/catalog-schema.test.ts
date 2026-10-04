import { describe, expect, it } from 'vitest';
import { useTestApp } from './support/app';

const ctx = useTestApp();

const sql = (text: string, params: unknown[] = []) => ctx().database.pool.query(text, params);

async function insertMedia(values: {
  kind: string;
  title?: string;
  parentId?: string | null;
  position?: number | null;
  slug?: string | null;
  discNumber?: number | null;
}): Promise<string> {
  const { rows } = await sql(
    `INSERT INTO media (kind, title, parent_id, position, slug, disc_number)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [
      values.kind,
      values.title ?? 'Untitled',
      values.parentId ?? null,
      values.position ?? null,
      values.slug ?? null,
      values.discNumber ?? null,
    ],
  );
  return rows[0].id;
}

let counter = 0;
const slug = (prefix: string) => `${prefix}-${++counter}`;

async function rejection(
  promise: Promise<unknown>,
): Promise<{ code?: string; constraint?: string }> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e as { code?: string; constraint?: string },
  );
  if (!error) throw new Error('expected the statement to be rejected');
  return error;
}

describe('media hierarchy trigger', () => {
  it('accepts series → season → episode and album → track', async () => {
    const series = await insertMedia({ kind: 'series', slug: slug('series') });
    const season = await insertMedia({ kind: 'season', parentId: series, position: 1 });
    await insertMedia({ kind: 'episode', parentId: season, position: 1 });
    const album = await insertMedia({ kind: 'album', slug: slug('album') });
    await insertMedia({
      kind: 'track',
      parentId: album,
      position: 1,
      slug: slug('track'),
      discNumber: 2,
    });
  });

  it('rejects a parent of the wrong kind', async () => {
    const film = await insertMedia({ kind: 'film', slug: slug('film') });
    const error = await rejection(insertMedia({ kind: 'season', parentId: film, position: 1 }));
    expect(error).toMatchObject({ code: '23514', constraint: 'media_hierarchy_check' });

    const series = await insertMedia({ kind: 'series', slug: slug('series') });
    expect(
      await rejection(insertMedia({ kind: 'episode', parentId: series, position: 1 })),
    ).toMatchObject({ constraint: 'media_hierarchy_check' });
  });

  it('rejects children without a parent and top-level works with one', async () => {
    expect(await rejection(insertMedia({ kind: 'episode', position: 1 }))).toMatchObject({
      constraint: 'media_hierarchy_check',
    });
    const series = await insertMedia({ kind: 'series', slug: slug('series') });
    expect(await rejection(insertMedia({ kind: 'season', parentId: series }))).toMatchObject({
      constraint: 'media_position_check',
    });
    expect(
      await rejection(
        insertMedia({ kind: 'film', slug: slug('film'), parentId: series, position: 1 }),
      ),
    ).toMatchObject({ constraint: 'media_hierarchy_check' });
  });

  it('requires slugs exactly for slug-addressed kinds', async () => {
    expect(await rejection(insertMedia({ kind: 'film' }))).toMatchObject({
      constraint: 'media_slug_presence_check',
    });
    const series = await insertMedia({ kind: 'series', slug: slug('series') });
    expect(
      await rejection(
        insertMedia({ kind: 'season', parentId: series, position: 1, slug: 'season-1' }),
      ),
    ).toMatchObject({ constraint: 'media_slug_presence_check' });
  });

  it('rejects re-parenting under the wrong kind and changing kind', async () => {
    const series = await insertMedia({ kind: 'series', slug: slug('series') });
    const season = await insertMedia({ kind: 'season', parentId: series, position: 1 });
    const album = await insertMedia({ kind: 'album', slug: slug('album') });
    expect(
      await rejection(sql('UPDATE media SET parent_id = $1 WHERE id = $2', [album, season])),
    ).toMatchObject({ constraint: 'media_hierarchy_check' });
    expect(
      await rejection(sql(`UPDATE media SET kind = 'film' WHERE id = $1`, [series])),
    ).toMatchObject({ constraint: 'media_kind_immutable_check' });
  });

  it('allows disc numbers on tracks only', async () => {
    const series = await insertMedia({ kind: 'series', slug: slug('series') });
    expect(
      await rejection(
        insertMedia({ kind: 'season', parentId: series, position: 1, discNumber: 1 }),
      ),
    ).toMatchObject({ constraint: 'media_disc_number_check' });
  });
});

describe('media constraints', () => {
  it('rejects a duplicate position under the same parent (S1E1 twice)', async () => {
    const series = await insertMedia({ kind: 'series', slug: slug('series') });
    const season = await insertMedia({ kind: 'season', parentId: series, position: 1 });
    await insertMedia({ kind: 'episode', parentId: season, position: 1 });
    expect(
      await rejection(insertMedia({ kind: 'episode', parentId: season, position: 1 })),
    ).toMatchObject({
      code: '23505',
      constraint: 'media_children_key',
    });
  });

  it('treats an unset disc as disc 1 for track uniqueness', async () => {
    const album = await insertMedia({ kind: 'album', slug: slug('album') });
    await insertMedia({ kind: 'track', parentId: album, position: 1, slug: slug('t') });
    expect(
      await rejection(
        insertMedia({
          kind: 'track',
          parentId: album,
          position: 1,
          slug: slug('t'),
          discNumber: 1,
        }),
      ),
    ).toMatchObject({ constraint: 'media_children_key' });
    await insertMedia({
      kind: 'track',
      parentId: album,
      position: 1,
      slug: slug('t'),
      discNumber: 2,
    });
  });

  it('keeps slugs unique per kind only', async () => {
    const shared = slug('shared');
    await insertMedia({ kind: 'film', slug: shared });
    await insertMedia({ kind: 'album', slug: shared });
    expect(await rejection(insertMedia({ kind: 'film', slug: shared }))).toMatchObject({
      constraint: 'media_kind_slug_key',
    });
  });

  it('rejects malformed slugs', async () => {
    expect(await rejection(insertMedia({ kind: 'film', slug: 'Not A Slug' }))).toMatchObject({
      constraint: 'media_slug_check',
    });
  });

  it('protects parents from deletion while they have children', async () => {
    const album = await insertMedia({ kind: 'album', slug: slug('album') });
    await insertMedia({ kind: 'track', parentId: album, position: 1, slug: slug('t') });
    const error = await rejection(sql('DELETE FROM media WHERE id = $1', [album]));
    // ON DELETE RESTRICT: PostgreSQL 18 reports restrict_violation, earlier versions foreign_key_violation.
    expect(['23001', '23503']).toContain((error as { code?: string }).code);
  });

  it('maintains an accent-insensitive search vector', async () => {
    const id = await insertMedia({
      kind: 'film',
      slug: slug('amelie'),
      title: 'Le Fabuleux Destin d’Amélie Poulain',
    });
    const { rows } = await sql(
      `SELECT search_vector @@ to_tsquery('simple', 'amelie') AS hit FROM media WHERE id = $1`,
      [id],
    );
    expect(rows[0].hit).toBe(true);
  });
});

describe('external ids', () => {
  it('belong to exactly one media or person', async () => {
    const film = await insertMedia({ kind: 'film', slug: slug('film') });
    const { rows } = await sql(
      `INSERT INTO people (kind, name, slug) VALUES ('person', 'Someone', $1) RETURNING id`,
      [slug('someone')],
    );
    expect(
      await rejection(
        sql(
          `INSERT INTO external_ids (media_id, person_id, namespace, external_id) VALUES ($1, $2, 'imdb', 'tt1')`,
          [film, rows[0].id],
        ),
      ),
    ).toMatchObject({ constraint: 'external_ids_arc_check' });
    expect(
      await rejection(
        sql(`INSERT INTO external_ids (namespace, external_id) VALUES ('imdb', 'tt2')`),
      ),
    ).toMatchObject({ constraint: 'external_ids_arc_check' });
  });

  it('are unique per namespace for media, and separately for people', async () => {
    const a = await insertMedia({ kind: 'film', slug: slug('film') });
    const b = await insertMedia({ kind: 'film', slug: slug('film') });
    await sql(
      `INSERT INTO external_ids (media_id, namespace, external_id) VALUES ($1, 'imdb', 'tt42')`,
      [a],
    );
    expect(
      await rejection(
        sql(
          `INSERT INTO external_ids (media_id, namespace, external_id) VALUES ($1, 'imdb', 'tt42')`,
          [b],
        ),
      ),
    ).toMatchObject({ constraint: 'external_ids_media_key' });
  });
});

describe('lookups', () => {
  it('seeds every media kind with its hierarchy', async () => {
    const { rows } = await sql(
      'SELECT code, parent_kind, addressed_by FROM media_kinds ORDER BY sort_order',
    );
    expect(rows).toEqual([
      { code: 'film', parent_kind: null, addressed_by: 'slug' },
      { code: 'series', parent_kind: null, addressed_by: 'slug' },
      { code: 'season', parent_kind: 'series', addressed_by: 'position' },
      { code: 'episode', parent_kind: 'season', addressed_by: 'position' },
      { code: 'album', parent_kind: null, addressed_by: 'slug' },
      { code: 'track', parent_kind: 'album', addressed_by: 'slug' },
    ]);
  });

  it('seeds genres and formats, anime being a format (ADR-007)', async () => {
    const { rows } = await sql(`SELECT type FROM genres WHERE slug = 'anime'`);
    expect(rows[0].type).toBe('format');
    const { rows: counts } = await sql('SELECT type, count(*)::int AS n FROM genres GROUP BY type');
    expect(Object.fromEntries(counts.map((r) => [r.type, r.n]))).toMatchObject({
      genre: expect.any(Number),
      format: expect.any(Number),
    });
  });
});

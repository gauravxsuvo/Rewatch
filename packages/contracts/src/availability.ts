import { z } from 'zod';
import { mediaIdParamsSchema } from './media';

// ── Where to watch and where to listen (ADR-082) ─────────────────────────────

/** How a title can be had: with a subscription, free (with or without ads), to rent, to buy. */
export const OFFER_TYPES = ['stream', 'free', 'rent', 'buy'] as const;
export type OfferType = (typeof OFFER_TYPES)[number];

export const offerProviderSchema = z.object({
  /** The source's own id for the service; stable for a given service. */
  id: z.string(),
  name: z.string(),
  logoUrl: z.string().nullable(),
  /** Where to open it, when the source gave a link for this service itself. */
  url: z.string().nullable(),
});

export const offerGroupSchema = z.object({
  type: z.enum(OFFER_TYPES),
  providers: z.array(offerProviderSchema),
});

/** A music service. `direct` is a link to this very album or song; otherwise it opens a search for it. */
export const platformSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  direct: z.boolean(),
});

/**
 * Where a work can be seen (`watch`: films, series, seasons and episodes, by country) or heard
 * (`listen`: albums and songs, on the music services). Either list may be empty: nothing is known.
 */
export const availabilitySchema = z.object({
  mode: z.enum(['watch', 'listen']),
  /** The country the offers are for (watch); null for music and for services without countries. */
  country: z.string().nullable(),
  /** Countries the source knows offers in, for choosing another. */
  countries: z.array(z.string()),
  offers: z.array(offerGroupSchema),
  /** A page with every offer for the country, when the source has one. */
  link: z.string().nullable(),
  platforms: z.array(platformSchema),
  /** Who the offers come from, where their terms ask for it to be shown. */
  credit: z.object({ name: z.string(), url: z.string() }).nullable(),
  /** When the source was last asked. */
  checkedAt: z.iso.datetime().nullable(),
});

export const availabilityParamsSchema = mediaIdParamsSchema;

export const availabilityQuerySchema = z.object({
  /** ISO 3166-1 alpha-2; when absent the API picks the best country it has offers for. */
  country: z
    .string()
    .regex(/^[A-Za-z]{2}$/, 'Invalid country')
    .transform((value) => value.toUpperCase())
    .optional(),
});

export type OfferProvider = z.infer<typeof offerProviderSchema>;
export type OfferGroup = z.infer<typeof offerGroupSchema>;
export type Platform = z.infer<typeof platformSchema>;
export type Availability = z.infer<typeof availabilitySchema>;

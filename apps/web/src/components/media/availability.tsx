import type { Availability, MediaDetail, OfferType } from '@rewatch/contracts';
import { cookies, headers } from 'next/headers';
import Image from 'next/image';
import { apiServer } from '@/lib/api/server';
import { COUNTRY_COOKIE, pickCountry } from '@/lib/country';
import { countryName } from '@/lib/media';
import { NextArrow } from '@/components/ui/icons';
import { CountryPicker } from './country-picker';
import { ServiceIcon } from './service-icons';

const OFFER_LABEL: Record<OfferType, { title: string; note: string }> = {
  stream: { title: 'Stream', note: 'with a subscription' },
  free: { title: 'Free', note: 'with or without ads' },
  rent: { title: 'Rent', note: 'pay per title' },
  buy: { title: 'Buy', note: 'to keep' },
};

/** Where a film or series can be watched, or an album or song heard, on the page of the work. */
export async function AvailabilitySection({ media }: { media: MediaDetail }) {
  const store = await cookies();
  const incoming = await headers();
  const country = pickCountry({
    chosen: store.get(COUNTRY_COOKIE)?.value,
    edge: incoming.get('cf-ipcountry') ?? incoming.get('x-vercel-ip-country'),
    acceptLanguage: incoming.get('accept-language'),
  });
  const data = await apiServer<Availability>(
    `/media/${media.id}/availability${country ? `?country=${country}` : ''}`,
  ).catch(() => null);
  if (!data) return null;
  return data.mode === 'watch' ? <WhereToWatch data={data} /> : <WhereToListen data={data} />;
}

function Provider({
  name,
  logoUrl,
  url,
}: {
  name: string;
  logoUrl: string | null;
  url: string | null;
}) {
  const inside = (
    <>
      {logoUrl ? (
        <Image src={logoUrl} alt="" width={32} height={32} className="size-8 rounded-lg" />
      ) : (
        <span aria-hidden className="size-8 rounded-lg bg-surface-2" />
      )}
      <span className="text-sm font-medium">{name}</span>
    </>
  );
  const box =
    'flex items-center gap-2.5 rounded-xl py-1.5 pl-1.5 pr-3.5 ring-1 ring-inset ring-line';
  return url ? (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`${box} transition-colors hover:ring-line-strong`}
    >
      {inside}
    </a>
  ) : (
    <span className={box}>{inside}</span>
  );
}

function WhereToWatch({ data }: { data: Availability }) {
  // Nothing is known of this title anywhere: no card, rather than a card of nothing.
  if (data.countries.length === 0 && data.offers.length === 0) return null;
  const country = data.country;
  return (
    <section
      aria-labelledby="watch-heading"
      className="mt-10 rounded-2xl p-5 ring-1 ring-inset ring-line sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h2 id="watch-heading" className="font-display text-2xl">
          Where to watch
        </h2>
        {country ? <CountryPicker current={country} options={data.countries} /> : null}
      </div>

      {data.offers.length > 0 ? (
        <div className="mt-5 grid gap-5">
          {data.offers.map((group) => (
            <div
              key={group.type}
              className="grid gap-2.5 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4"
            >
              <p className="pt-1.5 text-sm">
                <span className="font-medium">{OFFER_LABEL[group.type].title}</span>
                <span className="block text-xs text-subtle">{OFFER_LABEL[group.type].note}</span>
              </p>
              <ul className="flex flex-wrap gap-2">
                {group.providers.map((provider) => (
                  <li key={provider.id}>
                    <Provider name={provider.name} logoUrl={provider.logoUrl} url={provider.url} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-4 text-sm text-muted">
          Not on a streaming service, and not to rent or buy, in{' '}
          {country ? countryName(country) : 'your country'} right now.
          {data.countries.length > 0
            ? ` It is on offer in ${data.countries.length} other ${data.countries.length === 1 ? 'country' : 'countries'}. Pick one to see where.`
            : ''}
        </p>
      )}

      <p className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-subtle">
        {data.link && country && data.offers.length > 0 ? (
          <a
            href={data.link}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-muted hover:text-fg"
          >
            All options in {countryName(country)} <NextArrow />
          </a>
        ) : null}
        <span>Availability changes often.</span>
        {country &&
        data.offers.some((group) => group.providers.some((provider) => provider.url)) ? (
          <span>
            Services open on their own site, at a search for the title where they have one.
          </span>
        ) : null}
      </p>
    </section>
  );
}

function WhereToListen({ data }: { data: Availability }) {
  if (data.platforms.length === 0) return null;
  const direct = data.platforms.filter((platform) => platform.direct);
  const searched = data.platforms.filter((platform) => !platform.direct);
  const pill =
    'inline-flex h-9 items-center gap-2 rounded-full pl-2 pr-4 text-sm font-medium transition-colors';
  return (
    <section
      aria-labelledby="listen-heading"
      className="mt-10 rounded-2xl p-5 ring-1 ring-inset ring-line sm:p-6"
    >
      <h2 id="listen-heading" className="font-display text-2xl">
        Where to listen
      </h2>
      <div className="mt-5 grid gap-5">
        {direct.length > 0 ? (
          <div className="grid gap-2.5 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4">
            <p className="pt-1.5 text-sm font-medium">Open in</p>
            <ul className="flex flex-wrap gap-2">
              {direct.map((platform) => (
                <li key={platform.id}>
                  <a
                    href={platform.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${pill} bg-fg text-bg hover:opacity-85`}
                  >
                    <ServiceIcon id={platform.id} />
                    {platform.name}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {searched.length > 0 ? (
          <div className="grid gap-2.5 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4">
            <p className="pt-1.5 text-sm">
              <span className="font-medium">{direct.length > 0 ? 'Search on' : 'Find it on'}</span>
              <span className="block text-xs text-subtle">opens a search</span>
            </p>
            <ul className="flex flex-wrap gap-2">
              {searched.map((platform) => (
                <li key={platform.id}>
                  <a
                    href={platform.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${pill} text-fg ring-1 ring-inset ring-line hover:ring-line-strong`}
                  >
                    <ServiceIcon id={platform.id} />
                    {platform.name}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      {data.link ? (
        <p className="mt-5 text-xs text-subtle">
          <a
            href={data.link}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-muted hover:text-fg"
          >
            Every service <NextArrow />
          </a>
        </p>
      ) : null}
    </section>
  );
}

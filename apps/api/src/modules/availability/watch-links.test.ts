import { describe, expect, it } from 'vitest';
import { WATCH_SERVICES, key, watchLink } from './watch-links';

describe('where a chip for a service leads', () => {
  it('opens the service`s own search for the title where it takes one', () => {
    expect(watchLink('Netflix', 'Dune: Part Two', 2024)).toBe(
      'https://www.netflix.com/search?q=Dune%3A%20Part%20Two',
    );
    expect(watchLink('Amazon Video', 'Arrival')).toBe(
      'https://www.primevideo.com/search?phrase=Arrival',
    );
    expect(watchLink('Hulu', 'Alien')).toBe('https://www.hulu.com/search?q=Alien');
    expect(watchLink('Tubi TV', 'Alien')).toBe('https://tubitv.com/search/Alien');
  });

  it('adds the year where it helps the search find the film', () => {
    expect(watchLink('YouTube', 'Dune', 1984)).toBe(
      'https://www.youtube.com/results?search_query=Dune%201984',
    );
    expect(watchLink('YouTube', 'Dune', null)).toBe(
      'https://www.youtube.com/results?search_query=Dune',
    );
    // The others search by title alone: a year would only hide it.
    expect(watchLink('Netflix', 'Dune', 1984)).toBe('https://www.netflix.com/search?q=Dune');
  });

  it('opens the front page of a service with no search address', () => {
    expect(watchLink('Foxtel Now', 'Dune')).toBe('https://www.foxtel.com.au');
    expect(watchLink('Sky Store', 'Dune')).toBe('https://www.skystore.com');
  });

  it('searches the shop of the country the visitor is looking at, where a service has one in each', () => {
    expect(watchLink('Apple TV Store', 'Dune', 1984, 'AU')).toBe(
      'https://tv.apple.com/au/search?term=Dune',
    );
    expect(watchLink('Google Play Movies', 'Dune', 1984, 'in')).toBe(
      'https://play.google.com/store/search?q=Dune&c=movies&gl=IN',
    );
    // No country in play, or one that is not a code: the United States.
    expect(watchLink('Apple TV Store', 'Dune')).toBe('https://tv.apple.com/us/search?term=Dune');
    expect(watchLink('Apple TV Store', 'Dune', null, 'nonsense')).toBe(
      'https://tv.apple.com/us/search?term=Dune',
    );
  });

  it('knows a service by name whatever the case, spacing and "+"', () => {
    expect(watchLink('Disney+', 'x')).toBe(watchLink('Disney Plus', 'x'));
    expect(watchLink('disney plus', 'x')).toBe('https://www.disneyplus.com');
    expect(watchLink('  NETFLIX ', 'x')).toBe(watchLink('Netflix', 'x'));
    expect(key('Paramount+ Amazon Channel')).toBe('paramountplusamazonchannel');
  });

  it('sends a channel in another service`s store to that store', () => {
    expect(watchLink('HBO Max Amazon Channel', 'Dune')).toBe(
      'https://www.primevideo.com/search?phrase=Dune',
    );
    expect(watchLink('Lionsgate+ Amazon Channel', 'Dune')).toBe(
      'https://www.primevideo.com/search?phrase=Dune',
    );
    expect(watchLink('Paramount Plus Apple TV channel', 'Dune', null, 'GB')).toBe(
      'https://tv.apple.com/gb/search?term=Dune',
    );
  });

  it('has no link for a service it does not know, rather than one that goes elsewhere', () => {
    expect(watchLink('Totally Unknown Streaming', 'Dune')).toBeNull();
    expect(watchLink('', 'Dune')).toBeNull();
  });

  it('keeps a title from breaking the address', () => {
    expect(watchLink('Netflix', 'Tom & Jerry / "Quote" #1?')).toBe(
      'https://www.netflix.com/search?q=Tom%20%26%20Jerry%20%2F%20%22Quote%22%20%231%3F',
    );
    const long = watchLink('Netflix', 'x'.repeat(500))!;
    expect(long.length).toBeLessThan(160);
  });

  it('holds only https addresses, and a search address always has a place for the text', () => {
    const services = Object.values(WATCH_SERVICES);
    expect(services.length).toBeGreaterThan(100);
    for (const service of services) {
      expect(service.home).toMatch(/^https:\/\//);
      if (service.search) {
        expect(service.search).toMatch(/^https:\/\//);
        expect(service.search.split('{q}')).toHaveLength(2);
      }
    }
  });
});

import type { LanguageList } from '@rewatch/contracts';
import { AGE_CHOICES, EXPLICIT_CHOICES } from '@rewatch/contracts';
import Link from 'next/link';
import { CheckIcon } from '@/components/ui/icons';
import { FilterMenu } from '@/components/ui/filter-menu';
import { cn } from '@/lib/cn';
import {
  AGE_LABEL,
  AGE_NOTE,
  EXPLICIT_LABEL,
  ratingSummary,
  toggleAge,
  type Facts,
} from '@/lib/facts';
import { languageName } from '@/lib/media';

/** One line of a menu: a link, ticked when it is chosen. */
function Row({
  href,
  chosen,
  label,
  note,
  count,
}: {
  href: string;
  chosen: boolean;
  label: string;
  note?: string;
  count?: number;
}) {
  return (
    <li>
      <Link
        href={href}
        aria-current={chosen ? 'true' : undefined}
        className="flex items-center justify-between gap-6 rounded-lg px-3 py-2 text-sm hover:bg-surface-2"
      >
        <span className="min-w-0">
          <span className={cn('block', chosen && 'font-medium')}>{label}</span>
          {note ? <span className="block text-xs text-subtle">{note}</span> : null}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {count !== undefined ? (
            <span className="text-xs tabular-nums text-subtle">{count.toLocaleString('en')}</span>
          ) : null}
          {chosen ? <CheckIcon className="size-4 text-accent" /> : <span className="size-4" />}
        </span>
      </Link>
    </li>
  );
}

const Heading = ({ children }: { children: string }) => (
  <p className="px-3 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-subtle">
    {children}
  </p>
);

/**
 * "Language": the original languages works in the catalog have, the most common first. One is
 * chosen at a time. `hrefFor` gives the address with the language changed.
 */
export function LanguageMenu({
  languages,
  facts,
  hrefFor,
}: {
  languages: LanguageList['items'];
  facts: Facts;
  hrefFor: (changes: Partial<Facts>) => string;
}) {
  // A language in the address that no work has still shows as chosen, so it can be undone.
  const listed = languages.some((item) => item.code === facts.language);
  const items =
    facts.language && !listed ? [{ code: facts.language, count: 0 }, ...languages] : languages;
  return (
    <FilterMenu
      label="Language"
      value={languageName(facts.language ?? null) ?? 'Any'}
      active={facts.language !== undefined}
    >
      <ul className="max-h-80 min-w-56 space-y-0.5 overflow-y-auto">
        <Row
          href={hrefFor({ language: undefined })}
          chosen={facts.language === undefined}
          label="Any language"
        />
        {items.map((item) => (
          <Row
            key={item.code}
            href={hrefFor({ language: item.code })}
            chosen={item.code === facts.language}
            label={languageName(item.code) ?? item.code}
            count={item.count > 0 ? item.count : undefined}
          />
        ))}
      </ul>
    </FilterMenu>
  );
}

/**
 * "Rating": the age rating (films and series; several can be chosen at once) and the lyrics
 * (albums and songs). `ages` and `lyrics` say which of the two the page can use.
 */
export function RatingMenu({
  facts,
  ages,
  lyrics,
  hrefFor,
}: {
  facts: Facts;
  ages: boolean;
  lyrics: boolean;
  hrefFor: (changes: Partial<Facts>) => string;
}) {
  const set = facts.rated !== undefined || facts.explicit !== undefined;
  return (
    <FilterMenu label="Rating" value={ratingSummary(facts)} active={set}>
      <div className="min-w-64 max-w-80 space-y-2">
        {ages ? (
          <section aria-label="Age rating">
            <Heading>Age rating</Heading>
            <ul className="space-y-0.5">
              {AGE_CHOICES.map((choice) => (
                <Row
                  key={choice}
                  href={hrefFor({ rated: toggleAge(facts.rated, choice) })}
                  chosen={facts.rated?.includes(choice) ?? false}
                  label={AGE_LABEL[choice]}
                  note={AGE_NOTE[choice]}
                />
              ))}
            </ul>
            <p className="px-3 pb-1 pt-2 text-xs text-subtle">
              Choose one or more. Works without a rating are left out.
            </p>
          </section>
        ) : null}
        {lyrics ? (
          <section aria-label="Lyrics">
            <Heading>Lyrics</Heading>
            <ul className="space-y-0.5">
              {EXPLICIT_CHOICES.map((choice) => (
                <Row
                  key={choice}
                  href={hrefFor({ explicit: facts.explicit === choice ? undefined : choice })}
                  chosen={facts.explicit === choice}
                  label={EXPLICIT_LABEL[choice]}
                />
              ))}
            </ul>
            <p className="px-3 pb-1 pt-2 text-xs text-subtle">
              Music without a marking is left out.
            </p>
          </section>
        ) : null}
      </div>
    </FilterMenu>
  );
}

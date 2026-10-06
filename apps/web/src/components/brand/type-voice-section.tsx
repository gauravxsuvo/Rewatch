import { CheckIcon, CloseIcon } from '@/components/ui/icons';
import {
  LINES,
  TYPE_NOTES,
  TYPE_SCALE,
  VOICE_RULES,
  WE_DO_NOT_SAY,
  WE_SAY,
} from '@/lib/brand/brand';
import { cn } from '@/lib/cn';
import { BrandSection, Card, DataTable, Sub } from './section';

export function TypeSection() {
  return (
    <BrandSection
      id="type"
      number="04"
      title="A serif that remembers, a sans that gets out of the way"
      lede="Newsreader speaks for the brand: the name, the headlines, the numerals. Inter says everything the interface has to say. Both are free to use, forever, under the SIL Open Font License."
    >
      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <div className="flex flex-col justify-between gap-6 rounded-3xl bg-surface p-6 ring-1 ring-inset ring-line sm:p-10">
          <p className="text-sm font-medium tracking-wide text-muted">
            Newsreader · display, names, numerals
          </p>
          <p
            aria-hidden
            className="font-display text-[clamp(5rem,3rem+9vw,10rem)] leading-[0.9] tracking-[-0.04em]"
          >
            R<em>r</em>
            <span className="text-accent">.</span>
          </p>
          <p className="break-words font-display text-2xl leading-normal text-muted">
            Aa Bb Cc Dd Ee Ff Gg Hh Ii Jj Kk Ll Mm Nn Oo Pp Qq Rr Ss Tt Uu Vv Ww Xx Yy Zz{' '}
            <em>rewatch taste 0123456789</em>
          </p>
          <p className="text-sm text-muted">
            Regular and italic, one weight. Italic is for the wordmark and for one accented word in
            a line.
          </p>
        </div>
        <div className="flex flex-col justify-between gap-6 rounded-3xl bg-surface p-6 ring-1 ring-inset ring-line sm:p-10">
          <p className="text-sm font-medium tracking-wide text-muted">
            Inter · interface, labels, body
          </p>
          <p
            aria-hidden
            className="text-[clamp(5rem,3rem+9vw,10rem)] font-medium leading-[0.9] tracking-[-0.045em]"
          >
            Aa
          </p>
          <p className="break-words text-lg leading-normal text-muted">
            Aa Bb Cc Dd Ee Ff Gg Hh Ii Jj Kk Ll Mm Nn Oo Pp Qq Rr Ss Tt Uu Vv Ww Xx Yy Zz 0123456789
          </p>
          <p className="text-sm text-muted">Regular 400 and medium 500. Never for headlines.</p>
        </div>
      </div>

      <Sub
        title="The scale"
        intro="Taken from the product's own pages. Headings use a tight negative tracking, which loosens as the type gets smaller. Sentence case throughout."
      >
        <div className="rounded-3xl bg-surface px-6 py-2 ring-1 ring-inset ring-line sm:px-10">
          {TYPE_SCALE.map((row) => (
            <div
              key={row.name}
              className="grid gap-1.5 border-b border-line py-5 last:border-b-0 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-5"
            >
              <p className="text-[13px] leading-snug text-muted">
                <b className="block text-sm font-medium text-fg">{row.name}</b>
                {row.spec}
              </p>
              <p className={row.className}>
                {row.name === 'Display' ? (
                  <>
                    This is where you keep your <em className="text-accent">taste.</em>
                  </>
                ) : (
                  row.sample
                )}
              </p>
            </div>
          ))}
        </div>
      </Sub>

      <div className="grid gap-3 md:grid-cols-3">
        {TYPE_NOTES.map((note) => (
          <Card key={note.title} className="grid content-start gap-2 p-5">
            <h4 className="font-display text-xl">{note.title}</h4>
            <p className="text-sm text-muted">{note.body}</p>
          </Card>
        ))}
      </div>
    </BrandSection>
  );
}

function SayList({ title, items, yes }: { title: string; items: readonly string[]; yes: boolean }) {
  return (
    <Card className="grid content-start gap-4 p-6">
      <h3
        className={cn(
          'flex items-center gap-2.5 text-[15px] font-medium',
          yes ? 'text-success' : 'text-danger',
        )}
      >
        {yes ? <CheckIcon /> : <CloseIcon />} {title}
      </h3>
      <ul>
        {items.map((item) => (
          <li
            key={item}
            className={cn(
              'border-t border-line py-3 font-display text-xl leading-snug',
              !yes && 'text-muted line-through decoration-danger/70',
            )}
          >
            {item}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function VoiceSection() {
  return (
    <BrandSection
      id="voice"
      number="05"
      title="Plain words, said warmly"
      lede="Rewatch talks like a friend who has seen the film and wants to know what you thought. Short sentences. Real names for things. No hype."
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {VOICE_RULES.map((rule) => (
          <Card key={rule.title} className="grid content-start gap-2 p-5">
            <h3 className="font-display text-xl">{rule.title}</h3>
            <p className="text-[15px] text-muted">{rule.body}</p>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <SayList title="We say" items={WE_SAY} yes />
        <SayList title="We do not say" items={WE_DO_NOT_SAY} yes={false} />
      </div>

      <Sub
        title="Lines to reuse"
        intro="Four sizes of the same idea, so there is always one that fits the space."
      >
        <DataTable head={['Line', 'Where it goes']}>
          {LINES.map((row) => (
            <tr key={row.line}>
              <td
                className={cn(
                  row.display
                    ? 'font-display text-[1.375rem] leading-snug'
                    : 'max-w-[52ch] text-muted',
                )}
              >
                {row.line}
              </td>
              <td className="text-sm text-muted">{row.use}</td>
            </tr>
          ))}
        </DataTable>
      </Sub>
    </BrandSection>
  );
}

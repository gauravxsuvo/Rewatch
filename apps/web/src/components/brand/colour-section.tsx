import { Stars } from '@/components/tracking/stars';
import {
  ART_TONES,
  CONTRAST_PAIRS,
  DARK_SWATCHES,
  EMBER_FOR_SMALL_TEXT,
  GROUND_STEPS,
  LIGHT_SWATCHES,
  measure,
  PROPORTIONS,
  SHARE_LOOKS,
} from '@/lib/brand/brand';
import { contrastRatio, formatRatio, type Grade } from '@/lib/brand/contrast';
import { cn } from '@/lib/cn';
import { StepButton, Swatch } from './interactive';
import { BrandSection, Card, DataTable, Sub } from './section';

const GRADE_TONE: Record<Grade, string> = {
  AAA: 'text-success',
  AA: 'text-success',
  'Large text only': 'text-star',
  'Not for text': 'text-danger',
};

function Ladder({
  steps,
  ground,
}: {
  steps: ReadonlyArray<{ name: string; hex: string; ink: string }>;
  ground: string;
}) {
  return (
    <div
      className="grid grid-cols-3 overflow-hidden rounded-2xl ring-1 ring-inset ring-fg/15 sm:grid-cols-6"
      style={{ background: ground }}
    >
      {steps.map((step) => (
        <StepButton key={step.name} {...step} />
      ))}
    </div>
  );
}

export function ColourSection() {
  const small = formatRatio(contrastRatio(EMBER_FOR_SMALL_TEXT.fg, EMBER_FOR_SMALL_TEXT.bg));
  return (
    <BrandSection
      id="colour"
      number="03"
      title="A dark ground and one ember"
      lede="Rewatch is dark first. There is one background, two neutrals and exactly one accent. Everything else is a step of the background. Click any swatch to copy its value."
    >
      <Sub title="Dark theme" intro="The default. The page the app opens on.">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {DARK_SWATCHES.map((swatch) => (
            <Swatch key={swatch.name} {...swatch} />
          ))}
        </div>
      </Sub>

      <Sub
        title="Light theme"
        intro="Same roles, warmer paper. Ember deepens so it holds on a light ground."
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {LIGHT_SWATCHES.map((swatch) => (
            <Swatch key={swatch.name} {...swatch} />
          ))}
        </div>
      </Sub>

      <Sub
        title="How much of each"
        intro="A good screen is mostly ground. Ember appears once in a view: the primary button, the one accented word, the active state, the ring. If two things are ember, one of them is wrong."
      >
        <div
          role="img"
          aria-label={`Proportion: ${PROPORTIONS.map((part) => `${part.name} ${part.share}`).join(', ')}`}
          className="flex h-16 overflow-hidden rounded-2xl ring-1 ring-inset ring-fg/15"
        >
          {PROPORTIONS.map((part) => (
            <div
              key={part.name}
              className="flex items-end px-3.5 pb-2.5 text-[13px] font-medium"
              style={{ flex: part.share, background: part.bg, color: part.ink }}
            >
              {part.share >= 20 ? `${part.name} · ${part.share}` : null}
            </div>
          ))}
        </div>
        <p className="text-sm text-muted">
          {PROPORTIONS.map((part) => `${part.name} ${part.share}`).join(', ')}. A rough guide, not a
          rule to measure.
        </p>
      </Sub>

      <Sub
        title="Steps of the ground"
        intro="Raised surfaces, tracks and hairlines are never new colours. They are small steps away from the background, so the page stays one material."
      >
        <div className="grid gap-4">
          <Ladder steps={GROUND_STEPS.dark} ground="#0C0C0E" />
          <Ladder steps={GROUND_STEPS.light} ground="#F8F7F4" />
        </div>
      </Sub>

      <Sub
        title="Contrast, measured"
        intro={`WCAG 2 ratios for the pairs the product actually uses, worked out from the colours above. In the light theme, ember is for the full stop, the icon, large words, rings and bold button labels. Small ember text falls under AA there. Use ink for small text, or ${EMBER_FOR_SMALL_TEXT.fg} (${small}:1) when it must be ember.`}
      >
        <DataTable head={['Pair', 'Ratio', 'Use it for']}>
          {CONTRAST_PAIRS.map((pair) => {
            const { ratio, grade } = measure(pair);
            return (
              <tr key={pair.label}>
                <td>
                  <span
                    className="rounded-md px-2.5 py-0.5"
                    style={{ background: pair.bg, color: pair.fg }}
                  >
                    {pair.label}
                  </span>
                </td>
                <td className="whitespace-nowrap tabular-nums">{ratio} : 1</td>
                <td>
                  <span className={cn('mr-1.5', GRADE_TONE[grade])}>{grade}</span>
                  {pair.use}
                </td>
              </tr>
            );
          })}
        </DataTable>
      </Sub>

      <Sub
        title="Colours that live inside a component"
        intro="These never leave the thing they belong to. The star colour is only a filled star. Artwork tones are only the covers the app draws when there is no picture."
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="grid gap-2.5 p-4">
            <Stars rating={60} className="text-xl" />
            <p className="text-sm text-muted">
              <b className="font-medium text-fg">Star</b>
              <br />
              #F5B73B on dark
              <br />
              #D4900F on light
            </p>
          </Card>
          <Card className="grid gap-2.5 p-4">
            <div className="flex gap-1.5">
              <i className="size-5 rounded-full bg-success" />
              <i className="size-5 rounded-full bg-danger" />
            </div>
            <p className="text-sm text-muted">
              <b className="font-medium text-fg">Status</b>
              <br />
              #5FCA8A done
              <br />
              #FF6B6B problem
            </p>
          </Card>
          <Card className="grid gap-2.5 p-4 sm:col-span-2">
            <div className="grid h-5 grid-cols-8 gap-1">
              {ART_TONES.map((tone) => (
                <i key={tone} className="rounded" style={{ background: tone }} />
              ))}
            </div>
            <p className="text-sm text-muted">
              <b className="font-medium text-fg">Artwork tones</b>
              <br />
              Deep and muted, so they read as cover art in both themes, with #F3EFE6 lettering
            </p>
          </Card>
        </div>
      </Sub>

      <Sub
        title="Three looks for anything that gets shared"
        intro="Share cards, link previews and posters come in Night, Paper and Ember. Each has its own soft wash across the top. On Ember, the logo and the lettering turn to ink."
      >
        <div className="grid gap-3 md:grid-cols-3">
          {SHARE_LOOKS.map((look) => (
            <div
              key={look.name}
              className="relative grid aspect-[16/10] content-between overflow-hidden rounded-3xl p-5"
              style={{ background: look.bg, color: look.ink }}
            >
              <span
                aria-hidden
                className="absolute inset-0"
                style={{
                  background: `radial-gradient(circle at 50% 0%, ${look.wash}, transparent 70%)`,
                }}
              />
              <b className="relative font-display text-2xl font-normal">{look.name}</b>
              <span className="relative text-[13px] opacity-80">{look.detail}</span>
            </div>
          ))}
        </div>
      </Sub>
    </BrandSection>
  );
}

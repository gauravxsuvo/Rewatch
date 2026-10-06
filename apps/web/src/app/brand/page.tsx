import type { Metadata } from 'next';
import { BrandHero, IdeaSection } from '@/components/brand/intro';
import { ColourSection } from '@/components/brand/colour-section';
import { GraphicsSection, MotionSection } from '@/components/brand/graphics-motion-section';
import { LogoSection } from '@/components/brand/logo-section';
import { BrandSymbols } from '@/components/brand/logo';
import { TypeSection, VoiceSection } from '@/components/brand/type-voice-section';
import { KitSection, WorldSection } from '@/components/brand/world-kit-section';
import { preview } from '@/lib/og-meta';

const TITLE = 'Brand kit';
const DESCRIPTION = 'The Rewatch logo, colours, type and voice, with the files to download.';

/**
 * The brand page is unlisted: nothing links to it (not the navigation, the footer or the home
 * page) and the sitemap leaves it out. It is found by searching for it ("brand", "logo") or by
 * its address, and a search engine may index it, as it would any page it reaches. To keep it out
 * of search engines too, add `robots: { index: false }` here.
 */
export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/brand' },
  ...preview({
    title: `${TITLE} · Rewatch`,
    description: DESCRIPTION,
    path: '/brand/og.png',
    alt: 'Rewatch: this is where you keep your taste.',
    canonical: '/brand',
  }),
};

export default function BrandPage() {
  return (
    <>
      <BrandSymbols />
      <BrandHero />
      <IdeaSection />
      <LogoSection />
      <ColourSection />
      <TypeSection />
      <VoiceSection />
      <GraphicsSection />
      <MotionSection />
      <WorldSection />
      <KitSection />
    </>
  );
}

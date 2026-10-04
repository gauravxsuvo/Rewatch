import { ButtonLink } from '@/components/ui/button';

export default function NotFound() {
  return (
    <section className="mx-auto flex max-w-6xl flex-col items-start px-5 py-28 sm:px-8">
      <p className="font-display text-7xl italic text-subtle">404</p>
      <h1 className="mt-4 font-display text-4xl">This reel is missing.</h1>
      <p className="mt-3 max-w-md text-muted">
        The page you were looking for doesn&rsquo;t exist, or it isn&rsquo;t visible to you.
      </p>
      <ButtonLink href="/" variant="secondary" className="mt-8">
        Back to Rewatch
      </ButtonLink>
    </section>
  );
}

import { highlight } from '@/lib/search';

/** Text with the words the search matched in bold (plain text; React escapes it). */
export function Marked({ text, query }: { text: string; query: string }) {
  const segments = highlight(text, query);
  if (segments.length === 1 && !segments[0]!.match) return <>{text}</>;
  return (
    <>
      {segments.map((segment, index) =>
        segment.match ? (
          <mark key={index} className="bg-transparent font-semibold text-fg">
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  );
}

import Link from 'next/link';
import { profileHref } from '@/lib/media';
import { splitMentions } from '@/lib/mentions';

/**
 * Text with its `@username` mentions as links to the profile. React renders the
 * text itself (never as HTML), so nothing in it can add markup.
 */
export function MentionText({ text }: { text: string }) {
  return (
    <>
      {splitMentions(text).map((part, index) =>
        part.mention ? (
          <Link
            key={index}
            href={profileHref(part.mention)}
            className="text-accent underline-offset-2 hover:underline"
          >
            {part.text}
          </Link>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

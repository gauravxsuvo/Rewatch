import type { ModerationNotice as Notice } from '@rewatch/contracts';
import { ShieldIcon } from '@/components/ui/icons';
import { formatDate } from '@/lib/format';
import { noticeAdvice, noticeHeadline, REASON_LABEL } from '@/lib/moderation';

/**
 * What an author reads on top of their own review, comment or list when
 * moderators acted on it: what happened, why in the moderators' words, and what
 * they can still do. Nobody else is ever sent this.
 */
export function ModerationNotice({ notice, noun }: { notice: Notice; noun: string }) {
  return (
    <div
      role="status"
      className="rounded-xl bg-danger/10 p-4 text-sm ring-1 ring-inset ring-danger/30"
    >
      <p className="flex items-center gap-2 font-medium text-danger">
        <ShieldIcon className="size-4" />
        {noticeHeadline(notice, noun)}
      </p>
      {notice.category ? (
        <p className="mt-2 text-muted">
          <span className="text-subtle">Reason:</span> {REASON_LABEL[notice.category]}
        </p>
      ) : null}
      {notice.message ? (
        <blockquote className="mt-2 whitespace-pre-line border-l-2 border-danger/40 pl-3 text-fg">
          {notice.message}
        </blockquote>
      ) : null}
      <p className="mt-2 text-muted">{noticeAdvice(notice, noun)}</p>
      <p className="mt-1 text-xs text-subtle">{formatDate(notice.at)}</p>
    </div>
  );
}

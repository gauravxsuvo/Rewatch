'use client';

import type { Discussion } from '@rewatch/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { Button, buttonClasses } from '@/components/ui/button';
import { PlusIcon } from '@/components/ui/icons';
import { discussionHref } from '@/lib/discussions';
import { DiscussionEditor, type Starting } from './discussion-editor';

/** "Start a discussion": opens the editor for people who are signed in, asks the others to log in. */
export function StartDiscussion({ about, signedIn }: { about: Starting; signedIn: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  if (!signedIn) {
    return (
      <Link
        href={`/login?next=${encodeURIComponent(`${pathname}#discussions`)}`}
        className={buttonClasses({ variant: 'secondary', size: 'sm' })}
      >
        <PlusIcon className="size-4" />
        Log in to start one
      </Link>
    );
  }
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        <PlusIcon className="size-4" />
        Start a discussion
      </Button>
      <DiscussionEditor
        open={open}
        onClose={() => setOpen(false)}
        about={about}
        discussion={null}
        onSaved={(saved: Discussion) => {
          setOpen(false);
          router.push(discussionHref(saved.id));
        }}
      />
    </>
  );
}

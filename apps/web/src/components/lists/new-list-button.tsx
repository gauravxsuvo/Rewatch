'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { PlusIcon } from '@/components/ui/icons';
import { listHref } from '@/lib/lists';
import { ListEditor } from './list-editor';

/** "New list": the editor in a sheet, then on to the new (empty) list to fill it. */
export function NewListButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <PlusIcon className="size-4" />
        New list
      </Button>
      <ListEditor
        open={open}
        onClose={() => setOpen(false)}
        list={null}
        onSaved={(created) => {
          setOpen(false);
          router.push(listHref(created.owner.username, created.slug));
        }}
      />
    </>
  );
}

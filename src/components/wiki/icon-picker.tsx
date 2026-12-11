'use client';

import { EmojiPicker } from 'frimousse';
import { SmilePlus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogPopup, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

// Self-hosted emojibase data (src/app/api/emoji); the default points at a third-party CDN.
const EMOJI_DATA_URL = '/api/emoji';

export function IconPicker({ name, defaultValue }: { name: string; defaultValue: string | null }) {
  const [icon, setIcon] = useState<string | null>(defaultValue);
  const [open, setOpen] = useState(false);

  return (
    <>
      <input type="hidden" name={name} value={icon ?? ''} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger
          aria-label={icon ? 'Change icon' : 'Add icon'}
          className="flex size-9 shrink-0 items-center justify-center rounded-md border border-input bg-background text-xl hover:bg-muted"
        >
          {icon ?? <SmilePlus className="size-4 text-muted-foreground" />}
        </DialogTrigger>
        <DialogPopup>
          <DialogTitle>Page icon</DialogTitle>
          <EmojiPicker.Root
            className="flex h-80 flex-col"
            emojibaseUrl={EMOJI_DATA_URL}
            onEmojiSelect={({ emoji }) => {
              setIcon(emoji);
              setOpen(false);
            }}
          >
            <EmojiPicker.Search className="mb-2 rounded-md border border-input bg-background px-3 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            <EmojiPicker.Viewport className="relative flex-1 outline-none">
              <EmojiPicker.Loading className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">Loading…</EmojiPicker.Loading>
              <EmojiPicker.Empty className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">No emoji found.</EmojiPicker.Empty>
              <EmojiPicker.List
                components={{
                  CategoryHeader: ({ category, ...props }) => (
                    <div className="bg-popover px-1 py-1.5 text-xs font-medium text-muted-foreground" {...props}>{category.label}</div>
                  ),
                  Row: ({ children, ...props }) => <div className="scroll-my-1 px-1" {...props}>{children}</div>,
                  Emoji: ({ emoji, ...props }) => (
                    <button type="button" className="flex size-8 items-center justify-center rounded-md text-xl data-[active]:bg-muted" {...props}>{emoji.emoji}</button>
                  ),
                }}
              />
            </EmojiPicker.Viewport>
          </EmojiPicker.Root>
          {icon && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-3"
              onClick={() => {
                setIcon(null);
                setOpen(false);
              }}
            >
              Remove icon
            </Button>
          )}
        </DialogPopup>
      </Dialog>
    </>
  );
}

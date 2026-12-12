'use client';

import { usePathname } from 'next/navigation';
import { Backdrop } from '@/components/backdrop';
import { pagePhoto } from '@/components/page-photos';

/** Light pages get a paper wash so dark text reads; dark pages a night wash for light text. */
export const PAGE_WASH = {
  light: 'linear-gradient(180deg, rgb(246 244 238 / 0.42) 0%, rgb(246 244 238 / 0.68) 40%, rgb(246 244 238 / 0.8) 100%)',
  dark: 'linear-gradient(180deg, rgb(10 6 26 / 0.45) 0%, rgb(10 6 26 / 0.8) 100%)',
} as const;

/** The default backdrop for pages without their own: the section's photo, toned to the theme. */
export function PageBackdrop({ theme }: { theme: 'light' | 'dark' }) {
  return <Backdrop photo={pagePhoto(usePathname())} wash={PAGE_WASH[theme]} />;
}

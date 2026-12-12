import { cn } from 'cn';

/**
 * The frosted card page content sits on, as on the Members page, so text never sits
 * straight on the backdrop photo.
 */
export function Panel({ className, ...props }: React.ComponentProps<'div'>) {
  return <div className={cn('glass rounded-[32px] p-5 md:p-8', className)} {...props} />;
}

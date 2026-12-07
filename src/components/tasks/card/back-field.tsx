/** Tells the card actions where to return to: the board URL with this card open and the current view and filters. */
export function BackField({ href }: { href: string }) {
  return <input type="hidden" name="back" value={href} />;
}

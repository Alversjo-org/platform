/** An inline validation message shown under a form field; link it with aria-describedby={id}. */
export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return <p id={id} className="text-sm font-medium text-destructive">{message}</p>;
}

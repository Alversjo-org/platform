/** Where a card action returns to. Pure helpers, kept out of the 'use server' module. */

const MAX_BACK = 2000;
const CONTROL = /[\u0000-\u001f\u007f]/;
const TASKS_URL = /^\/tasks(\?.*)?$/;

/** Accepts only same-site task-board URLs (`/tasks` or `/tasks?...`); anything else becomes the card's own URL. */
export function safeBack(back: unknown, taskId: string): string {
  if (typeof back === 'string' && back.length <= MAX_BACK && !CONTROL.test(back) && TASKS_URL.test(back)) return back;
  return taskId ? `/tasks?card=${encodeURIComponent(taskId)}` : '/tasks';
}

/** `url` with its `error` param(s) replaced by `message`. */
export function withError(url: string, message: string): string {
  const q = url.indexOf('?');
  const path = q < 0 ? url : url.slice(0, q);
  const query = q < 0 ? '' : url.slice(q + 1);
  const kept = query.split('&').filter((p) => p !== '' && !p.startsWith('error=') && p !== 'error');
  return `${path}?${[...kept, `error=${encodeURIComponent(message)}`].join('&')}`;
}

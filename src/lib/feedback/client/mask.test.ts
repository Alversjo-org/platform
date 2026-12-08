// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { maskedElements } from './mask';

describe('maskedElements', () => {
  it('returns private areas once, loose form fields and the feedback UI', () => {
    document.body.innerHTML = `
      <main>
        <div id="private" data-feedback-private>
          <p>IBAN SE12 3456</p>
          <input id="inner-input" value="secret" />
          <span id="inner-private" data-feedback-private>nested</span>
        </div>
        <input id="loose-input" value="hello" />
        <textarea id="loose-textarea">notes</textarea>
        <select id="loose-select"><option>A</option></select>
        <p id="public">Public text</p>
        <div id="dialog" data-feedback-ui><textarea id="dialog-text"></textarea></div>
      </main>`;

    const ids = maskedElements(document).map((el) => el.id);

    expect(ids).toEqual(['private', 'loose-input', 'loose-textarea', 'loose-select', 'dialog']);
  });

  it('looks only inside the given root', () => {
    document.body.innerHTML = `<input id="outside" /><section id="root"><input id="inside" /></section>`;

    const root = document.getElementById('root')!;

    expect(maskedElements(root).map((el) => el.id)).toEqual(['inside']);
  });
});

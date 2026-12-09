// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { isMasked, maskedElements } from './mask';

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
        <div id="editor" contenteditable="true"><p id="editor-text">Draft</p></div>
        <div id="bare-editor" contenteditable></div>
        <p id="public">Public text</p>
        <div id="readonly-editor" contenteditable="false">Read only</div>
        <div id="dialog" data-feedback-ui><textarea id="dialog-text"></textarea></div>
      </main>`;

    const ids = maskedElements(document).map((el) => el.id);

    expect(ids).toEqual(['private', 'loose-input', 'loose-textarea', 'loose-select', 'editor', 'bare-editor', 'dialog']);
  });

  it('looks only inside the given root', () => {
    document.body.innerHTML = `<input id="outside" /><section id="root"><input id="inside" /></section>`;

    const root = document.getElementById('root')!;

    expect(maskedElements(root).map((el) => el.id)).toEqual(['inside']);
  });
});

describe('isMasked', () => {
  it('is true for private areas, their descendants, form fields and the feedback UI, false otherwise', () => {
    document.body.innerHTML = `
      <div id="private" data-feedback-private><p id="inside-private">IBAN</p></div>
      <input id="input" /><textarea id="textarea"></textarea><select id="select"></select>
      <div id="ui" data-feedback-ui><button id="ui-button">Send</button></div>
      <div id="editor" contenteditable="true"><p id="editor-text">Draft</p></div>
      <div id="readonly-editor" contenteditable="false">Read only</div>
      <div id="plain"><p id="plain-text">Public</p></div>`;

    const masked = (id: string) => isMasked(document.getElementById(id)!);

    for (const id of ['private', 'inside-private', 'input', 'textarea', 'select', 'ui', 'ui-button', 'editor', 'editor-text']) {
      expect(masked(id), id).toBe(true);
    }
    expect(masked('plain')).toBe(false);
    expect(masked('plain-text')).toBe(false);
    expect(masked('readonly-editor')).toBe(false);
  });
});

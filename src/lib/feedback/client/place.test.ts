// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { buildAnchor } from './anchor';
import { placePins } from './place';

const click = { clientX: 0, clientY: 0 };

function setupPage() {
  document.body.innerHTML = `
    <main data-feedback-anchor="main">
      <article data-feedback-anchor="event-sauna"><h2>Sauna</h2><button id="signup">Sign up</button></article>
      <div id="map" data-feedback-anchor="map"></div>
    </main>`;
  const signup = buildAnchor(document.getElementById('signup')!, click);
  const map = buildAnchor(document.getElementById('map')!, click);
  return { signup, map };
}

describe('placePins', () => {
  it('numbers pins in order, puts a dot on resolved elements and map pins on the map', () => {
    const { signup, map } = setupPage();
    const pins = [
      { id: 'a', anchor: signup, map: null },
      { id: 'b', anchor: map, map: { lon: 14, lat: 59, featureId: null } },
    ];
    const { placed, unplaced } = placePins(document, pins, { mapsAvailable: true });
    expect(unplaced).toEqual([]);
    expect(placed.map((p) => [p.pin.id, p.number, p.dot?.el.id ?? null, p.onMap])).toEqual([
      ['a', 1, 'signup', false],
      ['b', 2, null, true],
    ]);
    expect(placed[0].dot?.approximate).toBe(false);
  });

  it('reports pins whose element is gone, and map pins while no map is there', () => {
    const { signup, map } = setupPage();
    document.querySelector('article')!.remove();
    const pins = [
      { id: 'a', anchor: signup, map: null },
      { id: 'b', anchor: map, map: { lon: 14, lat: 59, featureId: null } },
      { id: 'c', anchor: null, map: null },
    ];
    const { placed, unplaced } = placePins(document, pins, { mapsAvailable: false });
    expect(placed).toEqual([]);
    expect(unplaced).toEqual(['a', 'b', 'c']);
  });

  it('still finds a pin after the element\'s classes change', () => {
    const { signup } = setupPage();
    document.getElementById('signup')!.className = 'totally-new';
    document.getElementById('signup')!.removeAttribute('id');
    const { placed } = placePins(document, [{ id: 'a', anchor: signup, map: null }], { mapsAvailable: false });
    expect(placed[0].dot?.el.textContent).toBe('Sign up');
  });
});

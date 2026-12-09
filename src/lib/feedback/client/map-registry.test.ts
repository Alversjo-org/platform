// @vitest-environment happy-dom
import type { Map as LeafletMap } from 'leaflet';
import { afterEach, describe, expect, it } from 'vitest';
import { mapPinAt, mapPointAt, registerFeedbackMap, watchFeedbackMaps } from './map-registry';

type StubLayer = { feature?: { id?: string | number; properties?: { name?: string } }; getElement?: () => Element | undefined };

/** A map whose container covers (100,50)–(500,350) on screen; 1 container pixel = 0.001°. */
function stubMap(layers: StubLayer[] = []) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  container.getBoundingClientRect = () => ({ left: 100, top: 50, right: 500, bottom: 350, width: 400, height: 300, x: 100, y: 50, toJSON: () => ({}) });
  const map = {
    getContainer: () => container,
    containerPointToLatLng: ([x, y]: [number, number]) => ({ lat: 60 - y * 0.001, lng: 15 + x * 0.001 }),
    eachLayer: (fn: (l: StubLayer) => void) => layers.forEach(fn),
  };
  return { map: map as unknown as LeafletMap, container };
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach((c) => c());
  document.body.innerHTML = '';
});

describe('mapPointAt', () => {
  it('is null when no map is registered', () => {
    expect(mapPointAt(200, 100)).toBeNull();
  });

  it('gives the coordinate under a point inside a registered map', () => {
    cleanups.push(registerFeedbackMap(stubMap().map));
    const p = mapPointAt(200, 100);
    expect(p?.lon).toBeCloseTo(15.1);
    expect(p?.lat).toBeCloseTo(59.95);
  });

  it('is null for a point outside every registered map', () => {
    cleanups.push(registerFeedbackMap(stubMap().map));
    expect(mapPointAt(50, 100)).toBeNull();
    expect(mapPointAt(200, 400)).toBeNull();
  });

  it('is null again after the map unregisters', () => {
    const unregister = registerFeedbackMap(stubMap().map);
    unregister();
    expect(mapPointAt(200, 100)).toBeNull();
  });
});

describe('mapPinAt', () => {
  it('is null for a point outside the map, even for an element inside it (a keyboard pick of a control off the map area)', () => {
    const control = document.createElement('a');
    const { map, container } = stubMap();
    container.appendChild(control);
    cleanups.push(registerFeedbackMap(map));
    expect(mapPinAt(control, 0, 0)).toBeNull();
    expect(mapPinAt(control, 200, 100)).not.toBeNull();
  });

  it('gives the container, the coordinate and the clicked feature', () => {
    const icon = document.createElement('div');
    const { map, container } = stubMap([
      { getElement: () => undefined },
      { feature: { id: 'feat-well', properties: { name: 'The Well' } }, getElement: () => icon },
    ]);
    container.appendChild(icon);
    cleanups.push(registerFeedbackMap(map));

    const pin = mapPinAt(icon, 200, 100);

    expect(pin?.container).toBe(container);
    expect(pin?.map).toEqual({ lon: expect.closeTo(15.1), lat: expect.closeTo(59.95), featureId: 'feat-well' });
    expect(pin?.featureName).toBe('The Well');
  });

  it('has no feature id for a click on the background or on a layer without an id', () => {
    const tile = document.createElement('img');
    const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const { map, container } = stubMap([{ feature: {}, getElement: () => shape }]);
    container.append(tile, shape);
    cleanups.push(registerFeedbackMap(map));

    expect(mapPinAt(tile, 200, 100)?.map.featureId).toBeNull();
    expect(mapPinAt(shape, 200, 100)?.map.featureId).toBeNull();
  });

  it('is null for an element outside every registered map', () => {
    const { map } = stubMap();
    cleanups.push(registerFeedbackMap(map));
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    expect(mapPinAt(outside, 200, 100)).toBeNull();
  });
});

describe('watchFeedbackMaps', () => {
  it('reports the registered maps now and whenever one comes or goes, until stopped', () => {
    const first = stubMap().map;
    cleanups.push(registerFeedbackMap(first));
    const seen: number[] = [];
    const stop = watchFeedbackMaps((maps) => seen.push(maps.length));
    const second = stubMap().map;
    const unregister = registerFeedbackMap(second);
    unregister();
    stop();
    cleanups.push(registerFeedbackMap(stubMap().map));
    expect(seen).toEqual([1, 2, 1]);
  });
});

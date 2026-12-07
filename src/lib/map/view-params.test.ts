import { describe, expect, it } from 'vitest';
import { parseMapLayers, parseMapView } from './view-params';

describe('parseMapView', () => {
  it('accepts a point on the site', () => {
    expect(parseMapView({ lat: '57.6226', lon: '14.9276' })).toEqual({ lat: 57.6226, lon: 14.9276, zoom: 19 });
  });
  it('clamps zoom', () => {
    expect(parseMapView({ lat: '57.62', lon: '14.93', zoom: '99' })?.zoom).toBe(22);
    expect(parseMapView({ lat: '57.62', lon: '14.93', zoom: '-3' })?.zoom).toBe(1);
    expect(parseMapView({ lat: '57.62', lon: '14.93', zoom: 'x' })?.zoom).toBe(19);
  });
  it('ignores missing, non-numeric, and out-of-site values', () => {
    expect(parseMapView({})).toBeNull();
    expect(parseMapView({ lat: '57.62' })).toBeNull();
    expect(parseMapView({ lat: 'abc', lon: '14.9' })).toBeNull();
    expect(parseMapView({ lat: 'Infinity', lon: '14.9' })).toBeNull();
    expect(parseMapView({ lat: '', lon: '' })).toBeNull();
    expect(parseMapView({ lat: '0', lon: '0' })).toBeNull();
    expect(parseMapView({ lat: '14.93', lon: '57.62' })).toBeNull(); // swapped
  });
});

describe('parseMapLayers', () => {
  it('keeps known layer ids, in order, without duplicates', () => {
    expect(parseMapLayers('tasks')).toEqual(['tasks']);
    expect(parseMapLayers('tasks,paths,tasks')).toEqual(['tasks', 'paths']);
    expect(parseMapLayers(' tasks , water ')).toEqual(['tasks', 'water']);
  });
  it('ignores unknown ids', () => {
    expect(parseMapLayers('tasks,nope,__proto__')).toEqual(['tasks']);
    expect(parseMapLayers('nope')).toEqual([]);
  });
  it('treats missing or empty as none', () => {
    expect(parseMapLayers(undefined)).toEqual([]);
    expect(parseMapLayers('')).toEqual([]);
    expect(parseMapLayers(',,')).toEqual([]);
  });
  it('uses the first value of an array', () => {
    expect(parseMapLayers(['tasks', 'paths'])).toEqual(['tasks']);
    expect(parseMapLayers([])).toEqual([]);
  });
});

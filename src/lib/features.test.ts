import { afterEach, describe, expect, it, vi } from 'vitest';
import { outlaysOpenToAll } from './features';

afterEach(() => vi.unstubAllEnvs());

describe('outlaysOpenToAll', () => {
  it('is off unless OUTLAYS_OPEN is exactly "true"', () => {
    vi.stubEnv('OUTLAYS_OPEN', '');
    expect(outlaysOpenToAll()).toBe(false);
    vi.stubEnv('OUTLAYS_OPEN', '1');
    expect(outlaysOpenToAll()).toBe(false);
    vi.stubEnv('OUTLAYS_OPEN', 'true');
    expect(outlaysOpenToAll()).toBe(true);
  });
});

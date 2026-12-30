import { expect, it } from 'vitest';
import { autoplay } from './autoplay';
import { Colony } from './sim';

// full games from landing to the Skygate, through the commands a player has
it.each([3, 42])('seed %i can be won', (seed) => {
  const c = new Colony(seed);
  autoplay(c, 3000);
  expect(c.s.won).toBe(true);
  expect(c.s.milestone).toBe(10);
}, 60_000);

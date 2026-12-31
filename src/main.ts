import { h, render } from 'preact';
import { bindInput } from './controls';
import { Game, restore } from './game';
import { App, NoView } from './ui';
import { View } from './view';

const store = (() => { try { return localStorage; } catch { return null; } })();
const param = Number(new URLSearchParams(location.search).get('seed'));
const colony = restore(store, param > 0 ? Math.floor(param) : null);
const host = document.getElementById('scene')!;
const ui = document.getElementById('ui')!;

const game = new Game(colony, store);
try {
  game.view = new View(colony, host);
} catch (e) {
  // most often no WebGL; stopping here also leaves the saved colony alone
  render(h(NoView, null), ui);
  throw e;
}
const draw = () => render(h(App, { game }), ui);
let stale = true;
game.changed = () => { stale = true; };
const input = bindInput(game, game.view);

addEventListener('pagehide', () => game.save());
document.addEventListener('visibilitychange', () => { if (document.hidden) game.save(); });

let last = performance.now();
let drawn = 0;
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  input.update(dt);
  game.update(dt);
  game.view!.frame(dt, now / 1000, game.speed > 0);
  if (stale || now - drawn > 250) { stale = false; drawn = now; draw(); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// for the browser tests and the console
declare global { interface Window { apoikia: Game } }
window.apoikia = game;

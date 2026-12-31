import { useState } from 'preact/hooks';
import { BIOMES } from './biomes';
import { BTYPES, GOODS, GOOD_INFO, bdef, consumersOf, inputsOf, outputOf, type BType, type Consumer, type Good, type Group, type Stock } from './defs';
import { SPEEDS, type Game } from './game';
import { MILESTONES } from './goals';
import { shareKey, type Building, type Brush } from './sim';
import './ui.css';

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
const Chip = ({ g }: { g: Good }) => <i class={`chip chip-${g}`} style={{ background: hex(GOOD_INFO[g].color) }} />;
const Cost = ({ stock }: { stock: Stock }) => (
  <span class="cost">
    {Object.entries(stock).map(([g, n]) => <span key={g} title={GOOD_INFO[g as Good].name}><Chip g={g as Good} />{n}</span>)}
  </span>
);
const GROUPS: Group[] = ['Materials', 'Water & food', 'Mining', 'Colony', 'Terraforming'];
/** shorter names for the tabs on a phone */
const SHORT: Partial<Record<Group, string>> = { 'Water & food': 'Food', Terraforming: 'Life' };
/** phones, upright or sideways; the same query is in ui.css */
const phone = () => matchMedia('(max-width: 640px), (max-height: 520px)').matches;
/** line icons for the dock on a phone, on a 24-unit grid */
const ICONS = {
  Build: 'M4 20V10l8-6 8 6v10zM10 20v-6h4v6',
  Road: 'M8 20 10 4M16 20 14 4M12 5v3M12 11v3M12 17v3',
  Post: 'M12 21V9M8 21h8M8 3h8v6H8z',
  Terraform: 'M3 20h18M5 20v-5h5v-5h5v10M19 4v7M16 7l3-3 3 3',
  Demolish: 'M5 5l14 14M19 5 5 19',
  Traffic: 'M5 20v-6M12 20V9M19 20V4',
};
const Icon = ({ name }: { name: keyof typeof ICONS }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg>;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function App({ game }: { game: Game }) {
  return (
    <>
      <TopBar game={game} />
      {(game.guided || (game.guide && game.colony.s.won)) && <Milestone game={game} />}
      <Toasts game={game} />
      {game.selected && <Inspector game={game} b={game.selected} />}
      {game.panel === 'goods' && <GoodsPanel game={game} />}
      {game.panel === 'crew' && <CrewPanel game={game} />}
      {game.panel === 'menu' && <MenuPanel game={game} />}
      {game.panel === 'help' && <HelpPanel game={game} />}
      <Dock game={game} />
    </>
  );
}

function TopBar({ game }: { game: Game }) {
  const c = game.colony;
  return (
    <header class="top">
      <button class="goods" onClick={() => game.open('goods')} title="Goods: haul order, sharing and targets (G)" aria-label="Goods and priorities">
        {GOODS.map((g) => <span key={g} class={c.stored(g) ? '' : 'none'} title={GOOD_INFO[g].name}><Chip g={g} /><b>{c.stored(g)}</b><small>{GOOD_INFO[g].name}</small></span>)}
      </button>
      <button class="stats" onClick={() => game.open('crew')} title="Crew (C)">
        {c.s.sandbox
          ? <span><b>Sandbox</b><small>all free</small></span>
          : <><span><b>{c.s.idle}</b><small>free of {c.population}</small></span><span><b>{c.s.soil}</b><small>soil</small></span></>}
        <span><b>{c.living}</b><small>living</small></span>
      </button>
      <div class="speed" role="group" aria-label="Speed">
        {SPEEDS.map((n) => (
          <button key={n} class={game.speed === n ? 'on' : ''} onClick={() => game.setSpeed(n)} aria-label={n ? `Speed ${n}` : 'Pause'} title={n ? `Speed ${n}×` : 'Pause (Space)'}>{n ? `${n}×` : 'II'}</button>
        ))}
        <button class="cycle" onClick={() => game.setSpeed(SPEEDS[(SPEEDS.indexOf(game.speed) + 1) % SPEEDS.length])} aria-label="Change speed">{game.speed ? `${game.speed}×` : 'II'}</button>
        <button class="menu" onClick={() => game.open('menu')} aria-label="Menu" title="Menu">≡</button>
      </div>
    </header>
  );
}

function Milestone({ game }: { game: Game }) {
  const m = game.milestone;
  const [small, setSmall] = useState(phone);
  if (!m) return <section class="goal won"><h2>The Skygate is open</h2><p>Apoikia is linked to other worlds after {clock(game.colony.s.time)}. Keep building, or land on a new shard from the menu.</p></section>;
  return (
    <section class={`goal${small ? ' small' : ''}`}>
      <button class="fold" onClick={() => setSmall(!small)} aria-label={small ? 'Show goal' : 'Hide goal'}>{small ? '+' : '–'}</button>
      <h2>{m.title}</h2>
      {!small && <p>{m.how}</p>}
      <div class="bar"><i style={{ width: `${Math.min(1, m.progress(game.colony)) * 100}%` }} /></div>
      {!small && <small>Step {game.colony.s.milestone + 1} of {MILESTONES.length} <button class="link" onClick={() => { game.setGuide(false); game.toast('Guide off. Turn it back on in the menu'); }}>Turn guide off</button></small>}
    </section>
  );
}

function Toasts({ game }: { game: Game }) {
  return (
    <div class="toasts" role="status">
      {game.toasts.map((t) => (
        <button key={t.id} class={t.kind} onClick={() => t.t >= 0 && game.view && Object.assign(game.view.look, { x: game.view.x(t.t), z: game.view.z(t.t) })}>{t.text}</button>
      ))}
    </div>
  );
}

const Close = ({ game }: { game: Game }) => <button class="close" onClick={() => { game.picked = 0; game.panel = 'none'; game.changed(); }} aria-label="Close">×</button>;

function Inspector({ game, b }: { game: Game; b: Building }) {
  const c = game.colony;
  const d = bdef(b.type);
  const st = c.status(b);
  const act = (f: () => void) => () => { f(); game.changed(); };
  const site = b.phase !== 'active';
  const want = site ? d.cost : inputsOf(b.type);
  const out = outputOf(b.type);
  const store = d.work.kind === 'store' && !site;
  return (
    <aside class="panel">
      <Close game={game} />
      <h2>{d.name}</h2>
      <p class={`status ${st.ok ? 'ok' : 'bad'}`}>{st.text}</p>
      {!store && <div class="bar"><i style={{ width: `${b.progress * 100}%` }} /></div>}
      {game.guide && <p class="about">{d.hint}</p>}
      {Object.keys(want).length > 0 && (
        <ul class="needs">
          {Object.entries(want).map(([g, n]) => <li key={g}><Chip g={g as Good} />{GOOD_INFO[g as Good].name}<b>{b.stock[g as Good] ?? 0}{site ? ` / ${n}` : ''}</b></li>)}
        </ul>
      )}
      {store && <ul class="needs">{GOODS.filter((g) => b.stock[g]).map((g) => <li key={g}><Chip g={g} />{GOOD_INFO[g].name}<b>{b.stock[g]}</b></li>)}</ul>}
      {out && !site && <p class="makes">Makes <Chip g={out} /> {GOOD_INFO[out].name}</p>}
      {b.type !== 'lander' && (
        <>
          <div class="seg" role="group" aria-label="Priority">
            {(['Low', 'Normal', 'High'] as const).map((n, i) => (
              <button key={n} class={b.prio === i ? 'on' : ''} onClick={act(() => (b.prio = i as 0 | 1 | 2))}>{n}</button>
            ))}
          </div>
          <div class="row">
            {!c.connected(b) && <button class="main" onClick={act(() => { if (!c.autoConnect(b)) game.toast('No way through: level the ground or lead a road yourself', 'warn'); })}>Connect by road</button>}
            <button onClick={() => game.rotate()} title="Turn it a quarter; its road follows">Rotate</button>
            <button onClick={act(() => (b.paused = !b.paused))}>{b.paused ? 'Resume' : 'Pause'}</button>
            <button class="danger" onClick={act(() => { c.demolish(b.t); game.picked = 0; })} title="Everything in it goes back to the lander">Recycle</button>
          </div>
        </>
      )}
    </aside>
  );
}

const consumerName = (c: Consumer) => (c === 'site' ? 'Building sites' : bdef(c).name);

function GoodsPanel({ game }: { game: Game }) {
  const s = game.colony.s;
  const [open, setOpen] = useState<Good | null>(null);
  const swap = (i: number, j: number) => {
    if (j < 0 || j >= s.order.length) return;
    [s.order[i], s.order[j]] = [s.order[j], s.order[i]];
    game.changed();
  };
  const maker = (g: Good) => BTYPES.some((t) => outputOf(t) === g);
  return (
    <aside class="panel wide">
      <Close game={game} />
      <h2>Goods</h2>
      {game.colony.s.sandbox && <button class="main" onClick={() => { game.colony.supply(50); game.changed(); }}>Add 50 of everything</button>}
      {game.guide && <p class="about">Porters pick up from the top of this list first. Makers rest once stores hold the target. Open a good to choose who gets it.</p>}
      <ol class="order">
        {s.order.map((g, i) => (
          <li key={g} class={open === g ? 'open' : ''}>
            <div class="line">
              <button onClick={() => swap(i, i - 1)} disabled={i === 0} aria-label={`Haul ${GOOD_INFO[g].name} earlier`}>▲</button>
              <button onClick={() => swap(i, i + 1)} disabled={i === s.order.length - 1} aria-label={`Haul ${GOOD_INFO[g].name} later`}>▼</button>
              <button class="name" onClick={() => setOpen(open === g ? null : g)} aria-expanded={open === g}><Chip g={g} />{GOOD_INFO[g].name}<b>{game.colony.stored(g)}</b></button>
              {maker(g) && (
                <span class="target">
                  <button onClick={() => { s.target[g] = Math.max(0, s.target[g] - 10); game.changed(); }} aria-label={`Lower ${g} target`}>−</button>
                  <span title="Target in store">{s.target[g]}</span>
                  <button onClick={() => { s.target[g] += 10; game.changed(); }} aria-label={`Raise ${g} target`}>+</button>
                </span>
              )}
            </div>
            {open === g && (
              <div class="shares">
                {consumersOf(g).map((c) => {
                  const k = shareKey(g, c);
                  return (
                    <label key={k}>{consumerName(c)}
                      <input type="range" min="0" max="10" value={s.share[k]} onInput={(e) => { s.share[k] = Number(e.currentTarget.value); game.changed(); }} />
                      <b>{s.share[k] || 'never'}</b>
                    </label>
                  );
                })}
                <small>Made {s.made[g]}, used {s.used[g]} so far</small>
              </div>
            )}
          </li>
        ))}
      </ol>
    </aside>
  );
}

function CrewPanel({ game }: { game: Game }) {
  const c = game.colony, s = c.s;
  const count = (r: string) => c.people.filter((p) => p.role === r).length;
  const slider = (key: 'builders' | 'diggers', max: number, label: string) => (
    <label key={key}>{label}
      <input type="range" min="0" max={max} value={s[key]} onInput={(e) => { s[key] = Number(e.currentTarget.value); game.changed(); }} />
      <b>{s[key]}</b>
    </label>
  );
  const stuck = c.buildings.filter((b) => !b.paused && !c.status(b).ok);
  return (
    <aside class="panel">
      <Close game={game} />
      <h2>Crew</h2>
      <p>{c.population} colonists, {c.beds} beds. {count('worker')} at workplaces, {count('builder')} building, {count('digger')} digging. {count('hauler')} porter machines run the roads.</p>
      <div class="shares">{slider('builders', 8, 'Most builders')}{slider('diggers', 10, 'Most diggers')}</div>
      {!s.sandbox && <p><b>{s.soil}</b> soil in store.{game.guide && ' Lowering ground gives soil; raising it uses soil, and new land over the edge takes 3.'}</p>}
      <h3>{stuck.length ? 'Held up' : 'Nothing is held up'}</h3>
      <ul class="stuck">
        {stuck.map((b) => (
          <li key={b.id}><button onClick={() => { game.panel = 'none'; game.picked = b.id; if (game.view) Object.assign(game.view.look, { x: game.view.x(b.t), z: game.view.z(b.t) }); game.changed(); }}><b>{bdef(b.type).name}</b>{c.status(b).text}</button></li>
        ))}
      </ul>
    </aside>
  );
}

function MenuPanel({ game }: { game: Game }) {
  const [seed, setSeed] = useState('');
  const [sure, setSure] = useState(false);
  const [sandbox, setSandbox] = useState(game.colony.s.sandbox);
  const s = game.colony.s;
  const lands = [...new Set(s.biome.filter((_, t) => s.h[t] > 0))];
  return (
    <aside class="panel">
      <Close game={game} />
      <h2>Apoikia</h2>
      <p>Shard {game.colony.s.seed}, settled for {clock(game.colony.s.time)}. The colony is saved in this browser every 20 seconds.</p>
      <div class="row"><button onClick={() => { game.save(); game.toast('Saved', 'good'); }}>Save now</button><button onClick={() => game.open('help')}>How to play</button></div>
      <label class="check"><input type="checkbox" checked={game.guide} onChange={(e) => game.setGuide(e.currentTarget.checked)} />Guide: goals, tips and explanations</label>
      <h3>Biomes on this shard</h3>
      <ul class="biomes">{lands.map((i) => <li key={i}><i style={{ background: hex(BIOMES[i].ground[0]) }} /><span><b>{BIOMES[i].name}</b><br />{BIOMES[i].trait}</span></li>)}</ul>
      <h3>New shard</h3>
      <label class="field">Number, or leave empty for a random one
        <input id="seed" inputMode="numeric" value={seed} onInput={(e) => setSeed(e.currentTarget.value.replace(/\D/g, '').slice(0, 9))} />
      </label>
      <label class="check"><input type="checkbox" checked={sandbox} onChange={(e) => setSandbox(e.currentTarget.checked)} /><span>Sandbox<br /><small>Everything is free and instant, all land is yours, no meteors</small></span></label>
      {sure
        ? <div class="row"><button class="danger" onClick={() => game.restart(seed ? Number(seed) : 1 + Math.floor(Math.random() * 99999), sandbox)}>Leave this colony</button><button onClick={() => setSure(false)}>Stay</button></div>
        : <button class="main" onClick={() => setSure(true)}>Land on a new shard</button>}
    </aside>
  );
}

function HelpPanel({ game }: { game: Game }) {
  return (
    <aside class="panel wide">
      <Close game={game} />
      <h2>How to play</h2>
      <p>You never steer anyone. You decide what gets built, how the roads run, what matters most and how the ground lies. The colonists do the rest.</p>
      <h3>Roads are everything</h3>
      <p>Each stretch between two posts has one porter carrying one good at a time. Short stretches with many posts move more, and a second route takes load off the first. Busy stretches widen and get a second porter. The Traffic button shows where it jams.</p>
      <h3>When something stalls</h3>
      <p>Click a building to see what it waits for, or open Crew for the full list. Then raise its priority, change who gets a good, or move that good up the haul order.</p>
      <h3>Shaping the ground</h3>
      <p>Paint with raise, lower or level and diggers follow. Painting past the cliff edge makes new land. Building sites level themselves.</p>
      <h3>Sandbox</h3>
      <p>To build without limits, open the menu, tick Sandbox and land on a new shard. Goods still travel by road, and the Goods panel can add more.</p>
      <h3>Biomes</h3>
      <p>Each shard mixes several kinds of country. Point at the ground to see what it is good for: a smelter in an Ember Scar outworks one on the dunes.</p>
      <h3>Controls</h3>
      <dl>
        <dt>Drag</dt><dd>move the view (one finger on touch)</dd>
        <dt>Drag a card</dt><dd>place that building where you let go</dd>
        <dt>Drag with Road</dt><dd>lay a road from start to end</dd>
        <dt>Right-drag, Q E</dt><dd>turn and tilt (two fingers on touch)</dd>
        <dt>Wheel, pinch</dt><dd>zoom</dd>
        <dt>W A S D, arrows</dt><dd>move the view</dd>
        <dt>Space, 1 2 3</dt><dd>pause, speed</dd>
        <dt>B R P X</dt><dd>build, road, post, demolish</dd>
        <dt>R while placing</dt><dd>turn the building</dd>
        <dt>F G C T</dt><dd>terraform, goods, crew, traffic</dd>
        <dt>Shift-click</dt><dd>keep placing the same building</dd>
        <dt>Esc</dt><dd>back</dd>
      </dl>
    </aside>
  );
}

const BRUSHES: [Brush, string, string][] = [
  ['raise', 'Raise', 'One level up per stroke. Uses soil'], ['lower', 'Lower', 'One level down per stroke. Gives soil'],
  ['level', 'Level', 'Bring everything to the height where you start'], ['clear', 'Cancel', 'Take back orders'],
];

function Dock({ game }: { game: Game }) {
  const t = game.tool;
  const [menu, setMenu] = useState(false);
  const [group, setGroup] = useState<Group>('Materials');
  const next = game.guided ? game.milestone?.build : undefined;
  game.toggleBuild = () => { if (!menu && next) setGroup(bdef(next).group); setMenu(!menu); game.setTool({ kind: 'look' }); };
  game.closeBuild = () => setMenu(false);
  const pick = (type: BType) => { if (game.dropped) return; game.setTool({ kind: 'build', type }); setMenu(false); };
  const tool = (label: keyof typeof ICONS, key: string, on: boolean, f: () => void) => <button class={on ? 'on' : ''} title={`${label} (${key})`} onClick={() => { setMenu(false); f(); }}><Icon name={label} />{label}</button>;
  const hint = game.hint();
  return (
    <footer class="dock">
      {hint && <p class={`hint ${hint.quiet ? 'quiet' : hint.ok ? '' : 'bad'}`}>{hint.text}</p>}
      {menu && (
        <div class={`sheet${game.carry?.live ? ' away' : ''}`}>
          {game.guide && <p>Drag a building onto the ground, or click it and then the spot.</p>}
          <nav>{GROUPS.map((g) => <button key={g} class={g === group ? 'on' : ''} onClick={() => setGroup(g)}><span class="long">{g}</span><span class="short">{SHORT[g] ?? g}</span>{next && bdef(next).group === g ? <i class="dot" /> : null}</button>)}</nav>
          <div class="cards">
            {BTYPES.filter((b) => b !== 'lander' && bdef(b).group === group).map((b) => (
              <button key={b} class={b === next ? 'next' : ''} onPointerDown={(e) => { if (e.button === 0) game.grab(b, e.pointerId, e.clientX, e.clientY); }} onClick={() => pick(b)}><b>{bdef(b).name}</b>{game.guide && <span>{bdef(b).hint}</span>}{!game.colony.s.sandbox && <Cost stock={bdef(b).cost} />}</button>
            ))}
          </div>
        </div>
      )}
      {t.kind === 'build' && (
        <div class="options"><b>{bdef(t.type).name}</b>
          <label class="check"><input type="checkbox" checked={game.autoRoad} onChange={(e) => { game.autoRoad = e.currentTarget.checked; game.changed(); }} />Connect by road</label>
          <button onClick={() => game.rotate()} title="Turn it a quarter (R)">Rotate</button>
        </div>
      )}
      {t.kind === 'shape' && (
        <div class="options">
          {BRUSHES.map(([b, label, tip]) => <button key={b} title={tip} class={t.brush === b ? 'on' : ''} onClick={() => game.setTool({ ...t, brush: b })}>{label}</button>)}
          <span class="gap" />
          {[1, 2, 3, 5].map((n) => <button key={n} class={t.size === n ? 'on' : ''} aria-label={`Brush size ${n}`} onClick={() => game.setTool({ ...t, size: n })}>{n}</button>)}
        </div>
      )}
      <div class="tools">
        <button class={`main${menu || t.kind === 'build' ? ' on' : ''}`} title="Build (B)" onClick={() => game.toggleBuild()}><Icon name="Build" />Build</button>
        {tool('Road', 'R', t.kind === 'road', () => game.pickTool('road'))}
        {tool('Post', 'P', t.kind === 'post', () => game.pickTool('post'))}
        {tool('Terraform', 'F', t.kind === 'shape', () => game.pickTool('shape'))}
        {tool('Demolish', 'X', t.kind === 'demolish', () => game.pickTool('demolish'))}
        {tool('Traffic', 'T', !!game.view?.traffic, () => game.toggleTraffic())}
      </div>
    </footer>
  );
}

/** shown instead of the game when the browser can't draw the shard */
export function NoView() {
  return (
    <div class="noview" role="alert">
      <h2>Apoikia can't draw its 3D view</h2>
      <p>It needs WebGL, which is off or not supported in this browser. Turn on hardware acceleration in the browser's settings, update the browser, or try another one.</p>
      <p>Any colony saved here is safe.</p>
      <button class="main" onClick={() => location.reload()}>Try again</button>
    </div>
  );
}

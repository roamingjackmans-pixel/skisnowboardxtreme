// Ski Snowboard Xtreme: screens, the World Circuit, Quick Race, Online, the Locker and the Trick Book, and the loop.
import * as THREE from 'three';
import { audioInit, playMusic, quietRide, rideSound, say, setVolumes, settings, sfx, toggleMute } from './audio';
import { COURSES, courseById, type EventKind } from './data/courses';
import { gearById, gearFor, GEAR, STAT_CAP } from './data/gear';
import { RIDERS, riderById, shopUber, STAT_KEYS, STAT_NAMES, UBER_BUTTONS, UBER_TIERS, withUberOrder, type Stats } from './data/riders';
import { bookFor } from './data/tricks';
import { CAT_NAMES, coinsFor, COSMETICS, cosmeticById, isSlotted, SLOT_NAMES, UBER_KIND_NAMES, type CosCat, type Looks, type PowerSlot } from './data/cosmetics';
import { avalancheLook, beastLook, cometLook, mineLook, paradeLook, snowballLook } from './render/cosmetics';
import { botInput, botLevel } from './game/bot';
import { carnageTime, ITEM_INFO, noInput, Sim, type Entrant, type Input, type SimEvent } from './game/sim';
import { endFrame, onDevice, PAD, padPressed, pollPad, readInput, rumble, touch, usingPad, wasPressed } from './input';
import { padNav } from './ui/padnav';
import { account, forgot, Friends, onAccount, resetPassword, restore, signIn, signOut, type Friend, type FriendsView } from './net/api';
import { Online, type Result, type StartMsg } from './net/online';
import { raceEntrants } from './net/entrants';
import { runStatsHtml } from './ui/runStats';
import { Tutorial } from './ui/tutorial';
import { playCarnage, type CarnageRow } from './ui/carnage';
import { smoothProxies } from './net/sync';
import { View } from './render/view';
import { applyQuality, autoQuality, saveQuality, savedQuality, startQuality, visuals, type Quality } from './config/visuals';
import { bookPct, courseUnlocked, renameRider, riderName, gearUnlocked, loadout, MAX_PER_STAT, outfitUnlocked, POINT_VALUE, profile, riderGolds, riderUnlocked, save, totalGolds, upgradePoints, upgrades, upgradeStats, looksFor, uberOrderFor, setUberButton, uberChoices, takeOffUber } from './save';
import { fmtTime, Hud } from './ui/hud';

const canvas = document.getElementById('gl') as HTMLCanvasElement;
const ui = document.getElementById('ui') as HTMLDivElement;
// the graphics preset for this device (or the player's own pick) before the renderer starts
applyQuality(startQuality());
const view = new View(canvas);
// dev builds: the look-tuning panel (press `)
if (import.meta.env.DEV) void import('./render/devpanel').then(({ devPanel }) => devPanel((q) => view.setQuality(q), () => view.refreshLights()));
const hud = new Hud(ui);
hud.show(false);
const online = new Online();
const isTouch = 'ontouchstart' in window && navigator.maxTouchPoints > 0;
const params = new URLSearchParams(location.search);
/** dev and card clips: a bot rides for you */
const autopilot = params.has('autopilot');

settings.music = profile.settings.music;
settings.sfx = profile.settings.sfx;
settings.voice = profile.settings.voice;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
const medalName = ['', 'Bronze', 'Silver', 'Gold'];

// ------------------------------------------------------------------ screens

let screenEl: HTMLDivElement | null = null;
const topRight = document.createElement('div');
topRight.className = 'topright';
ui.appendChild(topRight);
const ver = document.createElement('div');
ver.className = 'ver';
ver.textContent = `v${__GAME_VERSION__}`;
ui.appendChild(ver);

function drawTopRight(): void {
  const golds = totalGolds();
  topRight.innerHTML = `<span class="chip">🪙 ${(profile.coins ?? 0).toLocaleString()}</span><span class="chip">🥇 ${golds} gold${golds === 1 ? '' : 's'}</span>` + (account.user ? `<span class="chip click" data-acct>👤 ${esc(account.user.name)}</span>` : `<span class="chip click" data-acct>Sign in</span>`);
  topRight.querySelector('[data-acct]')!.addEventListener('click', () => {
    sfx.click();
    accountModal();
  });
}
onAccount(() => {
  drawTopRight();
  if (account.user) online.connect().catch(() => {});
});

function screen(html: string, dim = true): HTMLDivElement {
  screenEl?.remove();
  const d = document.createElement('div');
  d.className = 'screen' + (dim ? ' dim' : '');
  d.innerHTML = html;
  ui.insertBefore(d, topRight);
  screenEl = d;
  topRight.style.display = '';
  ver.style.display = '';
  drawTopRight();
  d.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => sfx.click()));
  return d;
}
function closeScreen(): void {
  screenEl?.remove();
  screenEl = null;
}
function on(root: HTMLElement, sel: string, f: (el: HTMLElement) => void): void {
  root.querySelectorAll<HTMLElement>(sel).forEach((el) => el.addEventListener('click', () => f(el)));
}

// ------------------------------------------------------------------ attract mode behind the menus

let attract: Sim | null = null;
let attractCourse = 0;
function startAttract(): void {
  const c = COURSES[attractCourse++ % COURSES.length];
  const picks = [...RIDERS].sort(() => Math.random() - 0.5).slice(0, 6);
  attract = new Sim(c, 'race', true, picks.map((r) => ({ riderId: r.id, name: r.name, outfit: Math.floor(Math.random() * 4), gear: gearFor(r.discipline)[3].id, local: true, human: false, bot: true, skill: 0.7 + Math.random() * 0.3 })), Math.random() * 1e9);
  attract.countdown = 0;
  view.load(attract, 0, false);
}

// ------------------------------------------------------------------ title

function title(): void {
  endTutorial();
  race = null;
  hud.show(false);
  touchEl?.remove();
  quietRide();
  if (!attract) startAttract();
  else if (!view.sim) view.load(attract, 0, false);
  playMusic(3);
  const d = screen(`
    <div class="logo"><div class="a">Ski Snowboard</div><div class="b">XTREME</div><div class="tag">Big air · Uber tricks · No brakes</div></div>
    <div class="menu">
      <button class="btn" data-go="circuit"><span>World Circuit<small>Win gold medals with every rider. Unlock boards, skis, outfits and riders.</small></span></button>
      <button class="btn" data-go="quick"><span>Quick Race<small>Any course, Race or Showoff, items on or off.</small></span></button>
      <button class="btn alt" data-go="online"><span>Play Online<small>You, your friends and bots. Race or Showoff with items.</small></span></button>
      <div class="minigrid">
        <button class="btn ghost" data-go="tutorial"><span>Tutorial</span></button>
        <button class="btn ghost" data-go="locker"><span>Locker</span></button>
        <button class="btn ghost" data-go="store"><span>Store</span></button>
        <button class="btn ghost" data-go="book"><span>Trick Book</span></button>
        <button class="btn ghost" data-go="how"><span>How to Play</span></button>
        <button class="btn ghost" data-go="settings"><span>Settings</span></button>
      </div>
    </div>`);
  on(d, '[data-go]', (b) => {
    audioInit();
    const g = b.dataset.go;
    if (g === 'tutorial') startTutorial();
    else if (g === 'circuit') pickRider((id) => circuit(id), 'World Circuit');
    else if (g === 'quick') pickRider((id) => quickPick(id), 'Quick Race');
    else if (g === 'online') onlineMenu();
    else if (g === 'locker') pickRider((id) => locker(id, () => title()), 'Locker');
    else if (g === 'store') store(profile.rider, 'ride', title);
    else if (g === 'book') trickBook(profile.rider);
    else if (g === 'how') howTo();
    else settingsScreen();
  });
}

// ------------------------------------------------------------------ rider select (with the 3D showroom)

function pickRider(next: (id: string) => void, heading: string, back: () => void = title): void {
  let sel = riderUnlocked(profile.rider) ? profile.rider : 'roxy';
  const d = screen(`
    <button class="btn ghost back" data-back><span>◀ Back</span></button>
    <div class="title">${esc(heading)}: <em>pick a rider</em></div>
    <div class="split"><div class="panel" id="rinfo"></div><div class="spacer"></div></div>
    <div class="riders" id="rgrid" style="margin-top:12px"></div>
    <div class="row" style="margin-top:12px"><button class="btn" data-ride><span>Ride ▶</span></button><button class="btn ghost" data-lock><span>Locker</span></button></div>`, false);
  const draw = () => {
    const r = riderById(sel);
    const lo = loadout(sel);
    const g = gearById(lo.gear);
    view.showRider(sel, lo.outfit, lo.gear, looksFor(sel));
    d.querySelector('#rgrid')!.innerHTML = RIDERS.map((x) => {
      const lock = !riderUnlocked(x.id);
      return `<div class="rcard ${x.id === sel ? 'sel' : ''} ${lock ? 'lock' : ''}" data-r="${x.id}"><div><span class="sw" style="background:${hex(x.outfits[0].jacket)}"></span><div class="nm">${esc(riderName(x.id))}</div><div class="dc">${x.discipline === 'board' ? '🏂 Snowboard' : '⛷️ Ski'} · ${lock ? `🔒 ${x.unlock} golds` : `🥇 ${riderGolds(x.id)}`}</div></div></div>`;
    }).join('');
    d.querySelector('#rinfo')!.innerHTML = `
      <div class="title" style="font-size:30px;margin:0">${esc(riderName(r.id))}</div>
      <div class="hint">“${esc(r.nick)}” · ${esc(r.from)} · ${r.discipline === 'board' ? 'Snowboarder' : 'Skier'}</div>
      <p style="font-size:14px">${esc(r.bio)}</p>
      ${STAT_KEYS.map((k) => {
        const base = r.stats[k];
        const plus = Math.round((((g?.bonus[k] ?? 0) as number) + (upgradeStats(sel)[k] ?? 0)) * 10) / 10;
        return `<div class="stat"><span>${STAT_NAMES[k]}</span><div class="bar"><b style="width:${Math.min(100, ((base + plus) / STAT_CAP) * 100)}%"></b><i style="width:${(base / STAT_CAP) * 100}%"></i></div><span>${base}${plus ? `<span style="color:var(--yellow)">+${plus}</span>` : ''}</span></div>`;
      }).join('')}
      <div class="hint" style="margin-top:6px">${esc(g?.name ?? '')} · ${esc(r.outfits[lo.outfit].name)} outfit · Trick Book ${bookPct(sel)}%</div>`;
    on(d, '[data-r]', (el) => {
      const id = el.dataset.r!;
      if (!riderUnlocked(id)) return;
      // on a pad, pressing A on the rider already picked rides
      if (id === sel && usingPad) {
        (d.querySelector('[data-ride]') as HTMLElement).click();
        return;
      }
      sel = id;
      sfx.click();
      draw();
    });
  };
  draw();
  on(d, '[data-back]', () => {
    view.exitShowroom();
    if (attract) view.load(attract, 0, false);
    back();
  });
  on(d, '[data-ride]', () => {
    profile.rider = sel;
    save();
    next(sel);
  });
  on(d, '[data-lock]', () => locker(sel, () => pickRider(next, heading, back)));
}

// ------------------------------------------------------------------ Locker: boards, skis, outfits

/** a silly name, for renaming a rider without a keyboard */
function randomRiderName(): string {
  const a = ['Turbo', 'Frosty', 'Neon', 'Captain', 'Lil', 'Big', 'Mega', 'Sir', 'Wild', 'Cosmic', 'Sneaky', 'Disco', 'Rad', 'Doctor', 'Hyper', 'Salty', 'Lucky', 'Ultra'];
  const b = ['Shredder', 'Yeti', 'Comet', 'Avalanche', 'Flake', 'Rocket', 'Blizzard', 'Panda', 'Thunder', 'Glider', 'Noodle', 'Pickle', 'Waffle', 'Gnarly', 'Moose', 'Penguin', 'Tornado', 'Pretzel'];
  const pick = (l: string[]) => l[Math.floor(Math.random() * l.length)];
  return `${pick(a)} ${pick(b)}`;
}

function locker(riderId: string, back: () => void): void {
  const r = riderById(riderId);
  const d = screen(`<button class="btn ghost back" data-back><span>◀ Back</span></button>
    <div class="title">Locker: <em id="lname">${esc(riderName(riderId))}</em></div>
    <div class="panel rename"><span class="hint">Name</span><input id="nm" maxlength="20" value="${esc(riderName(riderId))}" placeholder="${esc(r.name)}"><button class="smallbtn" data-name>Save</button><button class="smallbtn alt" data-rand>🎲 Random</button><button class="smallbtn ghost" data-reset>Reset</button></div>
    <div class="split"><div class="panel" id="gear"></div><div class="spacer"></div><div class="panel" id="looks"></div></div>
    <div class="panel" id="ups" style="width:min(760px,96vw);margin-top:10px"></div>
    <div class="panel" id="ubtn" style="width:min(760px,96vw);margin-top:10px"></div>`, false);
  // renaming: type a name (or roll a random one, handy on a controller), Save; Reset goes back to their own
  const nameIn = d.querySelector('#nm') as HTMLInputElement;
  const setName = (n: string) => {
    renameRider(riderId, n);
    nameIn.value = riderName(riderId);
    (d.querySelector('#lname') as HTMLElement).textContent = riderName(riderId);
  };
  on(d, '[data-name]', () => setName(nameIn.value));
  on(d, '[data-rand]', () => setName(randomRiderName()));
  on(d, '[data-reset]', () => setName(''));
  nameIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') setName(nameIn.value);
    e.stopPropagation();
  });
  /** redraw, staying where you had scrolled to */
  const redraw = () => {
    const y = d.scrollTop;
    draw();
    d.scrollTop = y;
    requestAnimationFrame(() => (d.scrollTop = y));
  };
  const draw = () => {
    const lo = loadout(riderId);
    view.showRider(riderId, lo.outfit, lo.gear, looksFor(riderId));
    d.querySelector('#gear')!.innerHTML = `<h3 class="x" style="margin:0 0 8px">${r.discipline === 'board' ? 'Boards' : 'Skis'}</h3>` + gearFor(r.discipline).map((g) => {
      const un = gearUnlocked(g.id, riderId);
      const bon = Object.entries(g.bonus).map(([k, v]) => `+${v} ${STAT_NAMES[k as keyof typeof STAT_NAMES]}`).join(', ') || 'no bonus';
      return `<div class="seat" style="${g.id === lo.gear ? 'outline:2px solid var(--yellow)' : ''}"><span class="medal" style="background:${hex(g.color)};border:3px solid ${hex(g.stripe)}"></span><div class="who">${esc(g.name)}<div class="hint" style="font-weight:400">${un ? esc(bon) + ' · ' + esc(g.blurb) : `🔒 ${g.golds} gold medal${g.golds === 1 ? '' : 's'} with ${esc(riderName(riderId).split(' ')[0])} (${riderGolds(riderId)}/${g.golds})`}</div></div>${un && g.id !== lo.gear ? `<button class="smallbtn" data-g="${g.id}">Use</button>` : ''}</div>`;
    }).join('');
    const lk = looksFor(riderId);
    const nm = (id?: string, none = 'Standard') => esc(cosmeticById(id)?.name ?? none);
    d.querySelector('#looks')!.innerHTML = `<h3 class="x" style="margin:0 0 8px">Looks</h3>
      <div class="seat"><span class="who">${r.discipline === 'board' ? 'Board' : 'Skis'}</span><span class="hint">${nm(lk.ride, gearById(lo.gear)?.name ?? 'Standard')}</span></div>
      <div class="seat"><span class="who">Headwear</span><span class="hint">${nm(lk.head)}</span></div>
      <div class="seat"><span class="who">Clothes</span><span class="hint">${nm(lk.clothes, r.outfits[0].name + ' (signature)')}</span></div>
      <div class="seat"><span class="who">Accessory</span><span class="hint">${nm(lk.acc, 'None')}</span></div>
      <div class="seat"><span class="who">Power looks</span><span class="hint">${Object.values(lk.powers ?? {}).length} equipped</span></div>
      <div class="row" style="margin-top:8px"><button class="smallbtn" data-store>Store 🪙 ${(profile.coins ?? 0).toLocaleString()}</button></div>`;
    on(d, '[data-store]', () => store(riderId, 'ride', () => locker(riderId, back)));
    const pts = upgradePoints(riderId);
    const up = upgrades(riderId);
    const gb = gearById(lo.gear)?.bonus ?? {};
    d.querySelector('#ups')!.innerHTML = `<div class="row" style="justify-content:space-between"><h3 class="x" style="margin:0">Upgrades: <span style="color:var(--yellow)">${pts.left}</span> point${pts.left === 1 ? '' : 's'} to spend</h3><span class="hint">Each event with ${esc(riderName(riderId).split(' ')[0])}: bronze 1 point, silver 3, gold 6, each worth +0.1 (${pts.earned} earned so far)</span></div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:8px">${STAT_KEYS.map((k) => {
        const p = up[k] ?? 0;
        const total = Math.min(STAT_CAP, r.stats[k] + ((gb[k] ?? 0) as number) + p * POINT_VALUE);
        return `<div class="seat" style="flex-wrap:wrap"><span class="who">${STAT_NAMES[k]} ${total.toFixed(1)}${p ? `<span style="color:var(--yellow)"> (+${(p * POINT_VALUE).toFixed(1)})</span>` : ''}</span><button class="smallbtn alt" data-down="${k}" ${p > 0 ? '' : 'disabled'}>−</button><button class="smallbtn" data-up="${k}" ${pts.left > 0 && p < MAX_PER_STAT && total < STAT_CAP - 1e-6 ? '' : 'disabled'}>+</button>
          <div class="bar" style="flex-basis:100%;height:8px;margin-top:4px"><b style="width:${(total / STAT_CAP) * 100}%"></b><i style="width:${(r.stats[k] / STAT_CAP) * 100}%"></i></div></div>`;
      }).join('')}</div>
      ${pts.spent ? '<button class="smallbtn alt" data-reset style="margin-top:6px">Take all the points back</button>' : ''}`;
    const spend = (k: keyof typeof STAT_NAMES, n: number) => {
      const cur = upgrades(riderId);
      cur[k] = Math.max(0, (cur[k] ?? 0) + n);
      profile.upgrades[riderId] = cur;
      save();
      redraw();
    };
    // which Uber each button does: swap them round within their kind, or put on Uber tricks from the Store
    const uo = uberOrderFor(riderId);
    const ru = withUberOrder(r, uo);
    const KEYS = ['J', 'K', 'L', 'I', 'J+L', 'K+I', 'L+I'];
    d.querySelector('#ubtn')!.innerHTML = `<div class="row" style="justify-content:space-between"><h3 class="x" style="margin:0">Uber buttons</h3><span class="hint">With XTREME lit, hold X (Shift) in the air and press the button. Change which Uber each one does: the quick four among L1 R1 L2 R2, the long two between L1+L2 and R1+R2, plus any Uber tricks of that kind you have bought in the Store.</span></div>
      <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:6px;margin-top:8px">${UBER_BUTTONS.map((b, slot) => {
        const u = ru.ubers[slot];
        return u ? `<div class="seat"><span class="who">X+${b} <span class="hint">(Shift+${KEYS[slot]})</span></span><span class="hint" style="flex:1;text-align:right;margin-right:8px">${u.id ? '🛒 ' : ''}${esc(u.name)}</span>${uberChoices(slot).length > 1 ? `<button class="smallbtn" data-ub="${slot}">Change</button>` : ''}</div>` : '';
      }).join('')}</div>`;
    on(d, '[data-ub]', (el) => {
      const slot = Number(el.dataset.ub);
      const ch = uberChoices(slot);
      const cur = uberOrderFor(riderId)[slot];
      setUberButton(riderId, slot, ch[(ch.indexOf(cur) + 1) % ch.length]);
      save();
      redraw();
    });
    on(d, '[data-up]', (el) => spend(el.dataset.up as keyof typeof STAT_NAMES, 1));
    on(d, '[data-down]', (el) => spend(el.dataset.down as keyof typeof STAT_NAMES, -1));
    on(d, '[data-reset]', () => {
      profile.upgrades[riderId] = {};
      save();
      draw();
    });
    on(d, '[data-g]', (el) => {
      profile.gear[riderId] = { ...loadout(riderId), gear: el.dataset.g! };
      save();
      draw();
    });

  };
  draw();
  on(d, '[data-back]', back);
}

// ------------------------------------------------------------------ the Store

function store(riderId: string, catSel: CosCat, back: () => void): void {
  const r = riderById(riderId);
  let cat = catSel;
  let tryOn: string | null = null;
  const d = screen(`<button class="btn ghost back" data-back><span>◀ Back</span></button>
    <div class="title">Store: <em>${esc(riderName(riderId))}</em> <span class="chip" id="coins"></span></div>
    <div class="tabs" id="tabs"></div>
    <div class="split"><div style="flex:1 1 320px;max-width:440px;display:flex;flex-direction:column;gap:8px"><div class="panel" id="info"></div><div class="panel" id="items" style="max-height:46vh;overflow:auto"></div></div><div class="spacer"></div></div>`, false);
  const preview = () => {
    const lo = loadout(riderId);
    const lk = looksFor(riderId);
    const c = cosmeticById(tryOn ?? undefined);
    const su = c?.cat === 'uber' ? shopUber(c.id) : undefined;
    if (su) {
      // an Uber trick: your rider doing it on repeat
      view.showRider(riderId, lo.outfit, lo.gear, lk);
      view.showUber = { uber: su };
      return;
    }
    if (c && c.cat === 'power') {
      view.showRider(riderId, lo.outfit, lo.gear, lk);
      view.showObject(powerPreview(c.id, c.slot!), 1);
      return;
    }
    const look: Looks = { ...lk };
    if (c && (c.cat !== 'ride' || c.discipline === r.discipline)) (look as Record<string, unknown>)[c.cat] = c.id;
    view.showRider(riderId, lo.outfit, lo.gear, look);
  };
  const equipped = (id: string): boolean => {
    const c = cosmeticById(id)!;
    if (c.cat === 'uber') return uberOrderFor(riderId).includes(id);
    if (isSlotted(c)) return profile.powers?.[c.slot!] === id;
    return (profile.looks[riderId] as Record<string, string | undefined> | undefined)?.[c.cat] === id;
  };
  const wear = (id: string, put: boolean) => {
    const c = cosmeticById(id)!;
    const su = shopUber(id);
    if (su) {
      // an Uber trick goes on the first button of its kind (X+L1, X+L1+L2 or X+L2+R2); off, the rider's own goes back
      if (put) setUberButton(riderId, UBER_TIERS[su.tier][0], id);
      else takeOffUber(riderId, id);
    } else if (isSlotted(c)) {
      profile.powers ??= {};
      if (put) profile.powers[c.slot!] = id;
      else delete profile.powers[c.slot!];
    } else {
      if (c.cat === 'ride' && c.discipline !== r.discipline) return;
      const l = (profile.looks[riderId] ??= {}) as Record<string, string | undefined>;
      l[c.cat] = put ? id : undefined;
    }
    save();
    drawTopRight();
  };
  const draw = () => {
    d.querySelector('#coins')!.textContent = `🪙 ${(profile.coins ?? 0).toLocaleString()}`;
    d.querySelector('#tabs')!.innerHTML = (Object.keys(CAT_NAMES) as CosCat[]).map((c) => `<button class="${c === cat ? 'on' : ''}" data-cat="${c}">${CAT_NAMES[c]}</button>`).join('');
    const list = COSMETICS.filter((c) => c.cat === cat).sort((a, b) => (cat === 'ride' ? Number(a.discipline !== r.discipline) - Number(b.discipline !== r.discipline) : 0) || a.price - b.price);
    d.querySelector('#items')!.innerHTML = list
      .map((c) => {
        const own = profile.owned.includes(c.id);
        const fits = c.cat !== 'ride' || c.discipline === r.discipline;
        const worn = own && equipped(c.id);
        const su = shopUber(c.id);
        const tag = su ? ` · ${UBER_KIND_NAMES[su.tier]}` : c.slot ? ` · ${SLOT_NAMES[c.slot]}` : c.discipline ? ` · for ${c.discipline === 'board' ? 'snowboarders' : 'skiers'}` : '';
        const uo = su ? uberOrderFor(riderId) : [];
        const btn = own && su
          ? UBER_TIERS[su.tier].map((slot) => `<button class="smallbtn ${uo[slot] === c.id ? 'alt' : ''}" data-ubon="${c.id}:${slot}" title="${uo[slot] === c.id ? 'Take it off' : 'Put it on'} X+${UBER_BUTTONS[slot]}">${UBER_BUTTONS[slot]}</button>`).join('')
          : own
          ? fits
            ? `<button class="smallbtn ${worn ? 'alt' : ''}" data-eq="${c.id}">${worn ? 'Take off' : 'Equip'}</button>`
            : '<span class="hint">Owned</span>'
          : `<button class="smallbtn" data-buy="${c.id}" ${(profile.coins ?? 0) >= c.price ? '' : 'disabled'}>🪙 ${c.price.toLocaleString()}</button>`;
        const outline = tryOn === c.id ? 'outline:2px solid var(--cyan)' : worn ? 'outline:2px solid var(--yellow)' : '';
        // a Try button too, so a controller (which moves between buttons) can try things on before buying
        const tryBtn = `<button class="smallbtn ${tryOn === c.id ? 'alt' : 'ghost'}" data-tryb="${c.id}">${tryOn === c.id ? 'On ✓' : 'Try'}</button>`;
        return `<div class="seat" data-try="${c.id}" style="cursor:pointer;${outline}"><div class="who">${esc(c.name)}<div class="hint" style="font-weight:400">${esc(c.blurb)}${tag}</div></div><span class="row" style="gap:6px;flex-wrap:nowrap">${tryBtn}${btn}</span></div>`;
      })
      .join('');
    const c = cosmeticById(tryOn ?? undefined);
    d.querySelector('#info')!.innerHTML = c
      ? `<h3 class="x" style="margin:0">${esc(c.name)}</h3><p>${esc(c.blurb)}</p><p class="hint">${profile.owned.includes(c.id) ? 'Owned' : `🪙 ${c.price.toLocaleString()}`}${c.slot ? ' · changes how your ' + SLOT_NAMES[c.slot] + ' look, for everyone' : ''}${shopUber(c.id) ? ` · ${UBER_KIND_NAMES[shopUber(c.id)!.tier]}. Buy it once and every rider can do it: put it on a button here or in the Locker.` : ''}</p>`
      : `<h3 class="x" style="margin:0">${CAT_NAMES[cat]}</h3><p class="hint">Win coins in races and showoffs: 1st 500, 2nd 250, 3rd 100 (a showoff pays the same for gold, silver and bronze). Pick anything (or its Try button) to try it on.</p>`;
    on(d, '[data-cat]', (el) => {
      cat = el.dataset.cat as CosCat;
      tryOn = null;
      preview();
      draw();
    });
    on(d, '[data-try]', (el) => {
      tryOn = el.dataset.try!;
      preview();
      draw();
    });
    d.querySelectorAll<HTMLElement>('[data-buy], [data-eq], [data-tryb], [data-ubon]').forEach((b) => b.addEventListener('click', (e) => e.stopPropagation()));
    on(d, '[data-tryb]', (el) => {
      // press again to take it off
      tryOn = tryOn === el.dataset.tryb ? null : el.dataset.tryb!;
      preview();
      draw();
    });
    on(d, '[data-buy]', (el) => {
      const c2 = cosmeticById(el.dataset.buy)!;
      if ((profile.coins ?? 0) < c2.price || profile.owned.includes(c2.id)) return;
      profile.coins -= c2.price;
      profile.owned.push(c2.id);
      sfx.itemGot();
      wear(c2.id, true);
      tryOn = c2.id;
      preview();
      draw();
    });
    on(d, '[data-ubon]', (el) => {
      const [id, slot] = el.dataset.ubon!.split(':');
      if (uberOrderFor(riderId)[Number(slot)] === id) takeOffUber(riderId, id);
      else setUberButton(riderId, Number(slot), id);
      save();
      tryOn = id;
      preview();
      draw();
    });
    on(d, '[data-eq]', (el) => {
      wear(el.dataset.eq!, !equipped(el.dataset.eq!));
      preview();
      draw();
    });
  };
  preview();
  draw();
  on(d, '[data-back]', () => {
    view.showObject(null);
    back();
  });
}

/** a power look on its own, sized for the turntable */
function powerPreview(id: string, slot: PowerSlot): THREE.Object3D {
  if (slot === 'rampage') {
    const b = beastLook(id);
    b.g.scale.setScalar(0.32);
    return b.g;
  }
  const o = slot === 'snowball' ? snowballLook(id) : slot === 'avalanche' ? avalancheLook(id) : slot === 'comet' ? cometLook(id) : slot === 'mine' ? mineLook(id) : slot === 'penguins' ? paradeLook(id) : null;
  const g = new THREE.Group();
  if (o) {
    o.position.y = slot === 'penguins' ? 0 : 1;
    const sc = slot === 'snowball' ? 1.6 : slot === 'comet' ? 0.5 : slot === 'mine' ? 0.6 : slot === 'avalanche' ? 0.8 : 1;
    o.scale.setScalar(sc);
    g.add(o);
  } else {
    // trails and bubbles: a sample on the stand
    const col = slot === 'shield' ? (id === 'p-goldbubble' ? 0xffd84a : 0x39ff9a) : id === 'p-firetrail' ? 0xff6a00 : id === 'p-confetti' ? 0xffe14d : 0xff2bd0;
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.9, 24, 16), new THREE.MeshStandardMaterial({ color: col, transparent: true, opacity: 0.55 }));
    m.position.y = 1;
    g.add(m);
  }
  return g;
}

// ------------------------------------------------------------------ the World Circuit board

function circuit(riderId: string): void {
  const r = riderById(riderId);
  view.exitShowroom();
  if (attract && view.sim !== attract) view.load(attract, 0, false);
  const next = nextUnlock();
  // this rider's own next board or skis (their golds only)
  const myG = riderGolds(riderId);
  const nextGear = gearFor(r.discipline).find((g) => g.golds > myG);
  const gearHint = nextGear ? `${esc(riderName(r.id).split(' ')[0])}'s next ${r.discipline === 'board' ? 'board' : 'skis'}: <b>${esc(nextGear.name)}</b> at ${nextGear.golds} golds (${myG} so far). ` : '';
  const d = screen(`<button class="btn ghost back" data-back><span>◀ Back</span></button>
    <div class="title">World Circuit: <em>${esc(riderName(riderId))}</em></div>
    <div class="hint" style="margin-bottom:10px">Race: finish top 3 for a medal. Showoff: score big before the clock runs out. ${gearHint}${next ? `Next unlock: <b>${esc(next)}</b>` : ''}</div>
    <div class="board">${COURSES.map((c) => {
      const open = courseUnlocked(c.id);
      const ev = (e: EventKind) => {
        const m = profile.medals[riderId]?.[`${c.id}:${e}`] ?? 0;
        const best = profile.best[`${riderId}:${c.id}:${e}`];
        const bestTxt = best === undefined ? '' : e === 'showoff' ? best.toLocaleString() : fmtTime(best);
        const goal = e === 'showoff' ? `<div class="hint" style="font-size:11px">🥉${(c.showoff[0] / 1000).toFixed(0)}k 🥈${(c.showoff[1] / 1000).toFixed(0)}k 🥇${(c.showoff[2] / 1000).toFixed(0)}k</div>` : '';
        return `<div class="ev"><span class="medal m${m}">${m ? '★' : '·'}</span><div style="flex:1"><b class="x">${EVENT_NAME[e]}</b>${e === 'carnage' ? '<div class="hint" style="font-size:11px">Items on · 10,000 pts = 1s off</div>' : ''}${bestTxt ? `<div class="hint" style="font-size:12px">Best ${bestTxt}</div>` : ''}${goal}</div><button class="smallbtn" data-c="${c.id}" data-e="${e}" ${open ? '' : 'disabled'} ${c.id === COURSES[0].id && e === 'race' ? 'data-pad-start' : ''}>${open ? 'Go' : '🔒'}</button></div>`;
      };
      return `<div class="course"><div class="hd" style="background:linear-gradient(160deg, ${hex(c.theme.skyTop)}, ${hex(c.theme.skyBottom)})"><div class="nm">${esc(c.name)}</div><div class="tg">${open ? esc(c.tagline) : `🔒 Opens at ${c.unlock} gold medals`}</div></div>${ev('race')}${ev('showoff')}${ev('carnage')}</div>`;
    }).join('')}</div>
    <div class="row" style="margin-top:14px"><button class="btn ghost" data-lock><span>Locker</span></button><button class="btn ghost" data-book><span>Trick Book</span></button><button class="btn ghost" data-switch><span>Change rider</span></button></div>`);
  on(d, '[data-back]', title);
  on(d, '[data-c]', (el) => startSingle(riderId, el.dataset.c!, el.dataset.e as EventKind, 'career'));
  on(d, '[data-lock]', () => locker(riderId, () => circuit(riderId)));
  on(d, '[data-book]', () => trickBook(riderId, () => circuit(riderId)));
  on(d, '[data-switch]', () => pickRider((id) => circuit(id), 'World Circuit'));
}

function nextUnlock(): string | null {
  const g = totalGolds();
  const items: [number, string][] = [
    ...RIDERS.filter((r) => r.unlock > g).map((r) => [r.unlock, `${r.name} at ${r.unlock} golds`] as [number, string]),
    ...COURSES.filter((c) => c.unlock > g).map((c) => [c.unlock, `${c.name} at ${c.unlock} golds`] as [number, string]),
  ];
  items.sort((a, b) => a[0] - b[0]);
  return items[0]?.[1] ?? null;
}

// ------------------------------------------------------------------ Quick Race

const quick = { course: 'sunpeak', event: 'race' as EventKind, items: true, bots: 5 };
function quickPick(riderId: string): void {
  view.exitShowroom();
  if (attract && view.sim !== attract) view.load(attract, 0, false);
  const d = screen(`<button class="btn ghost back" data-back><span>◀ Back</span></button>
    <div class="title">Quick Race</div>
    <div class="panel" style="width:min(520px,94vw)">
      <label>Course</label><div class="toggle" id="qc"></div>
      <label>Event</label><div class="toggle" id="qe"></div>
      <label>Items and mystery boxes</label><div class="toggle" id="qi"></div>
      <label>Bots</label><div class="toggle" id="qb"></div>
      <div class="row" style="margin-top:14px"><button class="btn" data-go data-pad-start><span>Drop in ▶</span></button></div>
    </div>`);
  const draw = () => {
    d.querySelector('#qc')!.innerHTML = COURSES.map((c) => `<button class="${quick.course === c.id ? 'on' : ''}" data-v="${c.id}" ${courseUnlocked(c.id) ? '' : 'disabled'}>${courseUnlocked(c.id) ? '' : '🔒 '}${esc(c.name)}</button>`).join('');
    d.querySelector('#qe')!.innerHTML = (['race', 'showoff', 'carnage'] as EventKind[]).map((e) => `<button class="${quick.event === e ? 'on' : ''}" data-v="${e}">${e}</button>`).join('');
    d.querySelector('#qi')!.innerHTML = [true, false].map((v) => `<button class="${quick.items === v ? 'on' : ''}" data-v="${v}">${v ? 'On' : 'Off'}</button>`).join('');
    d.querySelector('#qb')!.innerHTML = [0, 1, 3, 5, 7].map((v) => `<button class="${quick.bots === v ? 'on' : ''}" data-v="${v}">${v}</button>`).join('');
    on(d.querySelector('#qc') as HTMLElement, 'button', (b) => ((quick.course = b.dataset.v!), draw()));
    on(d.querySelector('#qe') as HTMLElement, 'button', (b) => ((quick.event = b.dataset.v as EventKind), draw()));
    on(d.querySelector('#qi') as HTMLElement, 'button', (b) => ((quick.items = b.dataset.v === 'true'), draw()));
    on(d.querySelector('#qb') as HTMLElement, 'button', (b) => ((quick.bots = Number(b.dataset.v)), draw()));
  };
  draw();
  on(d, '[data-back]', title);
  on(d, '[data-go]', () => startSingle(riderId, quick.course, quick.event, 'quick'));
}

// ------------------------------------------------------------------ Trick Book

function trickBook(riderId: string, back: () => void = title): void {
  view.exitShowroom();
  if (attract && view.sim !== attract) view.load(attract, 0, false);
  const r = riderById(riderId);
  const have = new Set(profile.book[riderId] ?? []);
  // (Ubers listed on the buttons you put them on)
  const entries = bookFor(withUberOrder(r, uberOrderFor(riderId)));
  const groups = ['Grabs', 'Spins', 'Flips', 'Rails', 'Ubers'] as const;
  const d = screen(`<button class="btn ghost back" data-back><span>◀ Back</span></button>
    <div class="title">Trick Book: <em>${esc(riderName(riderId))}</em> ${bookPct(riderId)}%</div>
    <div class="tabs">${RIDERS.map((x) => `<button class="${x.id === riderId ? 'on' : ''}" data-r="${x.id}">${esc(x.name.split(' ')[0])} ${bookPct(x.id)}%</button>`).join('')}</div>
    <div class="panel book">${groups.map((g) => `<h4>${g}</h4>` + entries.filter((e) => e.group === g).map((e) => `<div class="t ${have.has(e.id) ? 'have' : ''}"><span>${have.has(e.id) ? '✔' : '·'} ${esc(e.name)}</span><span>${e.points}</span></div>`).join('')).join('')}
    <p class="hint" style="break-inside:avoid">Grabs: J K L I, alone or two at once (J+K, J+L...). Ubers: fill XTREME, then in the air hold Shift and press a grab button (each button is a different Uber).</p></div>`);
  on(d, '[data-back]', back);
  on(d, '[data-r]', (el) => trickBook(el.dataset.r!, back));
}

// ------------------------------------------------------------------ How to play, settings

function howTo(): void {
  const d = screen(`<button class="btn ghost back" data-back><span>◀ Back</span></button>
    <div class="title">How to <em>Play</em></div>
    <div class="panel" style="width:min(760px,94vw);font-size:15px;line-height:1.5">
      <b class="x">On the snow</b><br>A/D or ←/→ carve · W tuck for speed · S brake · Space: hold to crouch, let go to jump (let go right at a ramp's lip to fly highest) · Shift boost · E use item · F with A or D shoves whoever is beside you on that side and knocks them down (not while crouched); landing a punch fills your boost bar<br><br>
      <b class="x">Wind up, then jump</b><br>Hold jump (A / Space) to crouch: the longer you crouch the higher you go, a tap barely leaves the snow and about half a second is a full jump. Landing takes the crouch away, so wind up again before the next one. While crouched you barely turn: the stick winds you up instead. Pull back for back flips, push forward for front flips, left or right for spins, then let go at the ramp's lip. A wound-up jump rotates fast in that direction (after a flip wind-up the stick only adds a small twist); an unwound jump spins and flips at half speed.<br><br>
      <b class="x">In the air</b><br>Hold the stick to keep spinning or flipping; let go and it finishes to the next clean landing, so don't start what you can't finish. Eight grabs: LB, RB, LT, RT alone, or LB+LT, LB+RB, RB+RT, LT+RT (keyboard J K L I). A grab takes a moment to reach and only counts once you are holding it: a quick tap scores nothing. Press X (Shift) while holding a grab to tweak it for more points. <b>Let go of grabs before you land</b> or you'll wipe out.<br><br>
      <b class="x">Riding switch</b><br>Land a spin facing the wrong way (180, 540, 900...) and you ride on switch: a skier goes backwards, looking over a shoulder, and a snowboarder rides with the other foot forward. Everything works exactly the same (steering, speed, jumps, spins, flips, grabs, rails, boost and items), and tricks landed switch are worth 10% more ("Switch Backside 360"). You stay switch until you turn round: land another 180, 540... or tap back (S / ↓ / stick back) quickly once on the snow to spin round to face forward. Holding back is still just a brake. Wipe out and you get up facing forward.<br><br>
      <b class="x">Rails</b><br>Rails start low at the snow: ride straight onto one, jump next to it, or come down on it. If you're mid-spin you just fly past (rails never knock you down). Jump off a rail just like off the snow: hold jump to crouch while you grind, wind up a spin or flip with the stick, and let go to pop off already turning that way. Ride off the end without jumping and you just drop down to the snow. Keep your balance while you grind: the meter shows which way you are tipping, so steer the other way to stay up (better Stability makes it easier). Tip too far and you slip off, losing that grind and your trick chain.<br><br>
      <b class="x">XTREME and Ubers</b><br>Tricks fill your boost and light the X-T-R-E-M-E letters. Light all six for unlimited boost and Uber tricks: in the air hold X (Shift), then press L1, R1, L2, R2, L1+L2 or R1+R2 (keyboard J, K, L, I, J+L or K+I). Off come the board or skis for something ridiculous; the two pairs are the long, big-scoring ones, and L2+R2 (L+I) is the really crazy one: the Cosmic Meltdown on a board, the Polar Vortex on skis. It is the longest of all, so save it for the biggest air. In the Locker you can choose which Uber each button does: swap the quick four round L1 R1 L2 R2, and the long two between L1+L2 and R1+R2. The Store's Uber Tricks tab sells whole new Ubers: buy one once and any rider can put it on a button of its kind. An Uber always plays to 100%, and it only lands once it is done and your board or skis are back on your feet (they fly back in the moment you let go), so start it with air to spare. Hold its buttons past 100% for more points, and let go to end it: still in an Uber at touchdown is a wipeout. With enough air, fit in another once one ends and your gear is back on (no grab or Uber starts while it is flying back; keep the buttons held and it goes the moment it clicks on): two or more in one jump multiply each other, so two quick ones beat one held for ages. Spins and flips keep going through them. XTREME only stays lit while you keep tricking: the bar counts down, and each trick fills it by how big it was (a rail tap barely moves it, an Uber with a double flip fills it right up). The longer you keep it, the less the bar holds: 15 seconds at first, 8 after half a minute, 6 after a minute. Wipe out and you lose XTREME.<br><br>
      <b class="x">Three events on every course</b><br><b>Race</b>: first to the bottom wins (World Circuit races are clean: no items). <b>Showoff</b>: score as many trick points as you can before time runs out; the medal scores climb steeply on the later courses. <b>Carnage</b>: a race with every item where your tricks count too: every 10,000 points takes a second off your finishing time, so a big scorer who finishes second can still win.<br><br>
      <b class="x">Items</b><br>Smash the mystery gems. The further back you are, the wilder your luck: leaders get ❄️ snowballs, 🧊 ice patches, 🫧 bubbles and the 🎁 Decoy Gem (a fake gem dropped behind you); the middle gets 🧲 Snow Magnets, 🌙 Moon Boots, 🐧 Penguin Parades and 🚀 rockets; the back gets ⛄ avalanches, 🦍 yetis and 🌨️ blizzards on the leaders, and the ☄️ Frost Comet that arcs over everyone onto whoever is 1st. Only the very back can roll the 🦶 Yeti Rampage (become a giant yeti and flatten everyone at 150 km/h) or the 🌀 Snow Portal (swap places with a random rider ahead of you).<br><br>
      <b class="x">Gamepad</b><br>Stick or d-pad carve, tuck, spin and flip · A crouch and jump · LB RB LT RT grabs (X to tweak) · X boost on the snow · B item · Y with the stick left or right shoves that way · Start pause. In menus: stick/d-pad to move, A to pick, B to go back.<br><br>
      <b class="x">Stick flicks</b><br>In the air, flick the left stick quickly to add a fast quarter turn that way. If a clean landing is within a quarter turn, the flick snaps you onto it, so a slow flip or spin that won't quite make it can be saved with a flick the right way.<br><br>
      <b class="x">Coins and the Store</b><br>Races pay coins by place (1st 500, 2nd 250, 3rd 100) and showoffs by medal (gold 500, silver 250, bronze 100). Spend them in the Store on crazy boards and skis, hats and helmets, clothes, accessories and power looks (your snowballs as fireballs, your rampage as a T-Rex...). Looks are per rider; power looks are yours everywhere, and other players see them. Looks never change stats: better boards and skis still come from gold medals.<br><br>
      <b class="x">Medals and upgrades</b><br>Golds (all riders together) unlock riders and courses. Each rider unlocks better boards or skis with their own golds only (1, 2, 3, 4 and all 6). Medals also earn that rider upgrade points for their stats, spent in the Locker: on each event bronze gives 1, silver 3 and gold 6, each point +0.1 on a stat of your choice, up to +6 on any one stat. Stats go up to 15. Starters get little air and slow spins; upgrades and better gear fix that.
    </div>`);
  on(d, '[data-back]', title);
}

function settingsScreen(): void {
  const d = screen(`<button class="btn ghost back" data-back><span>◀ Back</span></button>
    <div class="title">Settings</div>
    <div class="panel" style="width:min(460px,94vw)">
      <label>Music</label><input type="range" min="0" max="1" step="0.05" id="sm" value="${settings.music}">
      <label>Sound effects</label><input type="range" min="0" max="1" step="0.05" id="ss" value="${settings.sfx}">
      <label>Announcer voice</label><div class="toggle" id="sv"></div>
      <label>Graphics</label><div class="toggle" id="sg"></div>
      <div style="font-size:12px;opacity:0.7;margin-top:4px">Low for older phones · High for gaming PCs · Auto picks for this device</div>
    </div>`);
  const sg = d.querySelector('#sg') as HTMLElement;
  const drawG = () => {
    const cur = savedQuality();
    sg.innerHTML = (['auto', 'low', 'medium', 'high'] as const).map((q) => `<button class="${cur === q ? 'on' : ''}" data-q="${q}">${q === 'auto' ? `Auto (${autoQuality()})` : q}</button>`).join('');
    on(sg, 'button', (b) => {
      const q = b.dataset.q as Quality | 'auto';
      saveQuality(q);
      view.setQuality(startQuality());
      drawG();
    });
  };
  drawG();
  const sv = d.querySelector('#sv') as HTMLElement;
  const drawV = () => {
    sv.innerHTML = `<button class="${settings.voice ? 'on' : ''}" data-v="1">On</button><button class="${!settings.voice ? 'on' : ''}" data-v="0">Off</button>`;
    on(sv, 'button', (b) => {
      settings.voice = b.dataset.v === '1';
      drawV();
    });
  };
  drawV();
  (d.querySelector('#sm') as HTMLInputElement).oninput = (e) => ((settings.music = Number((e.target as HTMLInputElement).value)), setVolumes());
  (d.querySelector('#ss') as HTMLInputElement).oninput = (e) => ((settings.sfx = Number((e.target as HTMLInputElement).value)), setVolumes());
  on(d, '[data-back]', () => {
    profile.settings = { music: settings.music, sfx: settings.sfx, voice: settings.voice };
    save();
    title();
  });
}

// ------------------------------------------------------------------ account (Shoallhell email + password)

function accountModal(after?: () => void): void {
  const prev = screenEl;
  prev?.classList.add('hidden');
  const m = document.createElement('div');
  m.className = 'screen dim';
  m.style.zIndex = '10';
  const close = () => {
    m.remove();
    prev?.classList.remove('hidden');
  };
  const draw = (mode: 'in' | 'up' | 'forgot' | 'reset' | 'me') => {
    if (account.user && mode !== 'me') mode = 'me';
    m.innerHTML = `<div class="panel" style="width:min(420px,94vw)">
      ${mode === 'me' ? `<div class="title" style="font-size:28px">Signed in</div><p>As <b>${esc(account.user!.name)}</b>. Your medals, Trick Books and gear save to your account (the same one as Shoallhell, Smash Your Bros and the rest).</p><p class="hint">${esc(account.status)}</p>
        <div class="row"><button class="smallbtn" data-x>Done</button><button class="smallbtn alt" data-out>Sign out</button></div>` : `
      <div class="title" style="font-size:28px">${mode === 'up' ? 'Create account' : mode === 'forgot' ? 'Forgot password' : mode === 'reset' ? 'New password' : 'Sign in'}</div>
      <p class="hint">One account for all of Joseph's games. Online play needs one; your progress saves to it.</p>
      <label>Email</label><input id="em" type="email" autocomplete="email">
      ${mode === 'up' ? '<label>Name others see</label><input id="nm" maxlength="20">' : ''}
      ${mode === 'reset' ? '<label>Code from the email</label><input id="cd" inputmode="numeric">' : ''}
      ${mode !== 'forgot' ? `<label>Password</label><input id="pw" type="password" autocomplete="${mode === 'in' ? 'current-password' : 'new-password'}">` : ''}
      <div class="err" id="er"></div>
      <div class="row"><button class="smallbtn" data-go>${mode === 'up' ? 'Create' : mode === 'forgot' ? 'Send code' : mode === 'reset' ? 'Set password' : 'Sign in'}</button><button class="smallbtn alt" data-x>Cancel</button></div>
      <p class="hint">${mode === 'in' ? '<a href="#" data-m="up">Create an account</a> · <a href="#" data-m="forgot">Forgot password?</a>' : '<a href="#" data-m="in">I have an account</a>'}</p>`}
    </div>`;
    m.querySelectorAll<HTMLElement>('[data-m]').forEach((a) => a.addEventListener('click', (e) => (e.preventDefault(), draw(a.dataset.m as 'in'))));
    m.querySelector('[data-x]')?.addEventListener('click', close);
    m.querySelector('[data-out]')?.addEventListener('click', async () => {
      await signOut();
      close();
    });
    const go = m.querySelector('[data-go]') as HTMLButtonElement | null;
    const val = (id: string) => (m.querySelector('#' + id) as HTMLInputElement | null)?.value.trim() ?? '';
    const er = m.querySelector('#er') as HTMLElement | null;
    const submit = async () => {
      if (!go || !er) return;
      go.disabled = true;
      er.textContent = '';
      try {
        if (mode === 'forgot') {
          await forgot(val('em'));
          draw('reset');
          return;
        }
        if (mode === 'reset') await resetPassword(val('em'), val('cd'), (m.querySelector('#pw') as HTMLInputElement).value);
        else await signIn(val('em'), (m.querySelector('#pw') as HTMLInputElement).value, mode === 'up', val('nm') || undefined);
        close();
        after?.();
      } catch (e) {
        er.textContent = (e as Error).message;
        go.disabled = false;
      }
    };
    go?.addEventListener('click', submit);
    m.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => e.key === 'Enter' && submit()));
  };
  draw(account.user ? 'me' : 'in');
  ui.appendChild(m);
}

// ------------------------------------------------------------------ Online

function onlineMenu(): void {
  view.exitShowroom();
  if (attract && view.sim !== attract) view.load(attract, 0, false);
  if (!account.user) {
    accountModal(() => onlineMenu());
    return;
  }
  const r = riderById(profile.rider);
  const d = screen(`<button class="btn ghost back" data-back><span>◀ Back</span></button>
    <div class="title">Play <em>Online</em></div>
    <div class="split" style="max-width:900px">
    <div class="panel">
      <p>Riding as <b>${esc(riderName(r.id))}</b> <button class="smallbtn alt" data-rider>Change</button></p>
      <button class="btn" data-host style="width:100%"><span>Host a game<small>Invite friends from your list, or share a 4-digit code. Bots fill the rest.</small></span></button>
      <label style="margin-top:14px">Join with a code</label>
      <div class="row" style="flex-wrap:nowrap"><input id="code" inputmode="numeric" maxlength="6" placeholder="1234"><button class="smallbtn" data-join>Join</button></div>
      <div class="err" id="er"></div>
    </div>
    <div class="panel" id="friends"></div>
    </div>`);
  const er = d.querySelector('#er') as HTMLElement;
  const me = myRiderArgs;
  friendsPanel(d.querySelector('#friends') as HTMLElement, 'menu', er);
  on(d, '[data-back]', title);
  on(d, '[data-rider]', () => pickRider(() => onlineMenu(), 'Online'));
  on(d, '[data-host]', async () => {
    try {
      er.textContent = 'Connecting…';
      await online.hostRoom(...me());
      lobby();
    } catch (e) {
      er.textContent = (e as Error).message;
    }
  });
  const join = async () => {
    try {
      er.textContent = 'Connecting…';
      await online.join((d.querySelector('#code') as HTMLInputElement).value.trim(), ...me());
      lobby();
    } catch (e) {
      er.textContent = (e as Error).message;
    }
  };
  on(d, '[data-join]', join);
  d.querySelector('#code')!.addEventListener('keydown', (e) => (e as KeyboardEvent).key === 'Enter' && join());
  const code = params.get('join');
  if (code) {
    (d.querySelector('#code') as HTMLInputElement).value = code;
    params.delete('join');
    void join();
  }
}

/** your rider, outfit, gear and name, for joining or hosting a room (and your looks, for the host to pass on) */
function myRiderArgs(): [string, number, string, string] {
  online.myLooks = looksFor(profile.rider);
  online.myUp = upgradeStats(profile.rider);
  online.myUo = uberOrderFor(profile.rider);
  const lo = loadout(profile.rider);
  return [profile.rider, lo.outfit, lo.gear, account.user!.name];
}

/** join a room by its code and go to the lobby */
async function joinByCode(code: string): Promise<void> {
  await online.join(code, ...myRiderArgs());
  lobby();
}

/** the panel that redraws when a friend's status changes (one at a time) */
let friendsRefresh: (() => void) | null = null;
online.onFriends = () => friendsRefresh?.();

/**
 * Your friends, the same list as in Shoallhell and the rest (one account for all the games): your friend code, add by
 * code, requests to accept, and who is online. In a lobby you invite them; from Play Online you join a friend's lobby.
 */
function friendsPanel(el: HTMLElement, mode: 'menu' | 'lobby', er: HTMLElement): void {
  let view: FriendsView | null = null;
  const draw = () => {
    if (!el.isConnected) {
      if (friendsRefresh === load) friendsRefresh = null;
      return;
    }
    if (!view) {
      el.innerHTML = '<h3 class="x" style="margin:0">Friends</h3><p class="hint">Loading…</p>';
      return;
    }
    const v = view;
    const status = (f: Friend) => (!f.online ? 'Offline' : f.lobby && f.game === 'sx' ? 'In a Ski Snowboard Xtreme lobby' : f.game === 'sx' ? 'Online here' : f.lobby ? 'In another game' : 'Online');
    const friends = [...v.friends].sort((a, b) => Number(!!b.online) - Number(!!a.online) || a.name.localeCompare(b.name));
    el.innerHTML = `<h3 class="x" style="margin:0">Friends</h3>
      <p class="hint" style="margin:4px 0 8px">Your friend code: <b style="color:var(--yellow);font-size:18px">${esc(v.code)}</b> (the same list as Shoallhell and Joseph's other games)</p>
      <div class="row" style="flex-wrap:nowrap"><input id="fcode" inputmode="numeric" maxlength="6" placeholder="A friend's code"><button class="smallbtn" data-fadd>Add</button></div>
      ${v.incoming.map((f) => `<div class="seat"><span class="who">${esc(f.name)}<div class="hint" style="font-weight:400">wants to be friends</div></span><button class="smallbtn" data-facc="${f.id}">Accept</button><button class="smallbtn alt" data-frem="${f.id}">No</button></div>`).join('')}
      <div style="max-height:34vh;overflow:auto;margin-top:6px">${
        friends.length
          ? friends
              .map((f) => {
                const btn =
                  mode === 'lobby'
                    ? f.online
                      ? `<button class="smallbtn" data-finv="${f.id}">Invite</button>`
                      : ''
                    : f.online && f.lobby && f.game === 'sx'
                      ? `<button class="smallbtn" data-fjoin="${f.id}">Join</button>`
                      : '';
                return `<div class="seat"><span class="medal ${f.online ? 'm3' : 'm0'}" style="width:14px;height:14px"></span><span class="who">${esc(f.name)}<div class="hint" style="font-weight:400">${status(f)}</div></span>${btn}</div>`;
              })
              .join('')
          : '<p class="hint">No friends yet: add someone with their friend code.</p>'
      }</div>
      ${v.outgoing.length ? `<p class="hint">Waiting on: ${v.outgoing.map((f) => esc(f.name)).join(', ')}</p>` : ''}`;
    const act = async (f: () => Promise<{ view?: FriendsView } | unknown>) => {
      try {
        const r = (await f()) as { view?: FriendsView };
        if (r?.view) view = r.view;
        draw();
      } catch (e) {
        er.textContent = (e as Error).message;
      }
    };
    const add = () => act(() => Friends.add((el.querySelector('#fcode') as HTMLInputElement).value.trim()));
    on(el, '[data-fadd]', add);
    el.querySelector('#fcode')?.addEventListener('keydown', (e) => (e as KeyboardEvent).key === 'Enter' && add());
    on(el, '[data-facc]', (b) => act(() => Friends.accept(b.dataset.facc!)));
    on(el, '[data-frem]', (b) => act(() => Friends.remove(b.dataset.frem!)));
    on(el, '[data-finv]', async (b) => {
      try {
        await online.invite(b.dataset.finv!);
        b.textContent = 'Invited ✓';
        (b as HTMLButtonElement).disabled = true;
      } catch (e) {
        er.textContent = (e as Error).message;
      }
    });
    on(el, '[data-fjoin]', async (b) => {
      try {
        er.textContent = 'Joining…';
        await joinByCode(await online.friendLobby(b.dataset.fjoin!));
      } catch (e) {
        er.textContent = (e as Error).message;
      }
    });
  };
  const load = () => {
    void Friends.list()
      .then((v) => {
        view = v;
        draw();
      })
      .catch(() => {
        view = { code: '…', friends: [], incoming: [], outgoing: [] };
        draw();
      });
  };
  friendsRefresh = load;
  draw();
  load();
}

/** a friend's invite: a pop-up wherever you are (in a run, a note instead, so nobody gets pulled out mid-race) */
online.onInvite = (m) => {
  if (m.game !== 'sx') {
    alertBox(`${m.fromName} invited you to ${m.gameName ?? 'another game'}`);
    return;
  }
  if (race && !race.ended) {
    alertBox(`${m.fromName} invited you to their lobby (code ${m.code}): join from Play Online when this run is over`);
    return;
  }
  const pop = document.createElement('div');
  pop.className = 'screen dim';
  pop.style.zIndex = '30';
  pop.innerHTML = `<div class="panel" style="width:min(420px,92vw);text-align:center">
    <div class="title" style="font-size:28px">Invite!</div>
    <p><b>${esc(m.fromName)}</b> invited you to their Ski Snowboard Xtreme lobby.</p>
    <div class="row" style="justify-content:center"><button class="btn" data-yes data-pad-start><span>Join</span></button><button class="btn ghost" data-x><span>Not now</span></button></div>
    <div class="err" id="ier"></div></div>`;
  ui.appendChild(pop);
  sfx.itemGot();
  rumble(0.3, 200);
  pop.querySelector('[data-x]')!.addEventListener('click', () => pop.remove());
  pop.querySelector('[data-yes]')!.addEventListener('click', async () => {
    try {
      await joinByCode(m.code);
      pop.remove();
    } catch (e) {
      (pop.querySelector('#ier') as HTMLElement).textContent = (e as Error).message;
    }
  });
};

function lobby(): void {
  const d = screen(`<div class="title">Lobby <span class="code">${esc(online.code)}</span></div>
    <div class="split" style="max-width:1150px">
      <div class="panel"><h3 class="x" style="margin:0">Riders</h3><div id="seats"></div><p class="hint">Invite friends from your list, or share the code or link. Bots fill the empty spots.</p>
        <div class="row"><button class="smallbtn alt" data-rider>Change rider</button><button class="smallbtn alt" data-copy>Copy invite link</button></div></div>
      <div class="panel" id="cfg"></div>
      <div class="panel" id="friends"></div>
    </div>
    <div class="row" style="margin-top:12px">${online.host ? '<button class="btn" data-start data-pad-start><span>Start ▶</span></button>' : ''}<button class="btn ghost" data-leave><span>Leave</span></button></div>
    <div class="err" id="er"></div>`);
  const draw = () => {
    if (screenEl !== d) return;
    d.querySelector('#seats')!.innerHTML = online.seats.map((s) => {
      const r = riderById(s.riderId);
      return `<div class="seat"><span class="medal" style="background:${hex(r.outfits[s.outfit]?.jacket ?? 0xffffff)}"></span><span class="who">${esc(s.name)} ${s.online ? '' : '<span class="hint">(away)</span>'}</span><span class="hint">${esc(r.name)} ${r.discipline === 'board' ? '🏂' : '⛷️'}</span></div>`;
    }).join('') + Array.from({ length: online.cfg.bots }, () => '<div class="seat"><span class="medal m0">🤖</span><span class="who">Bot</span></div>').join('');
    const c = online.cfg;
    const cfg = d.querySelector('#cfg')!;
    cfg.innerHTML = `<h3 class="x" style="margin:0">Event</h3>
      <label>Course</label><div class="toggle" data-k="course">${COURSES.map((x) => `<button class="${c.course === x.id ? 'on' : ''}" data-v="${x.id}">${esc(x.name)}</button>`).join('')}</div>
      <label>Event</label><div class="toggle" data-k="event">${['race', 'showoff', 'carnage'].map((x) => `<button class="${c.event === x ? 'on' : ''}" data-v="${x}">${x}</button>`).join('')}</div>
      <label>Items</label><div class="toggle" data-k="items">${['true', 'false'].map((x) => `<button class="${String(c.items) === x ? 'on' : ''}" data-v="${x}">${x === 'true' ? 'On' : 'Off'}</button>`).join('')}</div>
      <label>Bots</label><div class="toggle" data-k="bots">${[0, 1, 2, 3, 4].map((x) => `<button class="${c.bots === x ? 'on' : ''}" data-v="${x}">${x}</button>`).join('')}</div>
      <label>Upgrades &amp; gear</label><div class="toggle" data-k="base">${[['false', 'Earned'], ['true', 'Base']].map(([x, n]) => `<button class="${String(!!c.base) === x ? 'on' : ''}" data-v="${x}">${n}</button>`).join('')}</div>
      <p class="hint" style="margin:4px 0 0">${c.base ? 'Everyone rides at base: no upgrades, starter board or skis (bots too).' : 'Everyone rides with their own upgrades and best gear.'}</p>
      ${online.host ? '' : '<p class="hint">The host picks the event.</p>'}`;
    if (online.host)
      cfg.querySelectorAll<HTMLElement>('.toggle').forEach((t) =>
        on(t, 'button', (b) => {
          const k = t.dataset.k!;
          const v = b.dataset.v!;
          if (k === 'course') c.course = v;
          if (k === 'event') c.event = v as EventKind;
          if (k === 'items') c.items = v === 'true';
          if (k === 'bots') c.bots = Number(v);
          if (k === 'base') c.base = v === 'true';
          online.sendCfg();
          draw();
        }),
      );
  };
  online.onUpdate = draw;
  online.onClosed = (why) => {
    alertBox(why);
    race = null;
    hud.show(false);
    touchEl?.remove();
    quietRide();
    onlineMenu();
  };
  online.onStart = (m) => startOnline(m);
  draw();
  friendsPanel(d.querySelector('#friends') as HTMLElement, 'lobby', d.querySelector('#er') as HTMLElement);
  if (online.host) online.sendCfg();
  on(d, '[data-leave]', () => {
    online.leave();
    onlineMenu();
  });
  on(d, '[data-rider]', () =>
    pickRider(
      (id) => {
        const lo = loadout(id);
        online.myLooks = looksFor(id);
        online.myUp = upgradeStats(id);
        online.myUo = uberOrderFor(id);
        online.setRider(id, lo.outfit, lo.gear, account.user!.name);
        lobby();
      },
      'Online',
      lobby,
    ),
  );
  on(d, '[data-copy]', () => {
    const url = `${location.origin}${location.pathname}?join=${online.code}`;
    void navigator.clipboard?.writeText(url);
    (d.querySelector('#er') as HTMLElement).textContent = 'Invite link copied.';
  });
  on(d, '[data-start]', () => {
    const m = online.start(account.user!.id, () => botsFor(online.seats.map((s) => s.riderId), online.cfg.bots, 0.65, 3, 3.6));
    startOnline(m);
  });
}

function alertBox(text: string): void {
  const a = document.createElement('div');
  a.className = 'chip';
  a.style.cssText = 'position:absolute;top:60px;left:50%;transform:translateX(-50%);z-index:20;background:#c0254f;font-size:15px';
  a.textContent = text;
  ui.appendChild(a);
  setTimeout(() => a.remove(), 4000);
}

// ------------------------------------------------------------------ starting a run

interface Race {
  sim: Sim;
  me: number;
  kind: 'career' | 'quick' | 'online' | 'tutorial';
  riderId: string;
  courseId: string;
  event: EventKind;
  paused: boolean;
  endAt: number;
  ended: boolean;
  lastCount: number;
  newBook: Set<string>;
}
let race: Race | null = null;
let touchEl: HTMLDivElement | null = null;

/** bots dress up now and then, from anywhere in the Store */
function randomLooks(disc: 'board' | 'ski'): Looks {
  const pick = (cat: CosCat, chance: number) => {
    if (Math.random() > chance) return undefined;
    const list = COSMETICS.filter((c) => c.cat === cat && (cat !== 'ride' || c.discipline === disc));
    return list[Math.floor(Math.random() * list.length)]?.id;
  };
  const powers: Looks['powers'] = {};
  if (Math.random() < 0.4) for (const c of COSMETICS) if (isSlotted(c) && Math.random() < 0.15) powers[c.slot!] = c.id;
  return { ride: pick('ride', 0.4), head: pick('head', 0.5), clothes: pick('clothes', 0.35), acc: pick('acc', 0.35), powers };
}

/**
 * The bots of a run: how well they ride (skill), which of their boards or skis they ride (gear, 0-5) and the stat points
 * they have spent on upgrades (up): in single player all three come from `botLevel`, so they grow with your rider.
 */
function botsFor(exclude: string[], n: number, skill: number, gear: number, up: number): Entrant[] {
  const pool = RIDERS.filter((r) => !exclude.includes(r.id)).sort(() => Math.random() - 0.5);
  const out: Entrant[] = [];
  for (let i = 0; i < n; i++) {
    const r = pool[i % pool.length];
    out.push({ riderId: r.id, name: r.name, outfit: 0, gear: gearFor(r.discipline)[gear].id, local: true, human: false, bot: true, skill: Math.max(0.15, Math.min(1, skill + (Math.random() - 0.5) * 0.2)), up: botUpgrades(r.id, up), looks: randomLooks(r.discipline) });
  }
  return out;
}

/** a bot's spent upgrade points: `total` stat points (at most +12), a few at a time round its stats (best ones first) */
function botUpgrades(riderId: string, total: number): Partial<Stats> {
  const r = riderById(riderId);
  let pts = Math.round(Math.max(0, Math.min(12, total)) / POINT_VALUE);
  const order = [...STAT_KEYS].sort((a, b) => r.stats[b] - r.stats[a]);
  const spent: Partial<Record<keyof Stats, number>> = {};
  for (let k = 0; pts > 0 && k < 1000; k++) {
    const s = order[k % order.length];
    if ((spent[s] ?? 0) >= MAX_PER_STAT) continue;
    spent[s] = (spent[s] ?? 0) + 1;
    pts--;
  }
  const out: Partial<Stats> = {};
  for (const [k, v] of Object.entries(spent)) out[k as keyof Stats] = (v ?? 0) * POINT_VALUE;
  return out;
}

function startSingle(riderId: string, courseId: string, event: EventKind, kind: 'career' | 'quick'): void {
  const course = courseById(courseId);
  const lo = loadout(riderId);
  // the bots get better the further you get with this rider: harder courses, and the golds this rider has won
  const { skill, gear, up } = botLevel(course.tier, riderGolds(riderId), event === 'showoff');
  const nBots = kind === 'career' ? (event === 'showoff' ? 3 : 5) : quick.bots;
  // World Circuit races are clean races; Carnage has every item
  const items = kind === 'career' ? event === 'carnage' : quick.items;
  const me: Entrant = { riderId, name: riderName(riderId), outfit: 0, gear: lo.gear, local: true, human: true, bot: false, up: upgradeStats(riderId), looks: looksFor(riderId), uberOrder: uberOrderFor(riderId) };
  const bots = botsFor([riderId], nBots, skill, gear, up);
  // you start in the middle of the pack
  const entrants = [...bots];
  entrants.splice(Math.min(bots.length, 2), 0, me);
  const sim = new Sim(course, event, items, entrants, Math.floor(Math.random() * 1e9));
  begin(sim, entrants.indexOf(me), kind, riderId, courseId, event);
}

function startOnline(m: StartMsg): void {
  const myId = account.user!.id;
  const entrants = raceEntrants(m, myId, online.host).map((e) => (e.owner === myId ? { ...e, up: m.cfg.base ? undefined : upgradeStats(e.riderId), looks: looksFor(e.riderId), uberOrder: uberOrderFor(e.riderId) } : e));
  const sim = new Sim(courseById(m.cfg.course), m.cfg.event, m.cfg.items, entrants, m.seed);
  online.attach(sim, myId);
  online.onEvent = (e) => handleEvent(e);
  online.onEnd = (res) => onlineResults(res);
  online.onLobby = () => {
    race = null;
    lobby();
  };
  const me = Math.max(0, entrants.findIndex((e) => e.owner === myId));
  begin(sim, me, 'online', entrants[me].riderId, m.cfg.course, m.cfg.event);
}

function begin(sim: Sim, me: number, kind: Race['kind'], riderId: string, courseId: string, event: EventKind): void {
  endTutorial();
  closeScreen();
  topRight.style.display = 'none';
  ver.style.display = 'none';
  view.exitShowroom();
  view.attract = false;
  view.load(sim, me, kind === 'online' || sim.riders.length > 1);
  race = { sim, me, kind, riderId, courseId, event, paused: false, endAt: 0, ended: false, lastCount: 4, newBook: new Set() };
  hud.setup(sim, me, isTouch);
  hud.show(true);
  playMusic(courseById(courseId).song);
  if (isTouch) buildTouch();
  say(event === 'race' ? 'Racers ready!' : event === 'carnage' ? 'Carnage! Anything goes!' : 'Show off time!', true);
}

// ------------------------------------------------------------------ events from the sim

let lastPad = 0;
let roarT = 0;
let lastBump = 0;
function handleEvent(e: SimEvent): void {
  const R = race;
  if (!R) return;
  if (R.kind === 'tutorial') tutorial?.event(e);
  const mine = e.r === R.me;
  const sim = R.sim;
  switch (e.t) {
    case 'trick':
      if (!mine) return;
      hud.trick(e.name, e.pts, e.uber, e.chain);
      if (e.uber) {
        rumble(0.5, 250);
        sfx.uber();
        hud.flash();
        view.kick(0.5);
        view.moment(1);
        say(`${sim.riders[R.me].rider.shout}`, true);
      } else {
        sfx.trick(e.pts);
        // a huge landing: a beat of slow motion on screen (drawing only)
        if (e.pts >= visuals.slowmo.minTrick) view.moment(0.8);
      }
      if (e.pts > 2500 && !e.uber) say(['Huge!', 'Sick!', 'Insane!', 'Monster!'][Math.floor(Math.random() * 4)]);
      {
        const list = (profile.book[R.riderId] ??= []);
        for (const b of e.book) if (!list.includes(b)) {
          list.push(b);
          R.newBook.add(b);
        }
      }
      break;
    case 'crash':
      if (mine) {
        rumble(0.9, 380);
        sfx.crash();
        hud.bad('WIPEOUT!');
        view.kick(0.7);
        view.moment(0.7);
      }
      break;
    case 'land':
      if (mine) {
        if (e.hard > 0.3) rumble(e.hard * 0.6, 90);
        sfx.land(e.hard);
        view.kick(e.hard * 0.35);
      }
      break;
    case 'jump':
      if (mine) sfx.jump();
      break;
    case 'rail':
      if (mine) sfx.rail();
      break;
    case 'letter':
      if (mine) sfx.letter(e.n);
      break;
    case 'xtremeOff':
      if (mine) hud.big('XTREME faded', false, 1100);
      break;
    case 'xtreme':
      if (mine) {
        rumble(0.4, 400);
        sfx.xtreme();
        hud.big('XTREME!', true, 1300);
        say('X treme!', true);
      }
      break;
    case 'boxpick':
      if (mine) sfx.box();
      break;
    case 'item':
      if (mine) sfx.itemGot();
      break;
    case 'fire': {
      const shooter = sim.riders[e.r];
      if (mine || (shooter && Math.abs(shooter.s - sim.riders[R.me].s) < 60)) sfx.fire();
      if (e.item === 'yeti' && e.target === R.me) {
        hud.bad('🦍 YETI INCOMING!');
        sfx.yeti();
      }
      if (e.item === 'blizzard' && !mine && (sim.riders[R.me]?.s ?? 0) > (shooter?.s ?? 0)) hud.bad('🌨️ BLIZZARD!');
      if (e.item === 'comet' && e.target === R.me) {
        hud.bad('☄️ FROST COMET INCOMING!');
        rumble(0.4, 300);
      }
      if (e.item === 'rampage') {
        if (mine) {
          hud.big('YETI RAMPAGE!', true, 1600);
          say('Raaaaaaah!', true);
        }
        if (mine || (shooter && Math.abs(shooter.s - sim.riders[R.me].s) < 120)) sfx.roar();
      }
      if (e.item === 'portal' && (mine || e.target === R.me)) sfx.portal();
      if (mine) hud.bad(`${ITEM_INFO[e.item].icon} ${ITEM_INFO[e.item].name}!`);
      break;
    }
    case 'hit': {
      const v = sim.riders[e.r];
      if (v && e.by !== 'shove') view.burst(v, e.blocked ? 0x7fe9ff : e.by === 'yeti' ? 0xff4d6d : 0xbfefff, 14);
      if (mine) {
        if (e.blocked) sfx.shield();
        else {
          rumble(1, 300);
          sfx.hit();
          view.kick(0.8);
          hud.bad(e.by === 'yeti' ? 'YETI SMASH!' : e.by === 'rampage' ? 'FLATTENED BY A YETI!' : e.by === 'comet' ? 'COMET STRIKE!' : e.by === 'portal' ? '🌀 PORTALED!' : e.by === 'penguins' ? 'PENGUINED!' : e.by === 'decoy' ? 'IT WAS A DECOY!' : e.by === 'shove' ? 'SHOVED!' : e.by === 'hazard' ? 'OUCH!' : 'HIT!');
        }
      } else if (v && Math.abs(v.s - sim.riders[R.me].s) < 40) sfx.hit();
      break;
    }
    case 'pad':
      if (mine && performance.now() - lastPad > 400) {
        sfx.pad();
        lastPad = performance.now();
      }
      break;
    case 'slip':
      if (mine) {
        hud.big('Lost your balance!', false, 1200);
        sfx.bump();
      }
      break;
    case 'bump':
      if (mine && performance.now() - lastBump > 300) {
        sfx.bump();
        lastBump = performance.now();
      }
      break;
    case 'boom': {
      view.boom(sim, e.s, e.x, e.y);
      const meR = sim.riders[R.me];
      if (meR && Math.abs(meR.s - e.s) < 200) sfx.boom();
      break;
    }
    case 'uberStart':
      if (mine) {
        say(e.name);
      }
      break;
    case 'finish':
      if (mine) {
        sfx.finish();
        const r = sim.riders[R.me];
        // over the line: FINISH (with your place in a race); a showoff that ran out of time: TIME
        hud.big(sim.event === 'showoff' && sim.timeLimit && sim.clock >= sim.timeLimit ? 'TIME!' : sim.event === 'race' ? `FINISH! ${r.place}${['st', 'nd', 'rd'][r.place - 1] ?? 'th'}` : 'FINISH!', true, 2200);
        if (sim.event === 'race' && r.place === 1) say(r.rider.shout, true);
        R.endAt = sim.t + 2.6;
      }
      break;
  }
}

// ------------------------------------------------------------------ results

function finishSingle(): void {
  const R = race!;
  R.ended = true;
  R.sim.settle();
  const sim = R.sim;
  const me = sim.riders[R.me];
  const course = courseById(R.courseId);
  let medal = 0;
  // a race and Carnage medal by place (Carnage's places are time less points), a showoff by score
  if (R.event !== 'showoff') medal = me.place === 1 ? 3 : me.place === 2 ? 2 : me.place === 3 ? 1 : 0;
  else medal = me.score >= course.showoff[2] ? 3 : me.score >= course.showoff[1] ? 2 : me.score >= course.showoff[0] ? 1 : 0;
  const unlocks: string[] = [];
  const before = { golds: totalGolds(), riderG: riderGolds(R.riderId), pct: bookPct(R.riderId) };
  void before;
  const was = snapshotUnlocks(R.riderId);
  const ptsBefore = upgradePoints(R.riderId).earned;
  let newBest = false;
  if (R.kind === 'career') {
    const m = (profile.medals[R.riderId] ??= {});
    const key = `${R.courseId}:${R.event}`;
    if (medal > (m[key] ?? 0)) m[key] = medal;
    const bk = `${R.riderId}:${key}`;
    if (R.event !== 'showoff') {
      const tm = R.event === 'carnage' ? carnageTime(me.finishT, me.score) : me.finishT;
      if (profile.best[bk] === undefined || tm < profile.best[bk]) {
        newBest = profile.best[bk] !== undefined;
        profile.best[bk] = tm;
      }
    } else if (me.score > (profile.best[bk] ?? 0)) {
      newBest = profile.best[bk] !== undefined;
      profile.best[bk] = me.score;
    }
  }
  profile.races++;
  // coins for the Store: a race pays by place, a showoff by medal (Quick Race too)
  const showMedal = me.score >= course.showoff[2] ? 3 : me.score >= course.showoff[1] ? 2 : me.score >= course.showoff[0] ? 1 : 0;
  const coins = coinsFor(R.event, me.place, R.event === 'showoff' ? showMedal : 0);
  profile.coins = (profile.coins ?? 0) + coins;
  save();
  const now = snapshotUnlocks(R.riderId);
  for (const k of now) if (!was.includes(k)) unlocks.push(k);
  const gained = upgradePoints(R.riderId).earned - ptsBefore;
  if (gained > 0) unlocks.unshift(`+${gained} upgrade points for ${riderName(R.riderId).split(' ')[0]}: spend them in the Locker`);
  const rows = [...sim.riders].sort((a, b) => a.place - b.place);
  const carnage = R.event === 'carnage';
  const d = screen(`<div class="panel results wide">
    <div class="title">${EVENT_NAME[R.event]} <em>results</em></div>
    <div class="hint">${esc(course.name)}${R.kind === 'career' ? ' · World Circuit' : ' · Quick Race'}</div>
    ${carnage ? '<div id="cboard"></div><div class="row" style="justify-content:center;margin-top:10px"><button class="btn ghost" data-skip data-pad-start><span>Skip ▶</span></button></div>' : ''}
    <div id="after" style="${carnage ? 'display:none' : ''}">
    ${R.kind === 'career' ? `<div class="bigmedal" style="color:${medal ? ['', '#e0904a', '#dfe7ee', '#ffcf33'][medal] : '#ff7a9a'}">${medal ? `${medalName[medal]} medal!` : R.event === 'race' ? 'No medal: top 3 next time' : `No medal: ${course.showoff[0].toLocaleString()} for bronze`}</div>` : ''}
    ${carnage ? '' : `<table>${rows.map((r) => `<tr class="${r.idx === R.me ? 'me' : ''}"><td>${r.place}</td><td>${esc(r.name)}</td><td>${R.event === 'race' ? fmtTime(r.finishT) : ''}</td><td style="text-align:right">${r.score.toLocaleString()} pts</td></tr>`).join('')}</table>`}
    ${R.event === 'showoff' ? medalScores(course, me.score) : ''}
    ${runStatsHtml(sim, rows.map((r) => r.idx), R.me)}
    ${coins ? `<div class="unlock">🪙 +${coins.toLocaleString()} coins for the Store</div>` : ''}
    ${newBest ? `<div class="unlock">⏱️ New personal best!</div>` : ''}
    ${R.newBook.size ? `<div class="unlock">📖 ${R.newBook.size} new trick${R.newBook.size === 1 ? '' : 's'} in ${esc(riderName(R.riderId).split(' ')[0])}'s Trick Book (${bookPct(R.riderId)}%)</div>` : ''}
    ${unlocks.map((u) => `<div class="unlock">🔓 ${esc(u)}</div>`).join('')}
    <div class="row" style="margin-top:12px"><button class="btn" data-again ${carnage ? '' : 'data-pad-start'}><span>Again</span></button><button class="btn ghost" data-next><span>${R.kind === 'career' ? 'Circuit' : 'Menu'}</span></button></div></div></div>`);
  if (carnage) playCarnageBoard(d, sim.riders.map((r) => ({ idx: r.idx, name: r.name, time: r.finishT, score: r.score, me: r.idx === R.me, bot: !r.human })), () => medal === 3 && say('Gold medal!', true));
  else if (medal === 3) say('Gold medal!', true);
  hud.show(false);
  touchEl?.remove();
  quietRide();
  on(d, '[data-again]', () => startSingle(R.riderId, R.courseId, R.event, R.kind as 'career'));
  on(d, '[data-next]', () => {
    race = null;
    if (R.kind === 'career') circuit(R.riderId);
    else quickPick(R.riderId);
  });
}

const EVENT_NAME: Record<EventKind, string> = { race: 'Race', showoff: 'Showoff', carnage: 'Carnage' };

/** a Carnage results screen: play the board, then show the rest (medal, stats, buttons) */
function playCarnageBoard(d: HTMLElement, rows: CarnageRow[], after: () => void): void {
  const host = d.querySelector('#cboard') as HTMLElement;
  const rest = d.querySelector('#after') as HTMLElement;
  const skipBtn = d.querySelector('[data-skip]') as HTMLElement;
  const ctl = playCarnage(host, rows, {
    // (a time less points can go below zero for a huge score: shown as minus)
    fmt: (s) => (s < 0 ? `−${fmtTime(-s)}` : fmtTime(s)),
    blast: () => sfx.letter(3),
    medal: (p) => (p === 1 ? sfx.itemGot() : sfx.letter(p)),
    done: () => {
      skipBtn.parentElement?.remove();
      rest.style.display = '';
      rest.classList.add('fadein');
      (rest.querySelector('[data-again]') as HTMLElement | null)?.setAttribute('data-pad-start', '');
      after();
    },
  });
  on(d, '[data-skip]', () => ctl.skip());
}

/** a showoff's medal scores, always shown on its results, with the ones you reached lit */
function medalScores(course: { showoff: [number, number, number] }, score: number): string {
  const names = ['🥉 Bronze', '🥈 Silver', '🥇 Gold'];
  return `<div class="medalscores">${course.showoff.map((need, i) => `<span class="${score >= need ? 'got' : ''}">${names[i]} <b>${need.toLocaleString()}</b></span>`).join('')}</div>`;
}

function snapshotUnlocks(riderId: string): string[] {
  const out: string[] = [];
  for (const r of RIDERS) if (riderUnlocked(r.id)) out.push(`New rider: ${r.name}`);
  for (const c of COURSES) if (courseUnlocked(c.id)) out.push(`New course: ${c.name}`);
  for (const g of GEAR) if (gearUnlocked(g.id, riderId)) out.push(`New ${g.discipline === 'board' ? 'board' : 'skis'} for ${riderName(riderId).split(' ')[0]}: ${g.name}`);
  void riderId;
  return out;
}

function onlineResults(res: Result[]): void {
  const R = race;
  if (!R || R.ended) return;
  R.ended = true;
  const sim = R.sim;
  const rows = [...res].sort((a, b) => a.place - b.place);
  // coins online too: by place in a race, by medal in a showoff
  const mine = res.find((x) => x.idx === R.me);
  const course = courseById(R.courseId);
  const showMedal = mine ? (mine.score >= course.showoff[2] ? 3 : mine.score >= course.showoff[1] ? 2 : mine.score >= course.showoff[0] ? 1 : 0) : 0;
  const coins = mine ? coinsFor(R.event, mine.place, showMedal) : 0;
  profile.coins = (profile.coins ?? 0) + coins;
  save();
  const carnage = R.event === 'carnage';
  const d = screen(`<div class="panel results wide">
    <div class="title">${EVENT_NAME[R.event]} <em>results</em></div>
    ${carnage ? '<div id="cboard"></div><div class="row" style="justify-content:center;margin-top:10px"><button class="btn ghost" data-skip data-pad-start><span>Skip ▶</span></button></div>' : ''}
    <div id="after" style="${carnage ? 'display:none' : ''}">
    ${carnage ? '' : `<table>${rows.map((r) => {
      const x = sim.riders[r.idx];
      return `<tr class="${r.idx === R.me ? 'me' : ''}"><td>${r.place}</td><td>${esc(x?.name ?? '?')}${x?.bot ? ' 🤖' : ''}</td><td>${R.event === 'race' ? fmtTime(r.time) : ''}</td><td style="text-align:right">${r.score.toLocaleString()} pts</td></tr>`;
    }).join('')}</table>`}
    ${R.event === 'showoff' ? medalScores(course, mine?.score ?? 0) : ''}
    ${runStatsHtml(sim, rows.map((r) => r.idx), R.me)}
    ${coins ? `<div class="unlock">🪙 +${coins.toLocaleString()} coins for the Store</div>` : ''}
    ${R.newBook.size ? `<div class="unlock">📖 ${R.newBook.size} new trick${R.newBook.size === 1 ? '' : 's'} in the Trick Book</div>` : ''}
    <div class="row" style="margin-top:12px">${online.host ? '<button class="btn" data-lobby><span>Back to lobby</span></button>' : '<span class="hint">Waiting for the host…</span>'}<button class="btn ghost" data-leave><span>Leave</span></button></div></div></div>`);
  if (carnage) playCarnageBoard(d, res.map((r) => ({ idx: r.idx, name: sim.riders[r.idx]?.name ?? '?', time: r.time, score: r.score, me: r.idx === R.me, bot: !!sim.riders[r.idx]?.bot })), () => {});
  hud.show(false);
  touchEl?.remove();
  quietRide();
  on(d, '[data-lobby]', () => {
    online.backToLobby();
    race = null;
    lobby();
  });
  on(d, '[data-leave]', () => {
    online.leave();
    race = null;
    title();
  });
}

// ------------------------------------------------------------------ pause

/** the controls, shown on the pause menu (keyboard and gamepad side by side, the one in use first) */
const CONTROLS_KEYS: [string, string][] = [
  ['Carve · spin in the air', 'A D  /  ← →'],
  ['Tuck · brake · flip in the air', 'W S  /  ↑ ↓'],
  ['Crouch, let go to jump', 'Space (hold; wind up with A D W S)'],
  ['Grabs', 'J  K  L  I'],
  ['Boost · tweak a grab in the air', 'Shift'],
  ['Uber (XTREME lit)', 'Shift + a grab: J K L I, J+L, K+I, or L+I for the crazy one (hold past 100% for more)'],
  ['Use item', 'E'],
  ['Shove', 'F + A or D (the side)'],
  ['Pause', 'Esc'],
];
const CONTROLS_PAD: [string, string][] = [
  ['Carve · spin · flip', 'Left stick / d-pad (flick for a quick quarter turn)'],
  ['Crouch, let go to jump', 'A (hold; wind up with the stick)'],
  ['Grabs', 'LB  RB  LT  RT'],
  ['Boost · tweak a grab in the air', 'X'],
  ['Uber (XTREME lit)', 'X + LB/RB/LT/RT, LB+LT, RB+RT, or LT+RT for the crazy one (hold past 100% for more)'],
  ['Use item', 'B'],
  ['Shove', 'Y + stick left or right'],
  ['Pause', 'Start'],
];
const controlsTable = (title: string, rows: [string, string][]) => `<div class="ctl"><h4>${title}</h4>${rows.map(([a, b]) => `<div><span>${a}</span><b>${b}</b></div>`).join('')}</div>`;
let CONTROLS = '';
function controlsHtml(): string {
  const k = controlsTable('⌨️ Keyboard', CONTROLS_KEYS);
  const p = controlsTable('🎮 Gamepad', CONTROLS_PAD);
  return `<div class="panel controls"><div class="title" style="font-size:26px">Controls</div>${usingPad ? p + k : k + p}</div>`;
}

// ------------------------------------------------------------------ the tutorial

let tutorial: Tutorial | null = null;
function endTutorial(): void {
  tutorial?.dispose();
  tutorial = null;
}
/** a guided run down Sunpeak Summit, a step at a time (run it as often as you like from the title screen) */
function startTutorial(): void {
  audioInit();
  const riderId = profile.rider;
  const lo = loadout(riderId);
  const me: Entrant = { riderId, name: riderName(riderId), outfit: 0, gear: lo.gear, local: true, human: true, bot: false, up: upgradeStats(riderId), looks: looksFor(riderId), uberOrder: uberOrderFor(riderId) };
  const helperR = RIDERS.find((r) => r.id !== riderId)!;
  const helper: Entrant = { riderId: helperR.id, name: helperR.name, outfit: 0, gear: gearFor(helperR.discipline)[0].id, local: true, human: false, bot: true, skill: 0.3 };
  const sim = new Sim(courseById('sunpeak'), 'race', true, [me, helper], Math.floor(Math.random() * 1e9));
  begin(sim, 0, 'tutorial', riderId, 'sunpeak', 'race');
  tutorial = new Tutorial(sim, 0, 1, hud.el);
  tutorial.onFinish = () => {
    const R = race;
    if (!R) return;
    R.ended = true;
    sfx.itemGot();
    const d = screen(`<div class="panel" style="width:min(460px,92vw);text-align:center"><div class="title">Tutorial <em>complete!</em></div>
      <p>You can carve, tuck, jump, spin, flip, grab, wind up, boost, grind, use items, shove and pull off Ubers. Time to go win some gold.</p>
      <div class="row" style="justify-content:center;margin-top:12px"><button class="btn" data-pad-start data-title><span>Title</span></button><button class="btn ghost" data-again><span>Again</span></button></div></div>`);
    hud.show(false);
    touchEl?.remove();
    quietRide();
    on(d, '[data-again]', () => startTutorial());
    on(d, '[data-title]', () => title());
  };
}

function pause(): void {
  CONTROLS = controlsHtml();
  const R = race;
  if (!R || R.ended) return;
  R.paused = R.kind !== 'online';
  quietRide();
  const d = screen(`<div class="pausewrap"><div class="panel" style="width:min(380px,92vw)"><div class="title">Paused</div><div class="menu">
    <button class="btn" data-res><span>Resume</span></button>
    ${R.kind === 'tutorial' ? '<button class="btn alt" data-skip><span>Skip this step</span></button>' : ''}
    ${R.kind !== 'online' ? '<button class="btn alt" data-restart><span>Restart</span></button>' : ''}
    <button class="btn ghost" data-quit><span>${R.kind === 'online' ? 'Leave game' : 'Quit'}</span></button></div></div>${CONTROLS}</div>`);
  topRight.style.display = 'none';
  on(d, '[data-res]', () => {
    R.paused = false;
    closeScreen();
  });
  on(d, '[data-skip]', () => {
    R.paused = false;
    closeScreen();
    tutorial?.skip();
  });
  on(d, '[data-restart]', () => (R.kind === 'tutorial' ? startTutorial() : startSingle(R.riderId, R.courseId, R.event, R.kind as 'career')));
  on(d, '[data-quit]', () => {
    if (R.kind === 'online') online.leave();
    race = null;
    if (R.kind === 'career') circuit(R.riderId);
    else title();
  });
}

// ------------------------------------------------------------------ touch controls

function buildTouch(): void {
  touchEl?.remove();
  const t = document.createElement('div');
  t.className = 'touch';
  const b = (label: string, css: string, down: () => void, up: () => void) => {
    const e = document.createElement('div');
    e.className = 'tb';
    e.textContent = label;
    e.style.cssText = css;
    e.addEventListener('touchstart', (ev) => (ev.preventDefault(), down()));
    e.addEventListener('touchend', (ev) => (ev.preventDefault(), up()));
    t.appendChild(e);
  };
  b('◀', 'left:14px;bottom:110px', () => (touch.steer = -1), () => (touch.steer = 0));
  b('▶', 'left:100px;bottom:110px', () => (touch.steer = 1), () => (touch.steer = 0));
  b('▲', 'left:57px;bottom:190px', () => (touch.up = 1), () => (touch.up = 0));
  b('▼', 'left:57px;bottom:30px', () => (touch.up = -1), () => (touch.up = 0));
  b('JUMP', 'right:14px;bottom:130px;width:90px;height:90px', () => (touch.jump = true), () => (touch.jump = false));
  b('GRAB', 'right:116px;bottom:150px', () => (touch.grabs = 1), () => (touch.grabs = 0));
  b('GRAB2', 'right:116px;bottom:66px', () => (touch.grabs = 2), () => (touch.grabs = 0));
  b('BOOST', 'right:20px;bottom:230px', () => (touch.boost = true), () => (touch.boost = false));
  b('ITEM', 'right:120px;bottom:240px', () => (touch.item = true), () => (touch.item = false));
  b('II', 'left:50%;top:10px;width:48px;height:48px;transform:translateX(-50%)', () => pause(), () => {});
  ui.appendChild(t);
  touchEl = t;
}

// ------------------------------------------------------------------ the loop

const STEP = 1 / 60;
let acc = 0;
let last = performance.now();
function frame(now: number): void {
  requestAnimationFrame(frame);
  const raw = (now - last) / 1000;
  last = now;
  const dt = Math.min(0.1, raw);
  view.adapt(raw * 1000);
  pollPad(dt);
  const R = race;
  // menus (and the pause / results screens over a run) by pad or arrow keys
  if (screenEl) padNav(ui, !R);
  if (R) {
    if ((wasPressed('Escape') || wasPressed('KeyP') || padPressed(PAD.START)) && !R.ended) {
      if (screenEl && R.paused) {
        R.paused = false;
        closeScreen();
      } else if (!screenEl) pause();
    }
    const sim = R.sim;
    if (!R.paused) {
      acc += dt;
      const mine = readInput();
      let steps = 0;
      while (acc >= STEP && steps < 6) {
        acc -= STEP;
        steps++;
        const inputs = new Map<number, Input>();
        for (const r of sim.riders) {
          if (!r.local) continue;
          if (r.idx === R.me && autopilot) {
            r.skill = 0.95;
            inputs.set(r.idx, botInput(sim, r, STEP));
          } else inputs.set(r.idx, r.idx === R.me ? (screenEl && !R.ended ? noInput() : mine) : botInput(sim, r, STEP));
        }
        sim.step(STEP, inputs);
        for (const e of sim.events) handleEvent(e);
        sim.events.length = 0;
        // a flick happens once, not once per step
        mine.flickX = 0;
        mine.flickY = 0;
      }
      if (R.kind === 'online') {
        online.tick(dt);
        smoothProxies(sim, dt);
      }
      // countdown
      const c = Math.ceil(sim.countdown);
      if (c !== R.lastCount && !R.ended) {
        R.lastCount = c;
        if (c > 0 && c <= 3) {
          hud.big(String(c));
          sfx.count(false);
        } else if (c <= 0) {
          hud.big('GO!', true);
          sfx.count(true);
        }
      }
      if (R.kind === 'tutorial' && tutorial && !screenEl) tutorial.tick(mine, dt, usingPad);
      const me = sim.riders[R.me];
      roarT -= dt;
      if (roarT <= 0 && me && sim.riders.some((o) => o.rampage > 0 && Math.abs(o.s - me.s) < 120)) {
        sfx.roar();
        roarT = 0.85 + Math.random() * 0.3;
      }
      if (me && !R.ended) {
        // (in deep snow off the groomed line it sounds softer)
        const powder = Math.max(0, Math.min(1, (Math.abs(me.x) - sim.track.wAt(me.s) + 1.5) / 3));
        rideSound(me.v, me.grounded, me.lean, me.grind >= 0, powder);
        hud.update(sim, R.me);
      }
      if (R.kind !== 'online' && !R.ended && me?.finished && R.endAt && sim.t > R.endAt) finishSingle();
      if (R.kind !== 'online' && !R.ended && sim.timeLimit && sim.clock >= sim.timeLimit && !R.endAt) R.endAt = sim.t + 1.5;
    }
    view.render(dt);
  } else {
    if (attract && view.sim === attract) {
      acc += dt;
      let steps = 0;
      while (acc >= STEP && steps < 4) {
        acc -= STEP;
        steps++;
        const inputs = new Map<number, Input>();
        for (const r of attract.riders) inputs.set(r.idx, botInput(attract, r, STEP));
        attract.step(STEP, inputs);
        attract.events.length = 0;
      }
      // follow the leader; start over at the bottom
      const lead = attract.riders.reduce((a, b) => (b.s > a.s ? b : a));
      if (view.follow !== lead.idx && attract.t % 6 < 0.02) view.follow = lead.idx;
      view.attract = Math.floor(attract.t / 9) % 3 === 2;
      if (lead.finished && attract.t - lead.finishT > 0) startAttract();
    } else acc = 0;
    view.render(dt);
  }
  endFrame();
}

// ------------------------------------------------------------------ boot

window.addEventListener('pointerdown', () => audioInit(), { once: true });
// a hidden tab pauses a single-player run (it would freeze mid-air anyway)
document.addEventListener('visibilitychange', () => {
  if (document.hidden && race && race.kind !== 'online' && !race.paused && !race.ended && !screenEl) pause();
});
window.addEventListener('keydown', () => audioInit(), { once: true });
// M: sound off and on (not while typing a name or a code)
window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (e.code !== 'KeyM' || e.repeat || tag === 'INPUT' || tag === 'TEXTAREA') return;
  const off = toggleMute();
  const t = document.createElement('div');
  t.textContent = off ? 'SOUND OFF (M)' : 'SOUND ON (M)';
  t.style.cssText = 'position:fixed;left:50%;top:14%;transform:translateX(-50%);z-index:99;font:italic 900 22px "Arial Black",Impact,sans-serif;color:#fff;text-shadow:0 2px 0 #000,0 0 10px #000a;pointer-events:none;transition:opacity .4s';
  document.body.appendChild(t);
  setTimeout(() => (t.style.opacity = '0'), 900);
  setTimeout(() => t.remove(), 1400);
});
title();
void restore().then(() => {
  drawTopRight();
  // signed in: stay connected so friends see you online and their invites reach you on any screen
  if (account.user) online.connect().catch(() => {});
  if (params.get('join')) onlineMenu();
});
requestAnimationFrame(frame);

// dev: ?quick=sunpeak&event=race&rider=roxy jumps straight into a run
if (params.get('quick')) startSingle(params.get('rider') || 'roxy', params.get('quick')!, (params.get('event') as EventKind) || 'race', 'quick');
(window as unknown as { __sx: unknown }).__sx = { get race() { return race; }, view, profile, online, beastLook };

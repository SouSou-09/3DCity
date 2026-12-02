import './style.css';
import { MapView, Layers, USE_COLOR } from './debug/mapView';
import { City, DEFAULT_CONFIG, generateCity } from './gen/city';
import { CityView } from './view3d/cityView';
import { lifePanel } from './view3d/lifePanel';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('map') as HTMLCanvasElement;
const seedInput = document.getElementById('seed') as HTMLInputElement;
const statsEl = document.getElementById('stats')!;
const view = new MapView(canvas);
const size = Number(params.get('size')) || DEFAULT_CONFIG.size;
let city: City;
let view3d: CityView | null = null;
let view3dSeed = -1;
let view3dSafe = false;

function setMode(mode: '2d' | '3d'): void {
  document.body.classList.toggle('mode3d', mode === '3d');
  document.getElementById('mode2d')!.classList.toggle('active', mode === '2d');
  document.getElementById('mode3d')!.classList.toggle('active', mode === '3d');
  if (mode === '3d') {
    if (lostIn2d !== null) return gpuLost(lostIn2d);
    if (!view3d) {
      // ?life=0 leaves the city empty of people; ?hour= is the time of Monday it starts at.
      // ?safe=1 is the lighter drawing the page falls back to when the GPU gave up, or the tab did; iPads and iPhones start with it (?safe=0 not).
      const safe = params.get('safe') === '1' || (params.get('safe') !== '0' && (mobile || crashed !== null));
      const q = Number(params.get('q')) || 0.25;
      view3d = new CityView(document.getElementById('scene') as HTMLCanvasElement, safe ? q / 2 : q, params.get('life') !== '0', Number(params.get('hour') ?? 8), safe);
      view3dSafe = safe;
      view3d.onLost = () => gpuLost(safe);
      view3d.onPhase = (phase) => remember({ phase, safe, at: Date.now() });
      if (crashed) say(`前回は3D表示の読み込み中(${PHASES[crashed.phase] ?? crashed.phase})にページが落ちました。${crashed.safe ? 'すでに軽い設定でしたが、' : ''}軽い設定(アンチエイリアスなし・等倍解像度・テクスチャ半分)で開きます…`);
      if (params.has('speed')) view3d.speed = Number(params.get('speed'));
      lifePanel(view3d, document.getElementById('life')!);
    }
    const v = view3d;
    const ready = view3dSeed !== city.config.seed ? v.setCity(city) : Promise.resolve();
    // Done once the first frames are drawn too: the GPU getting the whole city to draw can be what kills the tab.
    void ready.then(() => {
      remember({ phase: 'draw', safe: view3dSafe, at: Date.now() });
      setTimeout(() => {
        remember(null);
        if (crashed) document.getElementById('lost')!.hidden = true;
      }, 5000);
    });
    view3dSeed = city.config.seed;
    // ?cam=x,y,height,targetX,targetY,targetHeight
    const cam = (params.get('cam') ?? '').split(',').map(Number);
    if (cam.length === 6 && cam.every(Number.isFinite)) void ready.then(() => v.look([cam[0], cam[1], cam[2]], [cam[3], cam[4], cam[5]]));
    view3d.start();
    // For moving the camera from the browser console while developing, or with ?debug.
    if (import.meta.env.DEV || params.has('debug')) (window as unknown as { view3d: CityView }).view3d = view3d;
  } else {
    view3d?.stop();
    view.render();
  }
  const url = new URL(location.href);
  url.searchParams.set('view', mode);
  history.replaceState(null, '', url);
}

for (const name of (params.get('layers') ?? '').split(',')) {
  if (name in view.layers) view.layers[name as keyof Layers] = true;
}
document.querySelectorAll<HTMLInputElement>('#layers input').forEach((el) => {
  const name = el.dataset.layer as keyof Layers;
  el.checked = view.layers[name];
  el.addEventListener('change', () => {
    view.layers[name] = el.checked;
    view.render();
  });
});
const USE_NAME: Record<keyof typeof USE_COLOR, string> = {
  R1: '戸建て',
  R2: '低層集合住宅',
  R3: '中高層集合住宅',
  C1: '近隣の店',
  C2: '店舗併用住宅',
  C3: '沿道型の店',
  C4: '大型店',
  O1: '事務所',
  O2: '高層の事務所・ホテル',
  I1: '軽工業・倉庫',
  I2: '工場',
  PK: '駐車場',
  CV: '公共施設',
  OS: '空き地・緑地',
};
const legend = document.getElementById('legend')!;
for (const use of Object.keys(USE_COLOR) as (keyof typeof USE_COLOR)[]) {
  const item = document.createElement('span');
  const chip = document.createElement('i');
  chip.style.background = USE_COLOR[use];
  item.append(chip, USE_NAME[use]);
  legend.append(item);
}
const fold = document.getElementById('fold')!;
function setFold(on: boolean): void {
  document.body.classList.toggle('fold', on);
  fold.textContent = on ? '▶' : '◀';
  fold.title = on ? 'パネルを広げる' : 'パネルを縮める';
  fold.setAttribute('aria-expanded', String(!on));
  try {
    localStorage.setItem('panelFold', on ? '1' : '0');
  } catch {
    // Without site data the panel just starts open next time.
  }
}
let folded = false;
try {
  folded = localStorage.getItem('panelFold') === '1';
} catch {
  // As above.
}
setFold(folded);
fold.addEventListener('click', () => setFold(!document.body.classList.contains('fold')));
if (params.has('nopanel')) document.getElementById('panel')!.style.display = 'none';

function showStats(city: City): void {
  const s = city.stats;
  const km = (v: number) => (v / 1000).toFixed(1) + ' km';
  statsEl.textContent = [
    `交差点 ${s.nodes} / 区間 ${s.edges}`,
    `行き止まり ${s.degree[1]}`,
    `T字路 ${s.degree[3]} / 十字路 ${s.degree[4]} / 五差路以上 ${s.degree[5] + s.degree[6]}`,
    `高速 ${km(s.length.highway)} (IC ${s.interchanges})`,
    `幹線 ${km(s.length.arterial)} / 補助幹線 ${km(s.length.collector)}`,
    `生活道路 ${km(s.length.local)}`,
    `路地 ${km(s.length.alley)} / 歩行者路 ${km(s.length.path)}`,
    `街区内に追加 ${s.infill.alleys + s.infill.streets + s.infill.culDeSacs + s.infill.paths}本 (袋小路 ${s.infill.culDeSacs})`,
    `鉄道 ${km(s.rail)} / 踏切 ${s.levelCrossings}`,
    `駅 ${s.stations} / 敷地 ${s.lots}`,
    `橋 ${s.bridges} / 生成 ${s.ms.toFixed(0)} ms`,
  ].join('\n');
}

function generate(seed: number): void {
  seedInput.value = String(seed);
  city = generateCity({ seed, size });
  (window as unknown as { city: City }).city = city;
  view.setCity(city);
  showStats(city);
  if (document.body.classList.contains('mode3d')) setMode('3d');
  const url = new URL(location.href);
  url.searchParams.set('seed', String(seed));
  history.replaceState(null, '', url);
}

document.getElementById('generate')!.addEventListener('click', () => generate(Number(seedInput.value) || 0));
document.getElementById('random')!.addEventListener('click', () => generate(Math.floor(Math.random() * 1e6)));
seedInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') generate(Number(seedInput.value) || 0);
});

document.getElementById('mode2d')!.addEventListener('click', () => setMode('2d'));
document.getElementById('mode3d')!.addEventListener('click', () => setMode('3d'));

const mobile = /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
interface Loading3d { phase: string; safe: boolean; at: number }
const LOADING = '3dcity.loading3d';
const PHASES: Record<string, string> = { roads: '道路', open: '建物と公園', furniture: '歩道の設備', rail: '鉄道', vehicles: '車', upload: 'GPUへの転送', life: '住民', draw: '最初の描画' };
/** Where the 3D view's loading had got to, kept while it loads: still there when the page starts means the tab was killed (out of memory, most often) before it was done. */
let written: string | null = null;
function remember(at: Loading3d | null): void {
  try {
    // Only this page's own record is taken away: another tab may be loading.
    if (!at && localStorage.getItem(LOADING) === written) localStorage.removeItem(LOADING);
    written = at && JSON.stringify(at);
    if (written) localStorage.setItem(LOADING, written);
  } catch {
    // Without site storage the page cannot tell next time; it loads as it would anyway.
  }
}
// Leaving or reloading the page while it loads is not the tab being killed; another tab's record is left be.
addEventListener('pagehide', () => remember(null));
const crashed = ((): Loading3d | null => {
  try {
    const at = JSON.parse(localStorage.getItem(LOADING) ?? 'null') as Loading3d | null;
    localStorage.removeItem(LOADING);
    return at && Date.now() - at.at < 30 * 60_000 ? at : null;
  } catch {
    return null;
  }
})();
function say(text: string): void {
  const box = document.getElementById('lost')!;
  box.hidden = false;
  box.textContent = text;
}

/** Whether the 3D view lost the GPU while hidden behind the 2D map, in light drawing or not. */
let lostIn2d: boolean | null = null;
/** The GPU stopped drawing the page (out of video memory, or its process restarted): reopen once with lighter drawing, else say so. */
function gpuLost(safe: boolean): void {
  // Lost while the 2D map is in use: leave the map be, and reopen when the 3D view is asked for.
  if (!document.body.classList.contains('mode3d')) {
    lostIn2d = safe;
    return;
  }
  // Reopened for this, not for a tab that was killed.
  remember(null);
  const box = document.getElementById('lost')!;
  box.hidden = false;
  if (!safe) {
    box.textContent = 'GPUの描画が止まりました。軽い設定(アンチエイリアスなし・等倍解像度・テクスチャ半分)で開き直します…';
    const url = new URL(location.href);
    url.searchParams.set('safe', '1');
    url.searchParams.set('view', '3d');
    setTimeout(() => location.replace(url), 1500);
    return;
  }
  const gl = document.createElement('canvas').getContext('webgl2');
  const ext = gl?.getExtension('WEBGL_debug_renderer_info');
  const gpu = gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '不明';
  box.textContent = `軽い設定でもGPUの描画が止まりました。GPU: ${gpu} / メモリ: ${(navigator as { deviceMemory?: number }).deviceMemory ?? '不明'} GB`;
}

const seedParam = Number(params.get('seed') || NaN);
generate(Number.isFinite(seedParam) ? seedParam : 1);
setMode(params.get('view') === '3d' ? '3d' : '2d');
const focus = (params.get('focus') ?? '').split(',').map(Number);
if (focus.length === 3 && focus.every(Number.isFinite)) view.focus(focus[0], focus[1], focus[2]);

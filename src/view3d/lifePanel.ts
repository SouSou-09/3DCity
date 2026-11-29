import { MODE_NAME } from '../sim/life';
import { JOBS } from '../sim/residents';
import { CityView } from './cityView';

const SPEEDS: [string, number][] = [['停止', 0], ['×1', 1], ['×10', 10], ['×30', 30], ['×120', 120], ['×600', 600]];
const KIND_NAME: Record<string, string> = { house: '戸建て', duplex: '2戸建て', row: '長屋', flat: '集合住宅', tower: '高層住宅', 'over-shop': '店舗の上の住戸' };

/** The panel at the side of the 3D view: the time of day, how fast it runs, who is doing what, and whoever was clicked on. */
export function lifePanel(view: CityView, el: HTMLElement): void {
  el.innerHTML = `<div class="clock"></div><div class="speeds"></div><div class="census"></div><div class="card"></div>`;
  const [clock, speeds, census, card] = ['.clock', '.speeds', '.census', '.card'].map((q) => el.querySelector(q) as HTMLElement);
  for (const [label, v] of SPEEDS) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => {
      view.speed = v;
      speeds.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
    };
    if (v === view.speed) b.classList.add('active');
    speeds.append(b);
  }
  let person = -1;
  let building = -1;
  const esc = (s: string): string => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
  const show = (): void => {
    const life = view.life;
    el.style.display = life ? '' : 'none';
    if (!life) return;
    clock.textContent = life.clock;
    const c = life.census();
    census.textContent = `住民 ${life.pop.people.length.toLocaleString()}人 / ${life.pop.homes.length.toLocaleString()}世帯\n` + MODE_NAME.map((m, i) => `${m} ${c[i].toLocaleString()}`).join(' · ') + `\n走っている車 ${[...life.traffic.cars.values()].filter((x) => x.phase !== 0).length}台`;
    if (person >= 0) {
      const d = life.describe(person);
      const H = life.pop.homes[d.home];
      const family = H.people.filter((p) => p !== person).map((p) => {
        const q = life.pop.people[p];
        return `<a data-p="${p}">${esc(q.first)} (${q.age}歳・${esc(JOBS[q.job].label)})</a>`;
      });
      card.innerHTML = `<b>${esc(d.name)}</b> ${d.age}歳 ${d.sex} <small>${d.role}</small>
        <div>職業: ${esc(d.job)}${d.work ? ` (${d.work}${d.shift ? ` ${d.shift}` : ''})` : ''}</div>
        <div>性格: ${d.nature.map(esc).join('・')}</div>
        <div>趣味: ${d.hobbies.map(esc).join('・')}</div>
        <div class="now">いま: ${esc(d.act)} <small>(${esc(d.where)})</small></div>
        <div>家: ${KIND_NAME[H.kind]}${H.kind === 'flat' || H.kind === 'tower' || H.kind === 'over-shop' ? ` ${H.storey + 1}階` : ''}${d.car ? '・車あり' : ''}</div>
        ${family.length ? `<div>家族: ${family.join('、')}</div>` : '<div>一人暮らし</div>'}
        <div class="row"><button class="follow">${view.follow === person ? '追うのをやめる' : 'この人を追う'}</button><button class="close">閉じる</button></div>`;
    } else if (building >= 0) {
      const homes = life.pop.byBuilding.get(building) ?? [];
      const n = homes.reduce((a, h) => a + life.pop.homes[h].people.length, 0);
      const rows = homes.slice(0, 12).map((h) => {
        const H = life.pop.homes[h];
        const ppl = H.people.map((p) => `<a data-p="${p}">${esc(life.pop.people[p].first)} ${life.pop.people[p].age}</a>`).join('、');
        return `<div>${homes.length > 1 ? `${H.storey + 1}階 ` : ''}${esc(life.pop.people[H.people[0]].last)}家: ${ppl}</div>`;
      });
      card.innerHTML = `<b>${KIND_NAME[life.pop.homes[homes[0]].kind]}</b> ${homes.length}世帯 ${n}人${rows.join('')}${homes.length > 12 ? `<div>ほか ${homes.length - 12}世帯</div>` : ''}<div class="row"><button class="close">閉じる</button></div>`;
    } else card.innerHTML = '<small>人・車・家をクリックすると、その人や家族のことが分かります</small>';
  };
  card.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.dataset.p) {
      person = Number(t.dataset.p);
      building = -1;
      if (view.lifeView) view.lifeView.selected = person;
    } else if (t.classList.contains('follow')) view.follow = view.follow === person ? -1 : person;
    else if (t.classList.contains('close')) {
      person = building = -1;
      view.follow = -1;
      if (view.lifeView) view.lifeView.selected = -1;
    }
    show();
  });
  view.onPick = (p, b) => {
    [person, building] = [p, b];
    if (view.lifeView) view.lifeView.selected = p;
    if (p < 0 && view.follow >= 0) view.follow = -1;
    show();
  };
  setInterval(show, 300);
  show();
}

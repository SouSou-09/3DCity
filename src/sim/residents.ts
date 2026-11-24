import type { Person } from '../assets/mesh/people';
import { HEADS } from '../assets/tex/people';
import type { BottomId, HeadId, TopId } from '../assets/tex/people';
import { Rng } from '../core/rng';
import { City } from '../gen/city';
import { DistrictType } from '../gen/districts';
import { Building, Buildings } from '../place/buildings';
import { bbox } from '../place/site';

/** What a person looks like, without the pose: the model is built from it when the person comes into view. */
export type Look = Omit<Person, 'pose' | 'label'>;

/** Five traits, each 0–1: curious, orderly, outgoing, kind, calm. */
export type Traits = [number, number, number, number, number];
export const TRAIT_WORDS: [string, string][] = [['保守的', '好奇心旺盛'], ['おおざっぱ', '几帳面'], ['内向的', '社交的'], ['頑固', '親切'], ['心配性', 'おだやか']];

export type Hobby = 'walk' | 'jog' | 'garden' | 'drive' | 'shop' | 'cafe' | 'read' | 'park' | 'tv' | 'game' | 'cook' | 'fish' | 'chat';
export const HOBBY_NAME: Record<Hobby, string> = {
  walk: '散歩', jog: 'ジョギング', garden: '庭いじり', drive: 'ドライブ', shop: '買い物', cafe: '外食・カフェ', read: '読書', park: '公園でのんびり',
  tv: 'テレビ', game: 'ゲーム', cook: '料理', fish: '水辺で過ごす', chat: '近所づきあい',
};

export type PlaceKind =
  | 'shop' | 'food' | 'bank' | 'gas' | 'garage' | 'bigbox' | 'office' | 'hotel' | 'factory' | 'school' | 'university' | 'hospital' | 'clinic'
  | 'fire' | 'police' | 'church' | 'library' | 'hall' | 'post' | 'museum' | 'community';

interface JobSpec {
  label: string;
  /** Kinds of place the work is done at; none for work at home or no work. */
  at: PlaceKind[];
  weight: number;
  /** Hours: [start, end] choices; the end may run past midnight. */
  shifts: [number, number][];
  /** Works on Saturdays and Sundays too, with two other days off. */
  weekend?: boolean;
  tops?: TopId[];
  bottoms?: BottomId[];
  hat?: Look['hat'];
  shoes?: Look['shoes'][];
}
const OFFICE: [number, number][] = [[8.5, 17.5], [9, 18], [9, 17], [8, 17], [10, 19]];
const SUITS: TopId[] = ['suit-navy', 'suit-grey', 'suit-black', 'blazer', 'shirt-white', 'shirt-blue', 'shirt-stripe'];
const SLACKS: BottomId[] = ['slacks-navy', 'slacks-grey', 'slacks-black', 'chinos-khaki'];
const DAY: [number, number][] = [[7, 15.5], [8, 16.5], [6, 14.5]];
const SHOP: [number, number][] = [[9.5, 18], [10, 19], [8, 16], [12, 20.5], [13, 21]];
const ROUND: [number, number][] = [[6, 14], [14, 22], [22, 30], [7, 19]];
export const JOBS = {
  clerk: { label: '会社員 (事務)', at: ['office'], weight: 20, shifts: OFFICE, tops: SUITS, bottoms: SLACKS },
  engineer: { label: 'エンジニア', at: ['office'], weight: 9, shifts: [[9.5, 18.5], [10, 19], [9, 18]], tops: ['shirt-check', 'shirt-denim', 'polo-navy', 'hoodie-grey', 'sweater-green'], bottoms: ['chinos-khaki', 'jeans-dark', 'chinos-olive'] },
  sales: { label: '営業', at: ['office'], weight: 8, shifts: OFFICE, tops: ['suit-navy', 'suit-grey', 'suit-black', 'blazer'], bottoms: ['slacks-navy', 'slacks-grey', 'slacks-black'] },
  accountant: { label: '会計士', at: ['office', 'bank'], weight: 4, shifts: OFFICE, tops: SUITS, bottoms: SLACKS },
  lawyer: { label: '弁護士', at: ['office', 'hall'], weight: 2, shifts: [[8.5, 19], [9, 19.5]], tops: ['suit-navy', 'suit-black', 'suit-grey'], bottoms: ['slacks-navy', 'slacks-black', 'slacks-grey'] },
  designer: { label: 'デザイナー', at: ['office'], weight: 4, shifts: [[10, 19], [9.5, 18.5]], tops: ['sweater-cream', 'jacket-denim', 'shirt-denim', 'tee-black', 'cardigan'], bottoms: ['jeans-black', 'jeans-dark', 'chinos-olive', 'skirt-denim'] },
  manager: { label: '管理職', at: ['office', 'factory', 'bigbox'], weight: 5, shifts: [[8, 18], [8.5, 18.5]], tops: ['suit-black', 'suit-navy', 'suit-grey'], bottoms: ['slacks-black', 'slacks-navy', 'slacks-grey'] },
  banker: { label: '銀行員', at: ['bank'], weight: 2, shifts: [[8.5, 17], [9, 17.5]], tops: SUITS, bottoms: SLACKS },
  hotelier: { label: 'ホテルのフロント係', at: ['hotel'], weight: 2, shifts: ROUND, weekend: true, tops: ['blazer', 'suit-black'], bottoms: ['slacks-black', 'skirt-black'] },
  cleaner: { label: '清掃員', at: ['hotel', 'office', 'hospital', 'school'], weight: 4, shifts: [[6, 14], [15, 23], [5, 13]], weekend: true, tops: ['polo-navy', 'tee-grey', 'apron-green'], bottoms: ['work-navy', 'chinos-brown'] },
  guard: { label: '警備員', at: ['office', 'bank', 'bigbox', 'museum', 'factory'], weight: 3, shifts: ROUND, weekend: true, tops: ['guard'], bottoms: ['slacks-black'], hat: ['cap', 'cap-navy'], shoes: ['leather-black'] },
  shopkeeper: { label: '店主', at: ['shop'], weight: 5, shifts: [[9, 19], [9.5, 19.5], [8, 18]], weekend: true, tops: ['shirt-check', 'cardigan', 'polo-green', 'apron-green', 'shirt-stripe'], bottoms: ['chinos-khaki', 'jeans-dark', 'slacks-grey'] },
  assistant: { label: '店員', at: ['shop', 'bigbox', 'gas'], weight: 12, shifts: SHOP, weekend: true, tops: ['polo-red', 'polo-navy', 'polo-green', 'apron-green'], bottoms: ['chinos-khaki', 'jeans-black', 'slacks-black'] },
  stocker: { label: '品出し・倉庫係', at: ['bigbox', 'factory'], weight: 5, shifts: [[5, 13], [7, 15.5], [14, 22]], weekend: true, tops: ['hivis-yellow', 'hivis-orange', 'tee-grey'], bottoms: ['work-navy', 'work-tan', 'cargo'], shoes: ['boot-tan', 'boot-black'] },
  cook: { label: '調理人', at: ['food'], weight: 6, shifts: [[6, 14.5], [10, 19], [14, 23]], weekend: true, tops: ['apron-white'], bottoms: ['slacks-black', 'chinos-khaki'], shoes: ['sneaker-black'] },
  server: { label: '飲食店の店員', at: ['food'], weight: 8, shifts: [[6.5, 14.5], [11, 19.5], [15, 23]], weekend: true, tops: ['apron-green', 'polo-red', 'shirt-white'], bottoms: ['jeans-black', 'slacks-black', 'skirt-black'], shoes: ['sneaker-black'] },
  mechanic: { label: '自動車整備士', at: ['garage', 'gas'], weight: 3, shifts: [[8, 17], [7.5, 16.5]], tops: ['tee-grey', 'shirt-denim', 'tee-black'], bottoms: ['work-navy', 'work-tan'], shoes: ['boot-black', 'boot-tan'] },
  factory: { label: '工場作業員', at: ['factory'], weight: 12, shifts: [[6, 14.5], [7, 15.5], [14, 22.5], [22, 30]], tops: ['hivis-yellow', 'hivis-orange', 'shirt-denim'], bottoms: ['work-navy', 'work-tan'], hat: ['hard', 'plastic-yellow'], shoes: ['boot-tan', 'boot-black'] },
  forklift: { label: 'フォークリフト運転手', at: ['factory'], weight: 3, shifts: DAY, tops: ['hivis-orange', 'hivis-yellow'], bottoms: ['work-navy', 'cargo'], hat: ['hard', 'plastic-white'], shoes: ['boot-tan'] },
  trucker: { label: 'トラック運転手', at: ['factory', 'bigbox'], weight: 3, shifts: [[5, 14], [6, 15], [20, 29]], tops: ['shirt-check', 'jacket-denim', 'tee-black', 'hoodie-black'], bottoms: ['jeans-blue', 'work-tan', 'cargo'], hat: ['cap', 'cap-red'], shoes: ['boot-tan'] },
  courier: { label: '配達員', at: ['post', 'factory'], weight: 3, shifts: [[7, 15.5], [8, 16.5], [12, 20]], weekend: true, tops: ['courier'], bottoms: ['chinos-brown'], hat: ['cap', 'cap-red'], shoes: ['boot-black'] },
  postal: { label: '郵便局員', at: ['post'], weight: 1, shifts: [[8, 17]], tops: ['shirt-blue', 'polo-navy'], bottoms: ['slacks-navy'] },
  teacher: { label: '教師', at: ['school'], weight: 6, shifts: [[7.5, 16.5], [8, 17]], tops: ['cardigan', 'shirt-check', 'blazer', 'sweater-cream', 'shirt-blue', 'sweater-green'], bottoms: ['chinos-khaki', 'slacks-grey', 'skirt-beige', 'slacks-navy'] },
  professor: { label: '大学教員', at: ['university'], weight: 2, shifts: [[9, 18], [10, 19]], tops: ['blazer', 'cardigan', 'sweater-green', 'shirt-check'], bottoms: ['chinos-khaki', 'slacks-grey', 'chinos-brown'] },
  researcher: { label: '研究員', at: ['university', 'hospital'], weight: 2, shifts: [[9, 19], [10, 20]], tops: ['shirt-check', 'hoodie-grey', 'sweater-cream', 'shirt-denim'], bottoms: ['jeans-dark', 'chinos-olive'] },
  doctor: { label: '医師', at: ['hospital', 'clinic'], weight: 3, shifts: [[8, 18], [7, 19], [19, 31]], weekend: true, tops: ['scrubs-blue'], bottoms: ['scrubs-blue'], shoes: ['sneaker-white'] },
  nurse: { label: '看護師', at: ['hospital', 'clinic'], weight: 6, shifts: [[7, 15.5], [15, 23.5], [23, 31]], weekend: true, tops: ['scrubs-teal'], bottoms: ['scrubs-teal'], shoes: ['sneaker-white'] },
  firefighter: { label: '消防士', at: ['fire'], weight: 2, shifts: [[8, 20], [20, 32]], weekend: true, tops: ['tee-black', 'polo-navy'], bottoms: ['work-navy'], shoes: ['boot-black'] },
  police: { label: '警察官', at: ['police'], weight: 3, shifts: ROUND, weekend: true, tops: ['police'], bottoms: ['police'], hat: ['cap', 'cap-navy'], shoes: ['boot-black'] },
  civil: { label: '公務員', at: ['hall', 'community', 'post'], weight: 3, shifts: [[8.5, 17.25], [8, 17]], tops: SUITS, bottoms: SLACKS },
  librarian: { label: '司書', at: ['library', 'museum'], weight: 1, shifts: [[9, 18], [10, 19]], weekend: true, tops: ['cardigan', 'sweater-cream', 'shirt-check'], bottoms: ['skirt-beige', 'chinos-khaki', 'slacks-grey'] },
  pastor: { label: '牧師', at: ['church'], weight: 0.5, shifts: [[9, 17]], weekend: true, tops: ['suit-black'], bottoms: ['slacks-black'] },
  remote: { label: '在宅ワーカー', at: [], weight: 5, shifts: [[9, 17.5], [10, 18.5]] },
  homemaker: { label: '主婦・主夫', at: [], weight: 0, shifts: [] },
  retired: { label: '退職して年金生活', at: [], weight: 0, shifts: [] },
  seeking: { label: '求職中', at: [], weight: 0, shifts: [] },
  infant: { label: '未就学児', at: [], weight: 0, shifts: [] },
  pupil: { label: '小学生', at: ['school'], weight: 0, shifts: [[8.25, 15]] },
  junior: { label: '中学生', at: ['school'], weight: 0, shifts: [[8.25, 16]] },
  senior: { label: '高校生', at: ['school'], weight: 0, shifts: [[8.25, 16.5]] },
  student: { label: '大学生', at: ['university'], weight: 0, shifts: [[9, 16.5], [10.5, 18], [9, 14.5]] },
} as const satisfies Record<string, JobSpec>;
export type JobId = keyof typeof JOBS;
const WORK_JOBS = (Object.keys(JOBS) as JobId[]).filter((j) => JOBS[j].weight > 0);

export interface Resident {
  id: number;
  home: number;
  first: string;
  last: string;
  sex: 'm' | 'f';
  age: number;
  role: 'head' | 'partner' | 'child' | 'elder' | 'mate';
  job: JobId;
  /** Where the job, the school or the lectures are; -1 for none. */
  work: number;
  /** Hours the work starts and ends, and the days of the week (0 = Monday) it is done. */
  shift: [number, number];
  days: number;
  traits: Traits;
  hobbies: Hobby[];
  /** Holds a licence and may take the household's car. */
  drives: boolean;
  look: Look;
  /** What is worn to work, where that differs. */
  uniform?: Look;
}
export type HomeKind = 'house' | 'duplex' | 'row' | 'flat' | 'tower' | 'over-shop';
export interface Home {
  id: number;
  building: number;
  lot: number;
  kind: HomeKind;
  /** Which dwelling of the building, and its floor. */
  unit: number;
  storey: number;
  /** The door on the map and its height. */
  x: number;
  y: number;
  h: number;
  type: DistrictType;
  people: number[];
  /** 0–1: what the household can spend. */
  wealth: number;
}
export interface Place {
  id: number;
  building: number;
  lot: number;
  kind: PlaceKind;
  x: number;
  y: number;
  h: number;
  /** People it gives work to; pupils and students come on top. */
  jobs: number;
  staff: number[];
}
export interface Population {
  homes: Home[];
  people: Resident[];
  places: Place[];
  /** Homes by building, for looking up who lives where. */
  byBuilding: Map<number, number[]>;
  stats: { homes: Record<HomeKind, number>; jobs: Partial<Record<JobId, number>>; size: number[] };
}

const MALE = ['James', 'John', 'Robert', 'Michael', 'David', 'William', 'Richard', 'Joseph', 'Thomas', 'Daniel', 'Matthew', 'Anthony', 'Mark', 'Steven', 'Paul', 'Andrew', 'Kevin', 'Brian', 'George', 'Edward', 'Jason', 'Ryan', 'Jacob', 'Gary', 'Eric', 'Carlos', 'Luis', 'Miguel', 'Jose', 'Diego', 'Marcus', 'Andre', 'Darnell', 'Tyrone', 'Kenji', 'Hiro', 'Wei', 'Minh', 'Raj', 'Omar', 'Ali', 'Ivan', 'Nikolai', 'Liam', 'Noah', 'Ethan', 'Mason', 'Logan', 'Lucas', 'Henry', 'Oscar', 'Felix', 'Leo', 'Max', 'Sam', 'Ben', 'Frank', 'Walter', 'Harold', 'Arthur'];
const FEMALE = ['Mary', 'Patricia', 'Jennifer', 'Linda', 'Elizabeth', 'Barbara', 'Susan', 'Jessica', 'Sarah', 'Karen', 'Lisa', 'Nancy', 'Sandra', 'Ashley', 'Emily', 'Donna', 'Michelle', 'Carol', 'Amanda', 'Melissa', 'Laura', 'Rebecca', 'Sharon', 'Cynthia', 'Amy', 'Maria', 'Sofia', 'Camila', 'Lucia', 'Elena', 'Aaliyah', 'Imani', 'Jasmine', 'Keisha', 'Yuki', 'Mei', 'Lin', 'Anh', 'Priya', 'Fatima', 'Leila', 'Olga', 'Anna', 'Emma', 'Olivia', 'Ava', 'Mia', 'Chloe', 'Grace', 'Lily', 'Zoe', 'Ruby', 'Alice', 'Clara', 'Nora', 'Hazel', 'Dorothy', 'Helen', 'Ruth', 'Margaret'];
const LAST = ['Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis', 'Rodriguez', 'Martinez', 'Hernandez', 'Lopez', 'Gonzalez', 'Wilson', 'Anderson', 'Thomas', 'Taylor', 'Moore', 'Jackson', 'Martin', 'Lee', 'Perez', 'Thompson', 'White', 'Harris', 'Sanchez', 'Clark', 'Ramirez', 'Lewis', 'Robinson', 'Walker', 'Young', 'Allen', 'King', 'Wright', 'Scott', 'Torres', 'Nguyen', 'Hill', 'Flores', 'Green', 'Adams', 'Nelson', 'Baker', 'Hall', 'Rivera', 'Campbell', 'Mitchell', 'Carter', 'Roberts', 'Kim', 'Park', 'Chen', 'Wang', 'Tanaka', 'Sato', 'Patel', 'Singh', 'Khan', 'Ali', 'Ivanov', 'Kowalski', 'Novak', 'Murphy', 'Kelly', 'Sullivan', 'Cohen', 'Rossi', 'Russo', 'Schmidt', 'Weber', 'Olsen', 'Larsen', 'Dubois', 'Silva', 'Santos', 'Reyes', 'Cruz', 'Morales', 'Ortiz', 'Bennett', 'Brooks', 'Coleman', 'Foster', 'Hughes', 'Price', 'Reed', 'Ward', 'Watson', 'Wood'];

const CASUAL_M: TopId[] = ['tee-white', 'tee-black', 'tee-red', 'tee-grey', 'tee-green', 'polo-navy', 'polo-green', 'shirt-check', 'shirt-denim', 'shirt-stripe', 'hoodie-grey', 'hoodie-black', 'hoodie-maroon', 'sweater-green', 'jacket-leather', 'jacket-denim', 'jacket-track', 'jacket-puffer', 'coat-rain', 'shirt-blue'];
const CASUAL_F: TopId[] = ['tee-white', 'tee-hoops', 'tee-green', 'tee-grey', 'shirt-white', 'shirt-stripe', 'hoodie-grey', 'hoodie-maroon', 'sweater-cream', 'cardigan', 'blazer', 'jacket-denim', 'jacket-puffer', 'coat-camel', 'coat-black', 'dress-floral', 'dress-red', 'dress-green', 'tank-white', 'tank-pink'];
const OLD_M: TopId[] = ['cardigan', 'sweater-green', 'shirt-check', 'polo-green', 'polo-navy', 'shirt-stripe', 'coat-rain'];
const OLD_F: TopId[] = ['cardigan', 'coat-camel', 'sweater-cream', 'dress-floral', 'dress-green', 'shirt-white', 'coat-black'];
const KID: TopId[] = ['tee-yellow', 'tee-red', 'tee-green', 'tee-hoops', 'tee-white', 'hoodie-maroon', 'hoodie-grey', 'jacket-track'];
const PANTS_M: BottomId[] = ['jeans-blue', 'jeans-dark', 'jeans-black', 'chinos-khaki', 'chinos-olive', 'chinos-brown', 'cargo', 'sweat-grey', 'sweat-black', 'shorts-navy', 'shorts-black'];
const PANTS_F: BottomId[] = ['jeans-blue', 'jeans-light', 'jeans-black', 'leggings', 'skirt-denim', 'skirt-black', 'skirt-beige', 'slacks-grey', 'chinos-khaki', 'sweat-grey'];
const PANTS_KID: BottomId[] = ['shorts-navy', 'shorts-red', 'shorts-black', 'jeans-blue', 'jeans-light', 'sweat-grey'];

const of = <T>(r: Rng, list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(r.next() * list.length))];
const HEAD_IDS = Object.keys(HEADS) as HeadId[];

/** A face of the right sex and about the right age, of the family's colouring where there is one. */
function headFor(r: Rng, sex: 'm' | 'f', age: number, tone: number): HeadId {
  const child = age < 13;
  const want = age < 13 ? 0 : Math.min(1, Math.max(0.22, (age - 14) / 62));
  let best: HeadId = HEAD_IDS[0];
  let score = Infinity;
  for (const id of HEAD_IDS) {
    const h = HEADS[id] as { tone: number; sex: string; age: number };
    if (h.sex !== sex || (h.age === 0) !== child) continue;
    const s = Math.abs(h.tone - tone) * 0.22 + Math.abs(h.age - want) + r.next() * 0.2;
    if (s < score) [best, score] = [id, s];
  }
  return best;
}

function heightOf(r: Rng, sex: 'm' | 'f', age: number): number {
  const adult = (sex === 'm' ? 1.77 : 1.64) + (r.next() + r.next() - 1) * 0.09;
  if (age >= 18) return adult - Math.max(0, age - 60) * 0.0012;
  // Children grow from about 0.95 m at three to their full height at eighteen.
  return Math.max(0.95, 0.86 + age * 0.052 + (r.next() - 0.5) * 0.06) * (age > 14 ? 1 : 1) * Math.min(1, adult / 1.74 + 0.02);
}

function casual(r: Rng, sex: 'm' | 'f', age: number, tone: number, wealth: number): Look {
  const head = headFor(r, sex, age, tone);
  const height = Math.min(1.92, heightOf(r, sex, age));
  const girth = age < 16 ? 0.9 + r.next() * 0.14 : 0.9 + Math.pow(r.next(), 1.8) * 0.5 + Math.min(0.08, Math.max(0, age - 30) * 0.003);
  const kid = age < 13;
  const old = age >= 66;
  let top = of(r, kid ? KID : old ? (sex === 'm' ? OLD_M : OLD_F) : sex === 'm' ? CASUAL_M : CASUAL_F);
  if (kid && sex === 'f' && r.next() < 0.3) top = 'dress-floral';
  if (!kid && wealth > 0.75 && r.next() < 0.3) top = sex === 'm' ? of(r, ['blazer', 'shirt-white', 'sweater-green'] as TopId[]) : of(r, ['blazer', 'coat-camel', 'dress-red'] as TopId[]);
  const dress = top.startsWith('dress');
  let bottom: BottomId = dress ? 'leggings' : of(r, kid ? (sex === 'f' && r.next() < 0.35 ? (['skirt-plaid', 'leggings'] as BottomId[]) : PANTS_KID) : sex === 'm' ? PANTS_M : PANTS_F);
  if (old && bottom.startsWith('shorts')) bottom = 'chinos-khaki';
  const shoes: Look['shoes'] = kid ? of(r, ['sneaker-white', 'sneaker-black'] as const) : old ? (sex === 'm' ? 'leather-brown' : 'flat')
    : of(r, sex === 'm' ? (['sneaker-white', 'sneaker-black', 'sneaker-black', 'leather-brown', 'boot-tan', 'boot-black', 'runner'] as const) : (['sneaker-white', 'flat', 'flat', 'sneaker-black', 'boot-black', 'runner'] as const));
  const hat: Look['hat'] | undefined = top === 'jacket-puffer' && r.next() < 0.5 ? ['beanie', 'nylon-black'] : !old && r.next() < (sex === 'm' ? 0.1 : 0.03) ? ['cap', r.next() < 0.5 ? 'cap-navy' : 'cap-red'] : undefined;
  return { sex, height, girth, head, top, bottom, shoes, ...(hat ? { hat } : {}), ...(r.next() < 0.25 && top.startsWith('shirt') ? { tucked: true } : {}), ...(r.next() < 0.3 && (top.startsWith('shirt') || top.startsWith('hoodie')) ? { rolled: true } : {}) };
}

function workLook(r: Rng, base: Look, job: JobId): Look | undefined {
  const spec: JobSpec = JOBS[job];
  if (!spec.tops) return undefined;
  const top = of(r, spec.tops);
  let bottom = of(r, spec.bottoms ?? [base.bottom]);
  if (base.sex === 'm' && bottom.startsWith('skirt')) bottom = 'slacks-black';
  const smart = top.startsWith('suit') || top === 'blazer';
  const shoes = spec.shoes ? of(r, spec.shoes) : smart ? (base.sex === 'm' ? of(r, ['leather-black', 'leather-brown'] as const) : 'flat') : base.shoes === 'runner' ? 'sneaker-black' : base.shoes;
  const { hat: _hat, tucked: _t, rolled: _r, ...rest } = base;
  return { ...rest, top, bottom, shoes, ...(spec.hat ? { hat: spec.hat } : {}), ...(top.startsWith('shirt') ? { tucked: true } : {}) };
}

const HOBBIES: [Hobby, number][] = [['walk', 5], ['jog', 2.5], ['garden', 3], ['drive', 3], ['shop', 4], ['cafe', 4], ['read', 3], ['park', 3], ['tv', 4], ['game', 3], ['cook', 3], ['fish', 1.5], ['chat', 3]];

function familyOf(model: string): string {
  return model.replace(/-\d+$/, '');
}
/** How many households a building holds, what kind of homes they are and how many storeys they are spread over. */
export function dwellings(b: Building): { kind: HomeKind; units: number; storeys: number } | null {
  if (!b.main && !b.model.startsWith('apartment/')) return null;
  const f = familyOf(b.model);
  if (f.startsWith('house/')) return f === 'house/duplex' ? { kind: 'duplex', units: 2, storeys: 1 } : { kind: 'house', units: 1, storeys: 1 };
  const height = bbox(b.model).max[1];
  const area = 4 * b.hx * b.hz;
  const storeys = Math.max(1, Math.floor((height - 1) / 3));
  if (f === 'apartment/rowhouse') return { kind: 'row', units: Math.max(1, Math.round((2 * b.hx) / 6.5)), storeys: 1 };
  if (f === 'apartment/motel') return b.use.startsWith('R') ? { kind: 'flat', units: Math.max(2, Math.round((area * 0.7) / 32)) * storeys, storeys } : null;
  if (f.startsWith('apartment/')) {
    const tower = f === 'apartment/highrise';
    const per = Math.max(1, Math.round((area * (tower ? 0.72 : 0.8)) / (tower ? 88 : f === 'apartment/dingbat' ? 62 : 74)));
    const up = f === 'apartment/dingbat' ? Math.max(1, storeys - 1) : storeys;
    return { kind: tower ? 'tower' : 'flat', units: per * up, storeys: up };
  }
  if (f === 'shop/mixed' && storeys > 1) return { kind: 'over-shop', units: Math.max(1, Math.round((area * 0.75) / 80)) * (storeys - 1), storeys: storeys - 1 };
  return null;
}
const CIVIC: Record<string, PlaceKind> = {
  school: 'school', university: 'university', hospital: 'hospital', clinic: 'clinic', fire: 'fire', police: 'police', church: 'church', library: 'library',
  'city-hall': 'hall', courthouse: 'hall', 'post-office': 'post', museum: 'museum', community: 'community',
};
/** What a building is as somewhere to work or to go, and how many it employs. */
export function placeOf(b: Building): { kind: PlaceKind; jobs: number } | null {
  if (!b.main) return null;
  const f = familyOf(b.model);
  const area = 4 * b.hx * b.hz;
  const storeys = Math.max(1, Math.floor((bbox(b.model).max[1] - 1) / 3.4));
  if (b.civic) {
    const kind = CIVIC[b.civic];
    if (!kind) return null;
    const per = kind === 'hospital' ? 45 : kind === 'school' || kind === 'university' ? 110 : kind === 'church' ? 400 : 90;
    return { kind, jobs: Math.max(2, Math.round((area * Math.min(storeys, 6)) / per)) };
  }
  if (f === 'shop/store') return { kind: 'shop', jobs: Math.max(2, Math.round(area / 70)) };
  if (f === 'shop/mixed') return { kind: 'shop', jobs: Math.max(2, Math.round(area / 80)) };
  if (f === 'shop/fastfood' || f === 'shop/diner') return { kind: 'food', jobs: Math.max(5, Math.round(area / 28)) };
  if (f === 'shop/bank') return { kind: 'bank', jobs: Math.max(4, Math.round(area / 45)) };
  if (f === 'shop/gas') return { kind: 'gas', jobs: 3 };
  if (f === 'shop/garage') return { kind: 'garage', jobs: Math.max(3, Math.round(area / 90)) };
  if (f === 'shop/bigbox') return { kind: 'bigbox', jobs: Math.max(20, Math.round(area / 110)) };
  if (f === 'office/hotel' || (f === 'apartment/motel' && !b.use.startsWith('R'))) return { kind: 'hotel', jobs: Math.max(4, Math.round((area * storeys) / 220)) };
  if (f === 'office/carpark') return null;
  if (f.startsWith('office/')) return { kind: 'office', jobs: Math.max(4, Math.round((area * storeys * 0.8) / 30)) };
  if (f.startsWith('industrial/') && !f.includes('tank') && !f.includes('storage')) return { kind: 'factory', jobs: Math.max(3, Math.round(area / 85)) };
  return null;
}

/** Gives every home in the city a household, and every member of it an age, a job, a nature and a look. */
export function populate(city: City, buildings: Buildings): Population {
  const seed = city.config.seed;
  const lots = city.land.lots;
  const out: Population = { homes: [], people: [], places: [], byBuilding: new Map(), stats: { homes: { house: 0, duplex: 0, row: 0, flat: 0, tower: 0, 'over-shop': 0 }, jobs: {}, size: [0, 0, 0, 0, 0, 0, 0, 0] } };
  const door = (b: Building): [number, number] => [b.x - Math.sin(b.yaw) * (b.hz + 0.4), b.y + Math.cos(b.yaw) * (b.hz + 0.4)];

  // --- Places to work at and to go to. ---
  const byKind = new Map<PlaceKind, Place[]>();
  buildings.list.forEach((b, i) => {
    const p = placeOf(b);
    if (!p) return;
    const [x, y] = door(b);
    const place: Place = { id: out.places.length, building: i, lot: b.lot, kind: p.kind, x, y, h: b.floor, jobs: p.jobs, staff: [] };
    out.places.push(place);
    byKind.set(p.kind, [...(byKind.get(p.kind) ?? []), place]);
  });
  /** A place of one of the kinds: one with room for more staff and not far away, out of a handful tried. */
  const placeFor = (r: Rng, kinds: readonly PlaceKind[], x: number, y: number, near = 1): number => {
    const lists = kinds.map((k) => byKind.get(k) ?? []).filter((l) => l.length);
    if (!lists.length) return -1;
    const total = lists.reduce((a, l) => a + l.length, 0);
    let [best, score] = [-1, Infinity];
    for (let k = 0; k < 7; k++) {
      let n = Math.floor(r.next() * total);
      const list = lists.find((l) => (n -= l.length) < 0) ?? lists[0];
      const p = list[Math.floor(r.next() * list.length)];
      const s = Math.hypot(p.x - x, p.y - y) * near * (0.5 + r.next()) + (p.staff.length >= p.jobs ? 4000 : 0) - Math.min(600, p.jobs * 2);
      if (s < score) [best, score] = [p.id, s];
    }
    return best;
  };
  const nearest = (kind: PlaceKind, x: number, y: number): number => {
    let [best, d] = [-1, Infinity];
    for (const p of byKind.get(kind) ?? []) if (Math.hypot(p.x - x, p.y - y) < d) [best, d] = [p.id, Math.hypot(p.x - x, p.y - y)];
    return best;
  };

  const person = (r: Rng, home: Home, role: Resident['role'], sex: 'm' | 'f', age: number, last: string, tone: number): Resident => {
    const traits = [0, 1, 2, 3, 4].map(() => Math.min(1, Math.max(0, 0.5 + (r.next() + r.next() + r.next() - 1.5) * 0.42))) as Traits;
    const look = casual(r, sex, Math.max(3, age), tone, home.wealth);
    let job: JobId;
    if (age < 6) job = 'infant';
    else if (age < 12) job = 'pupil';
    else if (age < 15) job = 'junior';
    else if (age < 18) job = 'senior';
    else if (age < 23 && r.next() < (home.kind === 'house' ? 0.55 : 0.4) && byKind.has('university')) job = 'student';
    else if (age >= 67 || (age >= 60 && r.next() < 0.3)) job = 'retired';
    else {
      const u = r.next();
      if (role === 'partner' && u < 0.2) job = 'homemaker';
      else if (u < 0.05) job = 'seeking';
      else {
        // Work goes with the household's means: the better-off sit in offices, the others stand in shops and plants.
        const w = (j: JobId): number => {
          const s: JobSpec = JOBS[j];
          const desk = s.at.includes('office') || s.at.includes('bank') || s.at.includes('hall') || s.at.includes('university') || j === 'doctor';
          return s.weight * (desk ? 0.45 + home.wealth * 1.3 : 1.35 - home.wealth * 0.9) * (s.at.length && !s.at.some((k) => byKind.has(k)) ? 0 : 1);
        };
        let v = r.next() * WORK_JOBS.reduce((a, j) => a + w(j), 0);
        job = WORK_JOBS.find((j) => (v -= w(j)) < 0) ?? 'clerk';
      }
    }
    const spec: JobSpec = JOBS[job];
    const work = !spec.at.length ? -1 : job === 'pupil' || job === 'junior' || job === 'senior' ? nearest('school', home.x, home.y) : placeFor(r, spec.at, home.x, home.y, job === 'student' ? 0.2 : 1);
    if (work >= 0 && age >= 18 && job !== 'student') out.places[work].staff.push(out.people.length);
    const base = spec.shifts.length ? of(r, spec.shifts) : ([0, 0] as [number, number]);
    const slip = Math.round((r.next() - 0.5) * 4) / 4;
    // Monday to Friday, or five days out of seven for those who serve the others on their days off.
    let days = 0b0011111;
    if (spec.weekend) {
      const off = Math.floor(r.next() * 7);
      days = 0b1111111 & ~(1 << off) & ~(1 << ((off + 1 + Math.floor(r.next() * 2)) % 7));
    }
    const hobbies: Hobby[] = [];
    for (let k = 0; k < 3 && hobbies.length < (r.next() < 0.5 ? 2 : 3); k++) {
      const bias = (h: Hobby): number => (h === 'chat' ? 0.4 + traits[2] * 1.4 : h === 'jog' ? (age > 65 || age < 12 ? 0.1 : 1) : h === 'garden' ? (home.kind === 'house' || home.kind === 'duplex' ? (age > 40 ? 1.8 : 0.8) : 0) : h === 'drive' ? (age < 18 ? 0 : 1) : h === 'game' ? (age < 30 ? 2 : 0.4) : h === 'walk' ? (age > 55 ? 1.8 : 1) : h === 'tv' ? 1.4 - traits[0] : 1);
      let v = r.next() * HOBBIES.reduce((a, [h, w]) => a + w * bias(h), 0);
      const h = (HOBBIES.find(([h, w]) => (v -= w * bias(h)) < 0) ?? HOBBIES[0])[0];
      if (!hobbies.includes(h)) hobbies.push(h);
    }
    const uniform = work >= 0 || job === 'remote' ? workLook(r, look, job) : undefined;
    const p: Resident = {
      id: out.people.length, home: home.id, first: of(r, sex === 'm' ? MALE : FEMALE), last, sex, age, role, job, work,
      shift: spec.shifts.length ? [base[0] + slip, base[1] + slip] : [0, 0], days: spec.shifts.length ? days : 0, traits, hobbies,
      drives: age >= 17 && age < 88 && r.next() < (age < 21 ? 0.5 : 0.9), look, ...(uniform && job !== 'remote' ? { uniform } : {}),
    };
    out.people.push(p);
    home.people.push(p.id);
    out.stats.jobs[job] = (out.stats.jobs[job] ?? 0) + 1;
    return p;
  };

  // --- A household for each home. ---
  buildings.list.forEach((b, bi) => {
    const d = dwellings(b);
    if (!d) return;
    const lot = lots[b.lot];
    const type = lot.site.type;
    const [x, y] = door(b);
    const rich = type === 'hills' ? 0.8 : type === 'suburb' ? 0.62 : type === 'downtown' ? 0.6 : type === 'midtown' ? 0.55 : type === 'beach' ? 0.55 : type === 'residential' ? 0.48 : type === 'oldtown' ? 0.4 : 0.3;
    const per = d.units / d.storeys;
    for (let u = 0; u < d.units; u++) {
      const r = new Rng((seed * 7919 + bi * 104729 + u * 1299709 + 17) >>> 0);
      r.next();
      const kindRich = d.kind === 'house' ? 0.08 : d.kind === 'tower' ? 0.05 : d.kind === 'over-shop' ? -0.12 : d.kind === 'flat' ? -0.08 : 0;
      const home: Home = {
        id: out.homes.length, building: bi, lot: b.lot, kind: d.kind, unit: u, storey: Math.floor(u / per), x, y, h: b.floor, type, people: [],
        wealth: Math.min(1, Math.max(0, rich + kindRich + (r.next() + r.next() - 1) * 0.3)),
      };
      // A row of houses and the two halves of a pair have their doors side by side along the front.
      if ((d.kind === 'row' || d.kind === 'duplex') && d.units > 1) {
        const off = ((u + 0.5) / d.units - 0.5) * 2 * b.hx;
        home.x += Math.cos(b.yaw) * off;
        home.y += Math.sin(b.yaw) * off;
      }
      out.homes.push(home);
      out.byBuilding.set(bi, [...(out.byBuilding.get(bi) ?? []), home.id]);
      out.stats.homes[d.kind]++;
      const last = of(r, LAST);
      const tone = Math.floor(Math.pow(r.next(), 1.3) * 5);
      const big = d.kind === 'house' || d.kind === 'duplex' || d.kind === 'row';
      // Who lives here: families in the houses, more people on their own and couples in the flats.
      const v = r.next();
      const sx = (): 'm' | 'f' => (r.next() < 0.5 ? 'm' : 'f');
      const other = (s: 'm' | 'f'): 'm' | 'f' => (r.next() < 0.93 ? (s === 'm' ? 'f' : 'm') : s);
      const kids = (n: number, parent: number): void => {
        for (let k = 0; k < n; k++) person(r, home, 'child', sx(), Math.max(0, Math.min(24, Math.round(parent - 22 - r.next() * 14 - k * 2))), last, tone);
      };
      if (v < (big ? 0.46 : 0.2)) {
        // A couple with children.
        const a = Math.round(27 + r.next() * 24);
        const s = sx();
        person(r, home, 'head', s, a, last, tone);
        person(r, home, 'partner', other(s), Math.max(22, Math.round(a + (r.next() - 0.55) * 8)), last, r.next() < 0.8 ? tone : Math.floor(r.next() * 5));
        kids(1 + Math.floor(Math.pow(r.next(), 1.6) * (big ? 3.4 : 2.2)), a);
        if (big && r.next() < 0.09) person(r, home, 'elder', sx(), Math.round(a + 24 + r.next() * 10), last, tone);
      } else if (v < (big ? 0.7 : 0.45)) {
        // A couple, young or with the children grown and gone.
        const a = r.next() < 0.45 ? Math.round(23 + r.next() * 14) : Math.round(52 + r.next() * 32);
        const s = sx();
        person(r, home, 'head', s, a, last, tone);
        person(r, home, 'partner', other(s), Math.max(21, Math.round(a + (r.next() - 0.55) * 9)), last, r.next() < 0.8 ? tone : Math.floor(r.next() * 5));
      } else if (v < (big ? 0.78 : 0.55)) {
        // One parent.
        const a = Math.round(26 + r.next() * 22);
        person(r, home, 'head', r.next() < 0.75 ? 'f' : 'm', a, last, tone);
        kids(1 + Math.floor(r.next() * 2.2), a);
      } else if (v < (big ? 0.82 : 0.66) && d.kind !== 'tower') {
        // People sharing.
        const n = 2 + Math.floor(r.next() * (big ? 2.5 : 1.5));
        for (let k = 0; k < n; k++) person(r, home, k ? 'mate' : 'head', sx(), Math.round(19 + r.next() * 12), k ? of(r, LAST) : last, Math.floor(Math.pow(r.next(), 1.3) * 5));
      } else {
        // Someone on their own: the young in the flats, the old in the houses they raised a family in.
        const old = r.next() < (big ? 0.6 : 0.3);
        person(r, home, 'head', sx(), Math.round(old ? 62 + r.next() * 28 : 20 + r.next() * 38), last, tone);
      }
      out.stats.size[Math.min(7, home.people.length)]++;
    }
  });
  return out;
}

/** The words for someone's nature: the traits that stand out, or an even temper. */
export function natureOf(t: Traits): string[] {
  const words: [number, string][] = [];
  t.forEach((v, i) => {
    if (v > 0.66) words.push([v - 0.5, TRAIT_WORDS[i][1]]);
    else if (v < 0.34) words.push([0.5 - v, TRAIT_WORDS[i][0]]);
  });
  words.sort((a, b) => b[0] - a[0]);
  return words.length ? words.slice(0, 3).map((w) => w[1]) : ['マイペース'];
}

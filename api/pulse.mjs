// Visits to yng.sh and its sister sites, as public/pulse.js reports them.
//   POST               stores the report of a page
//   GET ?since=<ms>    gives the reports from then on to the one reader who can sign the question, 400 at a time
//   GET ?me=1, ?me=0   marks this browser as Luke's own, or takes the mark away. With &back= it goes back to the page of the statistics.
// Kept: what `checked` lets through, the city that Vercel sees, the kind of browser, and a name for the visitor
// that is another one tomorrow. Not kept: the address and the browser string.
import { createHmac, randomBytes, verify } from 'node:crypto';
import { text } from 'node:stream/consumers';
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const READER = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAWt8Ph7Y5gY2NXAMkQPsnx5v6CdmO1pRMTIk1uu3DMG8=
-----END PUBLIC KEY-----`;
const BUCKET = 'yng-visits';
const SITES = new Map([
  ['https://yng.sh', 'yng'],
  ['https://www.yng.sh', 'yng'],
  ['https://vangelis.yng.sh', 'synth'],
  ['https://art.yng.sh', 'art'],
  ['https://bubba.yng.sh', 'bubba'],
]);
// What can happen on a page: ['play', ms since the page was opened, 'Lift Off', 31]
const EVENTS = {
  all: ['go', 'file', 'error'],
  yng: ['play', 'photo'], // seconds
  synth: ['notes', 'song'], // how many, seconds
  art: ['painting', 'heart', 'search', 'walk'], // seconds, -, -, screens of wall
  bubba: ['3d', 'video'], // -, seconds
};
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const MOST_IN = 16 * 1024;
const MOST_OUT = 4_000_000; // Vercel sends no answer over 4.5 MB
const MOST_REPORTS = 400;

const s3 = new S3Client({ region: 'us-east-1' });
const folder = (ms) => new Date(ms).toISOString().slice(0, 10);
const newYork = new Intl.DateTimeFormat('sv', { timeZone: 'America/New_York' }); // 2026-12-26

const number = (value, most, digits = 0) => (Number.isFinite(value) && value >= 0 ? Number(Math.min(value, most).toFixed(digits)) : undefined);
// Without control characters, halves of characters, and marks that turn the direction of a whole line.
const words = (value, most) => (typeof value === 'string' && value.slice(0, most).replace(/[\p{Cc}\p{Cs}\p{Bidi_Control}]+/gu, ' ').trim()) || undefined;
const like = (value, pattern) => (typeof value === 'string' && pattern.test(value) ? value : undefined);
const address = (value, most) => words(value, most)?.split(/[?#]/)[0]; // people leave names and tokens in the query
const bare = (place) => place?.replace(/^www\./, '').replace(/\/$/, '');

/** The report with every field inside its limits and nothing else in it, or null if it makes no sense. */
function checked(body, site) {
  const open = number(body?.open, DAY);
  const needed = {
    v: body?.v === 2 ? 2 : undefined,
    site: body?.site === site ? site : undefined,
    view: like(body?.view, /^[0-9a-f]{16}$/),
    n: number(body?.n, 100_000),
    path: like(address(body?.path, 120), /^\//),
    open,
    used: number(body?.used, open),
    depth: number(body?.depth, 100),
  };
  if (Object.values(needed).includes(undefined)) return null;

  const times = number(body.times, 100_000);
  const speed = {};
  for (const name of ['ttfb', 'fcp', 'lcp', 'inp']) if (body.speed?.[name] < MINUTE) speed[name] = number(body.speed[name], MINUTE);
  if (body.speed?.cls < 10) speed.cls = number(body.speed.cls, 10, 4);
  const parts = Object.entries(Object(body.parts))
    .map(([name, ms]) => [words(name, 40), number(ms, open)])
    .filter(([name, ms]) => name && ms)
    .sort((a, b) => b[1] - a[1]);
  const known = [...EVENTS.all, ...EVENTS[site]];
  const did = (Array.isArray(body.did) ? body.did : [])
    .filter((event) => Array.isArray(event) && known.includes(event[0]))
    .map(([name, ms, what, count]) => {
      const said = words(what, name === 'search' ? 40 : 160);
      return [name, number(ms, open) ?? 0, name === 'go' ? bare(said) : said, number(count, 1_000_000, 1)];
    });
  return {
    ...needed,
    host: bare(like(body.host, /^[\w.-]{1,100}$/)),
    link: bare(like(address(body.link, 200), /^[\w.-]+(\/|$)/)),
    tag: words(body.tag, 40),
    times,
    away: times > 1 ? number(body.away, 10_000) : undefined,
    w: number(body.w, 20_000),
    h: number(body.h, 20_000),
    dpr: number(body.dpr, 10, 2),
    touch: body.touch === true,
    lang: like(body.lang, /^[\w-]{2,35}$/),
    tz: like(body.tz, /^[\w/+-]{1,40}$/),
    parts: Object.fromEntries(parts.slice(0, 12)),
    speed,
    did: did.slice(0, 40),
  };
}

const SYSTEMS = [[/iPhone|iPad|iPod/, 'iOS'], [/Macintosh/, 'macOS'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/CrOS/, 'ChromeOS'], [/Linux/, 'Linux']];
// The first match counts, because nearly every browser also calls itself Chrome or Safari.
const BROWSERS = [
  [/Instagram/, 'Instagram'], [/FBA[NV]/, 'Facebook'], [/LinkedInApp/, 'LinkedIn'], [/Edg/, 'Edge'], [/OP[RT]\//, 'Opera'],
  [/SamsungBrowser/, 'Samsung Internet'], [/DuckDuckGo|Ddg/, 'DuckDuckGo'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari'],
];
const ROBOT = /(?<!cu)bot|crawl|spider|headless|lighthouse|screenshot|https?:/i;

function kindOf(agent, touch) {
  const find = (list) => list.find(([pattern]) => pattern.test(agent))?.[1];
  const iPad = /iPad/.test(agent) || (touch && /Macintosh/.test(agent)); // it calls itself a Mac, but nobody uses a Mac by finger
  const tablet = iPad || /Tablet|Android(?!.*Mobile)/.test(agent);
  return { device: tablet ? 'tablet' : /Mobi/.test(agent) ? 'phone' : 'computer', os: iPad ? 'iOS' : find(SYSTEMS), browser: find(BROWSERS) };
}

function placeOf(headers) {
  const said = (name) => words(decodeURIComponent(headers[`x-vercel-ip-${name}`] ?? ''), 80);
  const degrees = (name) => Math.round(said(name) * 100) / 100; // about a kilometre; JSON makes null of NaN
  return { country: said('country'), region: said('country-region'), city: said('city'), lat: degrees('latitude'), lng: degrees('longitude') };
}

const keys = new Map();
/** The key of a day: random, the same in all instances of this function, deleted by the bucket within two days. After that no name leads back to an address. */
async function keyOf(day) {
  if (!keys.has(day)) {
    const file = { Bucket: BUCKET, Key: `.keys/${day}` }; // stands before all days in the list, so `read` never comes across it
    // The first instance writes it. S3 refuses the others, and they read what the first one wrote.
    await s3.send(new PutObjectCommand({ ...file, Body: randomBytes(32).toString('hex'), IfNoneMatch: '*' })).catch(() => {});
    const { Body } = await s3.send(new GetObjectCommand(file));
    const key = await Body.transformToString();
    if (keys.size > 1) keys.clear(); // today's and yesterday's are enough
    keys.set(day, key);
  }
  return keys.get(day);
}

const isMine = (headers) => /(^|; )pulse=mine(;|$)/.test(headers.cookie);

/** The mark is part of the name: a guest with the same browser at the same address is somebody else than Luke. */
async function nameOf({ headers, socket }, day) {
  return createHmac('sha256', await keyOf(day)).update(`${headers['x-real-ip'] ?? socket.remoteAddress}\n${headers['user-agent']}${isMine(headers) ? '\nmine' : ''}`).digest('hex').slice(0, 16);
}

const cookie = (value, seconds) => `pulse=${value}; Domain=yng.sh; Path=/api/pulse; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`;
const MINE = cookie('mine', 400 * 86_400); // no browser keeps one longer

function answer(response, status, body = '') {
  const plain = typeof body === 'string';
  response.statusCode = status;
  response.setHeader('Content-Type', plain ? 'text/plain; charset=utf-8' : 'application/json');
  response.end(plain ? body : JSON.stringify(body));
}

async function store(request, response) {
  const { headers } = request;
  const site = SITES.get(headers.origin);
  if (!site) return answer(response, 403, 'Only for our own pages');
  if (!/^text\/plain\b/.test(headers['content-type'])) return answer(response, 415, 'text/plain, please');
  const raw = typeof request.body === 'string' ? request.body : await text(request); // Vercel has read it already
  if (Buffer.byteLength(raw) > MOST_IN) return answer(response, 413, 'Too much');
  let body;
  try { body = JSON.parse(raw); } catch { return answer(response, 400, 'No JSON'); }
  const report = checked(body, site);
  if (!report) return answer(response, 400, 'No report');

  const at = Date.now();
  const today = newYork.format(at); // the names change when the days of the statistics do
  // A visit that began before midnight also carries yesterday's name, so that it stays one. Otherwise nothing joins two days.
  const gone = number(body.gone, DAY);
  const before = gone === undefined ? today : newYork.format(at - Math.min(report.open + gone, 35 * MINUTE));
  const agent = headers['user-agent'] ?? '';
  const mine = isMine(headers);
  const robot = (!agent && 'names no browser') || (ROBOT.test(agent) && 'names itself a robot') || (body.robot === true && 'driven by a program') || undefined;
  const kept = {
    ...report, at, ...placeOf(headers), ...kindOf(agent, report.touch), robot, mine,
    who: await nameOf(request, today),
    was: before === today ? undefined : await nameOf(request, before),
  };
  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: `${folder(at)}/${at}-${randomBytes(4).toString('hex')}.json`, Body: JSON.stringify(kept), ContentType: 'application/json' }));
  // Safari keeps a cookie for just a week if it came from another address than the page, and Vercel has several. So only yng.sh itself renews it, right after the page.
  if (mine && site === 'yng' && report.n === 0) response.setHeader('Set-Cookie', MINE);
  return answer(response, 204);
}

async function read(request, response, since, reader) {
  if (!/^\d{1,13}(-[0-9a-f]{8}\.json)?$/.test(since)) return answer(response, 400, 'since=<ms>, or what the last answer named as next');
  const { 'x-stats-time': time, 'x-stats-sign': sign = '' } = request.headers;
  const question = Buffer.from(`GET /api/pulse?since=${since}\n${time}`);
  const fresh = Math.abs(Date.now() - time) <= MINUTE;
  if (!fresh || !verify(null, question, reader, Buffer.from(sign, 'base64'))) return answer(response, 401, 'Not signed, or too late');

  // The names of the files begin with the time, so S3 lists them in order.
  const { Contents = [], IsTruncated } = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, StartAfter: `${folder(Number.parseInt(since, 10))}/${since}`, MaxKeys: MOST_REPORTS }));
  let bytes = 0;
  const files = Contents.filter(({ Size }) => { bytes += Size; return bytes < MOST_OUT; });
  const reports = await Promise.all(files.map(async ({ Key }) => {
    const { Body } = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key }));
    return JSON.parse(await Body.transformToString());
  }));
  const more = IsTruncated || files.length < Contents.length;
  return answer(response, 200, { reports, next: more ? files.at(-1).Key.slice(11) : undefined });
}

export const pulse = (reader) => async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  try {
    const query = new URL(request.url, 'https://yng.sh').searchParams;
    if (request.method === 'POST') return await store(request, response);
    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET, POST');
      return answer(response, 405);
    }
    if (!query.has('me')) return await read(request, response, query.get('since'), reader);
    const mine = query.get('me') === '1';
    response.setHeader('Set-Cookie', mine ? MINE : cookie('', 0));
    const back = query.get('back');
    if (/^http:\/\/[a-z][a-z0-9-]*:\d+\/$/.test(back)) { // a name without a dot is in the own network. It begins with a letter, because a plain number is an address too
      response.setHeader('Location', back);
      return answer(response, 303);
    }
    return answer(response, 200, mine ? 'This browser is yours. Its visits are counted apart.' : 'This browser is like any other again.');
  } catch (error) {
    console.error('[pulse]', error.name, error.message);
    return answer(response, 500, 'That did not work');
  }
};

export default pulse(READER);

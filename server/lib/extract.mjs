// Reads facts out of a listing's own words. Anything the text does not say stays unknown.
import { skillKey } from '../../shared/scoring.mjs';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', bull: '•', hellip: '…', euro: '€', pound: '£' };
export const decode = (s) => String(s).replace(/&(#x?[\da-f]+|\w+);/gi, (m, e) => {
  if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
});
export function htmlToText(html) {
  return decode(String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<(br|\/?(p|div|section|article|ul|ol|h[1-6]|tr|header|footer|main))\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '')
    .replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// [name, pattern]. Short or everyday words need a stricter pattern so "go" or "excel at" is not read as a skill.
const SKILLS = [
  ['Java', /\bjava\b(?!\s*script)/i], ['Spring Boot', /\bspring\s?boot\b/i], ['Spring', /\bspring\b(?!\s?boot)(?=\s*(framework|mvc|cloud|security|data|,|\/|and\b))/i], ['Hibernate', /\bhibernate\b|\bjpa\b/i],
  ['Kotlin', /\bkotlin\b/i], ['Scala', /\bscala\b/i], ['Python', /\bpython\b/i], ['Django', /\bdjango\b/i], ['FastAPI', /\bfastapi\b/i], ['Go', /\bgolang\b|\bGo\b(?=\s*(,|\/|\)|or\b|and\b|programming|services|developer|engineer))/],
  ['Rust', /\bRust\b/], ['C++', /\bC\+\+/i], ['C#', /\bC#|\.NET\b/i], ['Ruby', /\bruby\b/i], ['PHP', /\bphp\b/i], ['JavaScript', /\bjavascript\b/i], ['TypeScript', /\btypescript\b/i],
  ['React', /\breact(\.?js)?\b(?! to\b)/i], ['Angular', /\bangular(js)?\b/i], ['Vue', /\bvue(\.?js)?\b/i], ['Next.js', /\bnext\.js\b/i], ['Node.js', /\bnode(\.?js)\b/i], ['HTML', /\bhtml5?\b/i], ['CSS', /\bcss3?\b/i],
  ['GraphQL', /\bgraphql\b/i], ['REST APIs', /\brest(ful)?[\s-]*(apis?|services?|web)\b/i], ['gRPC', /\bgrpc\b/i], ['Microservices', /\bmicro-?services?\b/i], ['Distributed systems', /\bdistributed systems?\b/i],
  ['SQL', /\bsql\b/i], ['PostgreSQL', /\bpostgres(ql)?\b/i], ['MySQL', /\bmysql\b/i], ['Oracle', /\boracle\b(?=\s*(db|database|sql|\d|,|\/|and\b))/i], ['MongoDB', /\bmongo(db)?\b/i], ['Redis', /\bredis\b/i], ['Cassandra', /\bcassandra\b/i],
  ['Elasticsearch', /\belastic\s?search\b/i], ['Kafka', /\bkafka\b/i], ['RabbitMQ', /\brabbitmq\b/i], ['Spark', /\b(apache |py)spark\b|\bSpark\b(?=\s*(,|\/|and\b|streaming|sql))/i], ['Airflow', /\bairflow\b/i], ['dbt', /\bdbt\b/], ['Snowflake', /\bsnowflake\b/i], ['BigQuery', /\bbigquery\b/i], ['Databricks', /\bdatabricks\b/i],
  ['AWS', /\baws\b|\bamazon web services\b/i], ['Azure', /\bazure\b/i], ['Google Cloud', /\bgcp\b|\bgoogle cloud\b/i], ['Docker', /\bdocker\b/i], ['Kubernetes', /\bkubernetes\b|\bk8s\b/i], ['Terraform', /\bterraform\b/i], ['Ansible', /\bansible\b/i], ['Jenkins', /\bjenkins\b/i],
  ['CI/CD', /\bci\s?\/?\s?cd\b/i], ['Linux', /\blinux\b/i], ['Git', /\bgit\b(?!hub|lab)/i], ['Observability', /\bobservability\b|\bprometheus\b|\bgrafana\b|\bdatadog\b/i], ['Networking', /\btcp\/ip\b|\bcomputer networks?\b|\bnetworking\b(?=\s*(,|protocols|and security|fundamentals))/i],
  ['Security', /\b(application|cloud|information|network|cyber)[\s-]?security\b/i], ['SIEM', /\bsiem\b|\bsplunk\b/i], ['GRC', /\bgrc\b|\biso 27001\b|\bsoc 2\b|\bnist\b/i], ['Machine learning', /\bmachine learning\b/i], ['LLMs', /\bllms?\b|\blarge language models?\b/i], ['PyTorch', /\bpytorch\b/i], ['Pandas', /\bpandas\b/i],
  ['Excel', /\b(microsoft |ms |advanced )excel\b|\bExcel\b(?=\s*(,|\/|\)|\.|and\b|skills|or\b))/], ['Power BI', /\bpower\s?bi\b/i], ['Tableau', /\btableau\b/i], ['Looker', /\blooker\b/i], ['Data modeling', /\bdata model(l)?ing\b/i], ['ETL', /\betl\b|\belt\b/i], ['Statistics', /\bstatistics\b|\bstatistical (analysis|model)/i], ['A/B testing', /\ba\/b test/i],
  ['Stakeholder management', /\bstakeholder (management|engagement|communication)/i], ['Requirements gathering', /\brequirements? (gathering|elicitation|analysis)\b/i], ['Process mapping', /\bprocess (mapping|modell?ing)\b|\bbpmn\b/i], ['Agile', /\bagile\b|\bscrum\b/i], ['Jira', /\bjira\b/i], ['Salesforce', /\bsalesforce\b/i], ['SAP', /\bSAP\b/], ['ServiceNow', /\bservicenow\b/i],
  ['Swift', /\bSwift(UI)?\b/], ['Android', /\bandroid\b/i], ['iOS', /\biOS\b/], ['React Native', /\breact native\b/i], ['Flutter', /\bflutter\b/i], ['Selenium', /\bselenium\b/i], ['JUnit', /\bjunit\b/i], ['Figma', /\bfigma\b/i],
];
const count = (text, re) => (text.match(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)) || []).length;
export const skillsIn = (text) => SKILLS.filter(([, re]) => re.test(text)).map(([name]) => name);

// The five skills the listing leans on most: named in the title, then in the requirements, then most often.
export function topSkills(title, description, n = 5) {
  const at = description.search(/\b(requirements|qualifications|what you('ll)? (bring|need)|you have|must have|who you are|your profile|about you|skills)\b/i);
  const needs = at >= 0 ? description.slice(at, at + 3500) : '';
  return SKILLS.map(([name, re], i) => ({ name, i, w: (re.test(title) ? 8 : 0) + (needs && re.test(needs) ? 4 : 0) + Math.min(4, count(description, re)) }))
    .filter((s) => s.w > 0).sort((a, b) => b.w - a.w || a.i - b.i)
    .filter((s, i, all) => all.findIndex((x) => skillKey(x.name) === skillKey(s.name)) === i)
    .slice(0, n).map((s) => s.name);
}

const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15 };
// The longest minimum the listing asks for, in months. "3-5 years" asks for three.
export function requiredMonths(text) {
  const re = /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen)(?:\s*\(\d+\))?\s*(\+|plus\b|or more\b)?\s*(?:(?:-|–|—|to)\s*\d{1,2}\s*\+?\s*)?(years?|yrs?|months?)\b/gi;
  let best = null;
  for (const m of String(text).matchAll(re)) {
    const before = text.slice(Math.max(0, m.index - 60), m.index), after = text.slice(m.index + m[0].length, m.index + m[0].length + 90).split(/[.\n;]/)[0];
    const asked = /experience|\bexp\b/i.test(after) || (/(minimum|at least|requires?|\b(experience|exp)( (required|needed|level|of))?\s*[:–-]?)\s*(of\s*|minimum\s*)?$/i.test(before.trimEnd()) && !/^\s*(old|ago|contract)/i.test(after));
    if (!asked || /\b(founded|for (the )?(over|more than|past|last)|our|we have)\b[^.\n]*$/i.test(before)) continue;
    const n = NUM[m[1].toLowerCase()] ?? Number(m[1]);
    const months = /month/i.test(m[3]) ? n : n * 12;
    if (months <= 240 && (best == null || months > best)) best = months;
  }
  return best;
}

const VISA = /\bsponsor(ship|ed|ing|s)?\b|\bvisas?\b|\bh-?1b\b|\bwork (authori[sz]ation|permit)\b|\bauthori[sz]ed to work\b|\bright to work\b|\bcitizen(s|ship)?\b|\bgreen card\b|\bpermanent residen/i;
const NO = [
  /\b(not|unable|cannot|can['’]?t|won['’]?t|don['’]?t|doesn['’]?t|no|without|neither|never|ineligible)\b[^.!?\n]{0,90}\b(sponsor|visa support)/i,
  /\bsponsorship\b[^.!?\n]{0,40}\b(not|unavailable|cannot|isn['’]?t)\b/i,
  /\b(must|need to|required to) (be|hold)\b[^.!?\n]{0,30}\b(u\.?\s?s\.?|united states|american|eu|uk|british|canadian|australian)(?![a-z])[^.!?\n]{0,20}\bcitizen/i,
  /\bcitizenship\b[^.!?\n]{0,20}\b(is )?(required|requirement|mandatory)/i, /\b(u\.?\s?s\.?|united states) citizens? only\b/i,
];
const YES = [
  /\b(offers?|provides?|support|can|will|able to|happy to|willing to|available|we)\b[^.!?\n]{0,60}\b(visa )?sponsor(ship|s)?\b/i,
  /\bsponsorship\b[^.!?\n]{0,30}\b(available|offered|provided|possible|considered)\b/i, /\bvisa (support|assistance)\b/i, /\brelocation and visa\b/i,
];
// Equal-opportunity statements, sponsored events and security clearances mention the same words about something else.
const NOT_VISA = /\b(discriminat\w*|without regard|regardless of|equal (employment )?opportunity|protected (class|characteristic|veteran))\b(?![^]*\b(unable to|not|cannot) sponsor)|\b(company|employee|employer)[- ]sponsored\b|\bsponsored (events?|activities|benefits|plans?|401)/i;
const CLEARANCE = /\bsponsor\b[^.!?\n]{0,40}\bclearances?\b/i;
// Only what the listing says. Saying nothing is "unclear", never "no".
export function sponsorship(text) {
  const lines = String(text).split(/(?<=[.!?])\s+(?=[A-Z•“"])|\n+/).map((s) => s.replace(/^[•\-*\s]+/, '').trim()).filter((s) => VISA.test(s) && !NOT_VISA.test(s));
  const no = lines.find((s) => NO.some((re) => re.test(s)) && !(CLEARANCE.test(s) && !/\b(visas?|h-?1b|citizen|work authori[sz]ation)\b/i.test(s)));
  const yes = lines.find((s) => /\b(visa|sponsorship|h-?1b|work permit|immigration|relocation)\b/i.test(s) && !NO.some((re) => re.test(s)) && !/\b(do|will|would) you\b/i.test(s) && YES.some((re) => re.test(s)));
  const cut = (s) => (s && s.length > 320 ? `${s.slice(0, 317)}…` : s || '');
  if (no && yes) return { status: 'unclear', quote: cut(`${yes} … ${no}`) };
  if (no) return { status: 'unavailable', quote: cut(no) };
  if (yes) return { status: 'offered', quote: cut(yes) };
  return { status: 'unclear', quote: cut(lines[0]) };
}

export function workMode(text, location = '') {
  const l = String(location), t = String(text).slice(0, 6000);
  if (/\bhybrid\b/i.test(l)) return 'hybrid';
  if (/\bremote\b/i.test(l)) return 'remote';
  if (/\b(on-?site|in[- ]office)\b/i.test(l)) return 'onsite';
  if (/\bhybrid\b(?! cloud)/i.test(t)) return 'hybrid';
  if (/\b(fully|100%|this is a|work) remote(ly)?\b|\bremote[- ](role|position|first|friendly|eligible)\b/i.test(t) && !/\bnot (a )?remote\b|\bno remote\b/i.test(t)) return 'remote';
  if (/\b(on-?site|in[- ]office|in[- ]person)\b/i.test(t)) return 'onsite';
  return 'unknown';
}
export const looksClosed = (text) => /\b(no longer (accepting|available|open|active)|position (has been|is) (filled|closed)|job (has )?(expired|is closed)|posting (has )?(expired|closed)|this job is not available|vacancy (is )?closed)\b/i.test(text);

export function readListing({ title, description, location = '' }) {
  const s = sponsorship(description);
  return {
    skills: topSkills(title, description), required_months: requiredMonths(description),
    sponsorship: s.status, sponsorship_quote: s.quote, work_mode: workMode(description, location),
  };
}

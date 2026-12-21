// 250 country and territory entries: the 249 ISO 3166-1 codes plus Kosovo (XK).
const CODES = `AF AX AL DZ AS AD AO AI AQ AG AR AM AW AU AT AZ BS BH BD BB BY BE BZ BJ BM BT BO BQ BA BW BV BR IO BN BG BF BI CV KH
CM CA KY CF TD CL CN CX CC CO KM CG CD CK CR CI HR CU CW CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FK FO FJ FI FR GF PF TF GA GM
GE DE GH GI GR GL GD GP GU GT GG GN GW GY HT HM VA HN HK HU IS IN ID IR IQ IE IM IL IT JM JP JE JO KZ KE KI KP KR KW KG LA LV LB
LS LR LY LI LT LU MO MG MW MY MV ML MT MH MQ MR MU YT MX FM MD MC MN ME MS MA MZ MM NA NR NP NL NC NZ NI NE NG NU NF MK MP NO OM
PK PW PS PA PG PY PE PH PN PL PT PR QA RE RO RU RW BL SH KN LC MF PM VC WS SM ST SA SN RS SC SL SG SX SK SI SB SO ZA GS SS ES LK
SD SR SJ SE CH SY TW TJ TZ TH TL TG TK TO TT TN TR TM TC TV UG UA AE GB US UM UY UZ VU VE VN VG VI WF EH YE ZM ZW XK`.split(/\s+/);

export const EU = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE'.split(' '));
const names = new Intl.DisplayNames(['en'], { type: 'region' });
export const COUNTRIES = CODES.map((code) => ({ code, name: names.of(code) })).sort((a, b) => a.name.localeCompare(b.name));
export const countryName = (code) => (code ? COUNTRIES.find((c) => c.code === code)?.name || code : 'Country not stated');
export const isCountry = (code) => CODES.includes(code);

// By name or code. "EU" lists the member countries one by one.
export function searchCountries(query) {
  const q = query.trim().toLowerCase();
  if (!q) return COUNTRIES;
  const eu = q === 'eu' || q === 'european union';
  const alias = ALIASES[q];
  return COUNTRIES.filter((c) => (eu && EU.has(c.code)) || c.code === alias || c.code.toLowerCase() === q || c.name.toLowerCase().includes(q));
}

const ALIASES = {
  usa: 'US', 'u.s.': 'US', 'u.s.a.': 'US', 'united states of america': 'US', america: 'US', uk: 'GB', 'u.k.': 'GB', england: 'GB',
  scotland: 'GB', wales: 'GB', 'northern ireland': 'GB', 'great britain': 'GB', uae: 'AE', holland: 'NL', 'the netherlands': 'NL',
  korea: 'KR', 'republic of korea': 'KR', czechia: 'CZ', 'czech republic': 'CZ', deutschland: 'DE', 'österreich': 'AT', schweiz: 'CH',
  turkey: 'TR', 'hong kong': 'HK', macau: 'MO', russia: 'RU', vietnam: 'VN', 'ivory coast': 'CI', burma: 'MM', palestine: 'PS',
};
const CITIES = {
  US: 'new york|nyc|brooklyn|san francisco|bay area|los angeles|chicago|seattle|austin|boston|dallas|houston|atlanta|denver|miami|philadelphia|phoenix|san diego|san jose|palo alto|mountain view|sunnyvale|menlo park|redwood city|santa clara|cupertino|portland|minneapolis|detroit|charlotte|raleigh|durham|nashville|salt lake city|pittsburgh|columbus|washington d.?c.?|silicon valley|plano|irving|tampa|orlando|st. louis|kansas city|milwaukee|indianapolis|jersey city',
  CA: 'toronto|vancouver|montreal|montréal|ottawa|calgary|edmonton|waterloo|winnipeg|halifax|mississauga|quebec city',
  IN: 'bengaluru|bangalore|hyderabad|mumbai|pune|chennai|new delhi|delhi|gurugram|gurgaon|noida|kolkata|ahmedabad|kochi|thiruvananthapuram|jaipur|vijayawada|visakhapatnam|coimbatore',
  DE: 'berlin|munich|münchen|hamburg|frankfurt|cologne|köln|stuttgart|düsseldorf|dusseldorf|leipzig|karlsruhe|nuremberg|nürnberg|dresden|hannover|heidelberg|bonn|walldorf',
  AU: 'sydney|melbourne|brisbane|perth|adelaide|canberra', GB: 'london|manchester|edinburgh|bristol|birmingham|glasgow|leeds|belfast|cambridge uk|oxford|reading',
  AT: 'vienna|wien|graz|linz|salzburg|innsbruck', CH: 'zurich|zürich|geneva|basel|lausanne|bern', IE: 'dublin|cork|galway|limerick',
  NL: 'amsterdam|rotterdam|utrecht|eindhoven|the hague|den haag|delft', FR: 'paris|lyon|toulouse|nantes|bordeaux|grenoble|sophia antipolis',
  ES: 'madrid|barcelona|valencia|málaga|malaga|seville', PT: 'lisbon|lisboa|porto|braga', IT: 'milan|milano|rome|roma|turin|bologna',
  SE: 'stockholm|gothenburg|göteborg|malmö|malmo', DK: 'copenhagen|aarhus', NO: 'oslo|bergen|trondheim', FI: 'helsinki|espoo|tampere',
  PL: 'warsaw|warszawa|krakow|kraków|wrocław|wroclaw|gdansk|gdańsk|poznan', CZ: 'prague|praha|brno', RO: 'bucharest|cluj|timisoara|iasi',
  HU: 'budapest', GR: 'athens|thessaloniki', BE: 'brussels|antwerp|ghent|leuven', BG: 'sofia', EE: 'tallinn', LV: 'riga', LT: 'vilnius|kaunas',
  LU: 'luxembourg city', SG: 'singapore', AE: 'dubai|abu dhabi|sharjah', JP: 'tokyo|osaka|kyoto|fukuoka|yokohama', KR: 'seoul|busan', IL: 'tel aviv|haifa|jerusalem',
  NZ: 'auckland|wellington|christchurch', BR: 'são paulo|sao paulo|rio de janeiro|florianópolis', MX: 'mexico city|guadalajara|monterrey', AR: 'buenos aires',
  CO: 'bogota|bogotá|medellin|medellín', ZA: 'cape town|johannesburg', SA: 'riyadh|jeddah', QA: 'doha', PH: 'manila', MY: 'kuala lumpur', TH: 'bangkok', ID: 'jakarta',
  VN: 'hanoi|ho chi minh', TW: 'taipei', CN: 'shanghai|beijing|shenzhen|hangzhou', PK: 'karachi|lahore|islamabad', UA: 'kyiv|lviv', RS: 'belgrade|novi sad', TR: 'istanbul|ankara',
};
const US_STATES = 'alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington state|west virginia|wisconsin|wyoming';
const US_ABBR = 'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC';
const CA_ABBR = 'ON|BC|QC|AB|MB|SK|NS|NB|NL|PE';
const word = (alt) => new RegExp(`(?<![\\p{L}])(?:${alt})(?![\\p{L}])`, 'iu');
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const byName = COUNTRIES.filter((c) => c.code !== 'GE').map((c) => [c.code, word(esc(c.name))]); // Georgia is also a US state
const byAlias = Object.entries(ALIASES).map(([a, code]) => [code, word(esc(a))]);
const byCity = Object.entries(CITIES).map(([code, alt]) => [code, word(alt)]);

// Every country a location line touches, for "is this one of my countries?" checks.
export function mentionsCountry(text, code) {
  const s = String(text || '');
  if (countryFromLocation(s) === code) return true;
  return s.split(/[;|/·•]|\bor\b|\band\b|\n/i).some((part) => countryFromLocation(part) === code);
}

// The country a location line names, or null. Two different countries in one line is also null: better unknown than wrong.
export function countryFromLocation(text) {
  const s = String(text || '');
  if (!s.trim()) return null;
  const only = (set) => (set.size === 1 ? [...set][0] : null);
  if (/\bnew mexico\b/i.test(s)) return 'US';
  const named = new Set([...byName, ...byAlias].filter(([, re]) => re.test(s)).map(([code]) => code));
  if (/\bUS\b/.test(s)) named.add('US');
  if (named.size) return only(named);
  const abbr = s.match(new RegExp(`,\\s*(${US_ABBR}|${CA_ABBR})\\b`));
  const cities = new Set(byCity.filter(([, re]) => re.test(s)).map(([code]) => code));
  if (cities.size === 1) return [...cities][0];
  if (abbr && !cities.size) return new RegExp(`^(?:${US_ABBR})$`).test(abbr[1]) ? 'US' : 'CA';
  if (!cities.size && word(US_STATES).test(s)) return 'US';
  return null;
}

// Official starting points. Only links that were opened and checked are listed; every other country shows a gap.
export const OFFICIAL = {
  US: ['Temporary worker visas', 'U.S. Department of State', 'https://travel.state.gov/content/travel/en/us-visas/employment/temporary-worker-visas.html'],
  IN: ['Visa portal', 'Government of India', 'https://indianvisaonline.gov.in/visa/'],
  CA: ['Work permits', 'Government of Canada', 'https://www.canada.ca/en/immigration-refugees-citizenship/services/work-canada/need-permit.html'],
  DE: ['Qualified professionals', 'Make it in Germany', 'https://www.make-it-in-germany.com/en/visa-recognition/visa-types/qualified-professionals'],
  AU: ['Working in Australia', 'Department of Home Affairs', 'https://immi.homeaffairs.gov.au/visas/working-in-australia'],
  AT: ['Types of immigration', 'migration.gv.at', 'https://www.migration.gv.at/en/types-of-immigration/'],
  GB: ['Work visas', 'GOV.UK', 'https://www.gov.uk/browse/visas-immigration/work-visas'],
  SG: ['Passes and permits', 'Ministry of Manpower', 'https://www.mom.gov.sg/passes-and-permits'],
  AE: ['Residence visa for work', 'u.ae', 'https://u.ae/en/information-and-services/visa-and-emirates-id/residence-visas/residence-visa-for-working-in-the-uae'],
  NL: ['Highly skilled migrant', 'IND', 'https://ind.nl/en/residence-permits/work/highly-skilled-migrant'],
  IE: ['Employment permits', 'Department of Enterprise', 'https://enterprise.gov.ie/en/what-we-do/workplace-and-skills/employment-permits/'],
  NZ: ['Visas', 'Immigration New Zealand', 'https://www.immigration.govt.nz/visas/'],
  NO: ['Work immigration', 'UDI', 'https://www.udi.no/en/want-to-apply/work-immigration/'],
};
export const OFFICIAL_CHECKED_ON = '2026-12-21';
const EU_PORTAL = ['EU Immigration Portal', 'European Commission', 'https://home-affairs.ec.europa.eu/policies/migration-and-asylum/eu-immigration-portal_en'];
export function officialSource(code) {
  const direct = OFFICIAL[code];
  const s = direct || (EU.has(code) ? EU_PORTAL : null);
  return s && { label: s[0], publisher: s[1], url: s[2], direct: Boolean(direct) };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePeriod, readHistory, readStage } from '../../server/import-job-ops.mjs';

test('résumé periods', () => {
  assert.deepEqual(parsePeriod('April 2026 -Till Date'), { starts_on: '2026-04-01', ends_on: null, unclear: false });
  assert.deepEqual(parsePeriod('Aug 2024–Apr 2025'), { starts_on: '2024-08-01', ends_on: '2025-04-01', unclear: false });
  assert.equal(parsePeriod('2020 to 2021').unclear, true); assert.equal(parsePeriod('May 2020').unclear, true);
});
test('two résumés become one history, and a disagreement is kept visible', () => {
  const r = (name, items) => ({ name, terms: '["java developer"]', resume: { summary: { content: '<p>Hi</p>' }, sections: { experience: { items }, skills: { items: [{ keywords: ['Java'] }] } } }, jobs: [] });
  const x = (company, position, period, hidden = false) => ({ company, position, period, hidden, description: '<p>Built Java things</p>' });
  const { roles, profiles } = readHistory([r('USA', [x('Acme Inc', 'Developer', 'Jan 2020 - Dec 2021')]), r('Germany', [x('Acme', 'Developer', 'Mar 2020 - Present', true), x('Beta', 'Dev Intern', 'Jan 2021 - May 2021')])]);
  assert.equal(roles.length, 2); assert.match(roles[0].notes[0], /disagree/); assert.equal(roles[0].starts_on, '2020-01-01'); assert.match(roles[1].notes.join(), /Overlaps/);
  assert.equal(roles[1].kind, 'internship'); assert.equal(profiles[1].country, 'DE'); assert.equal(profiles[1].roles.length, 1); assert.deepEqual(roles[0].skills, ['Java']);
});
test('stages', () => {
  const e = (to) => [{ application_id: 1, to_stage: to }];
  assert.equal(readStage({ id: 1, status: 'in_progress' }, e('onsite')), 'interview'); assert.equal(readStage({ id: 1, status: 'in_progress', outcome: 'rejected' }, []), 'closed');
  assert.equal(readStage({ id: 1, status: 'ready' }, []), 'new'); assert.equal(readStage({ id: 1, status: 'applied' }, e('applied')), 'applied');
});

const test = require('node:test');
const assert = require('node:assert/strict');
const { formatCampaignYearLabel, getCurrentCampaignStartYear } = require('./campaignPeriod');

test('campaign year follows the previous Buenos Aires calendar year', () => {
  assert.equal(getCurrentCampaignStartYear(new Date('2026-01-01T00:00:00-03:00')), 2025);
  assert.equal(getCurrentCampaignStartYear(new Date('2026-11-01T00:00:00-03:00')), 2025);
  assert.equal(getCurrentCampaignStartYear(new Date('2027-01-01T00:00:00-03:00')), 2026);
});

test('formats a campaign using its start year', () => {
  assert.equal(formatCampaignYearLabel(2025), '25/26');
  assert.equal(formatCampaignYearLabel(2026), '26/27');
});

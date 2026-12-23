const test = require('node:test');
const assert = require('node:assert/strict');
const { isValidAccessExpiryDate, getAccessDaysRemaining } = require('./accessPeriod');

test('validates calendar dates, including leap years', () => {
    assert.equal(isValidAccessExpiryDate('2024-02-29'), true);
    assert.equal(isValidAccessExpiryDate('2025-02-29'), false);
    assert.equal(isValidAccessExpiryDate('2026-13-01'), false);
});

test('counts remaining calendar days in the Buenos Aires time zone', () => {
    const now = new Date('2026-12-23T18:00:00.000Z');

    assert.equal(getAccessDaysRemaining('2026-12-26', now), 3);
    assert.equal(getAccessDaysRemaining('2026-12-23', now), 0);
    assert.equal(getAccessDaysRemaining(null, now), null);
});

test('keeps access through the selected date and expires on the next local date', () => {
    assert.equal(
        getAccessDaysRemaining('2026-12-23', new Date('2026-12-24T02:00:00.000Z')),
        0
    );
    assert.equal(
        getAccessDaysRemaining('2026-12-23', new Date('2026-12-24T03:00:00.000Z')),
        -1
    );
});

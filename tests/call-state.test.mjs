import test from'node:test';import assert from'node:assert/strict';import{nextCheckIn}from'../packages/call-state.mjs';
test('Busy calls defer to the next Pacific check-in across DST and after-hours',()=>{
 assert.equal(nextCheckIn('2026-11-01T01:00:00Z'),'2026-11-01T02:00:00.000Z');
 assert.equal(nextCheckIn('2026-11-01T03:00:00Z'),'2026-11-02T03:00:00.000Z');
 assert.equal(nextCheckIn('2026-03-08T04:00:00Z'),'2026-03-09T02:00:00.000Z');
});

import { expect, it } from 'vitest';
import { playbackAccess, type Listen } from '../components/mint/alpha/Player';
import { historyRows } from '../components/mint/alpha/PlayerShelf';

const preview: Listen = { id: 'first', releaseId: 'single', recordingId: 'audio', title: 'Tide', kind: 'preview', createdAt: '2026-12-01' };
const other: Listen = { ...preview, id: 'second', releaseId: 'other', recordingId: 'different', createdAt: '2026-12-02' };
const full: Listen = { ...preview, id: 'full', kind: 'full', createdAt: '2026-12-03' };

it('moves a replay to the top immediately and keeps one row when history catches up', () => {
  const replay = { ...preview, id: 'again', createdAt: '2026-12-04' };
  expect(historyRows([other, preview], replay, new Set())).toEqual([replay, other]);
  expect(historyRows([replay, other], replay, new Set())).toEqual([replay, other]);
});

it('upgrades the preview on purchase before the full session reports its first play', () => {
  const owned = new Set(['single:']);
  expect(historyRows([preview], null, owned)).toEqual([{ ...preview, kind: 'full' }]);
  expect(historyRows([preview], full, owned)).toEqual([full]);
});

it('preserves full access to an album recording when a preview of its single arrives', () => {
  const album = { ...full, releaseId: 'album', trackId: 'tide' };
  const recent = { ...preview, id: 'latest', createdAt: '2026-12-04' };
  expect(historyRows([other, album], recent, new Set())).toEqual([{ ...album, createdAt: recent.createdAt }, other]);
});

it('uses an owned album track for a queued single preview of the same audio', () => {
  const single = { releaseId: 'single', trackId: null, recordingId: 'master', fullAccess: 'locked' as const };
  const album = { ...single, releaseId: 'album', trackId: 'track' };
  const different = { ...single, releaseId: 'other', recordingId: 'other-master' };
  const catalog = [single, album, different];
  for (const access of [
    playbackAccess(catalog, new Set(['album:track'])),
    playbackAccess([single, { ...album, fullAccess: 'owned' }, different], new Set()),
  ]) {
    expect(access.unlocked.has('single:')).toBe(true);
    expect(access.unlocked.has('other:')).toBe(false);
    expect(access.alternatives.get('single:')).toEqual({ releaseId: 'album', trackId: 'track' });
    expect(access.alternatives.has('album:track')).toBe(false);
  }
  expect(playbackAccess(catalog, new Set()).unlocked.size).toBe(0);
});

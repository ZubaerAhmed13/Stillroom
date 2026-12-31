import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adjacentItem, buildGallery, canResume, clock, homeRows, moveItem, nearest, reelItems, remoteKey, seekStep, shuffleMedia, swipeStep, freshOrder, isHeavy, needsSmooth } from '../public/gallery.mjs';

const item = (id, title, kind, date, name = title) => ({ id, title, kind, name, created: Date.parse(date) });
const media = [
  item('b', 'Blue gate', 'photo', '2026-10-18T17:00:00Z'),
  item('c', 'City walk', 'video', '2026-10-19T00:15:00Z', 'gate-take.mp4'),
  item('a', 'Afterglow', 'photo', '2026-10-16T18:00:00Z')
];

test('the date grid groups by the viewer’s calendar day and shows newest files first', () => {
  const { sections } = buildGallery(media, { timeZone: 'America/New_York', now: Date.parse('2026-10-20T00:00:00Z') });
  assert.deepEqual(sections.map(section => section.items.map(entry => entry.id)), [['c', 'b'], ['a']]);
  assert.deepEqual(media.map(entry => entry.id), ['b', 'c', 'a']);
  const older = buildGallery(media, { timeZone: 'America/New_York', now: Date.parse('2027-02-01T00:00:00Z') });
  assert.equal(older.sections.length, 1);
});

test('filters find filenames as well as titles and the viewer follows the resulting order', () => {
  const filtered = buildGallery(media, { filter: 'video', query: ' Gate ' });
  assert.deepEqual(filtered.items.map(entry => entry.id), ['c']);
  const alphabetical = buildGallery(media, { sort: 'name' });
  assert.equal(alphabetical.sections.length, 1);
  assert.equal(alphabetical.sections[0].date, null);
  assert.equal(adjacentItem(alphabetical.items, 'a', 1)?.id, 'b');
  assert.equal(adjacentItem(alphabetical.items, 'a', -1), undefined);
  assert.equal(adjacentItem(alphabetical.items, 'missing', 1), undefined);
});

test('a mostly vertical swipe moves one item and sideways movement is ignored', () => {
  assert.equal(swipeStep(-18, -90), 1);
  assert.equal(swipeStep(10, 90), -1);
  assert.equal(swipeStep(-86, 20), 0);
  assert.equal(swipeStep(60, 70), 0);
  assert.equal(swipeStep(18, 0), 0);
});

test('remotes can send standard names, legacy names or brand-specific numbers', () => {
  assert.equal(remoteKey({ key: 'ArrowUp' }), 'up');
  assert.equal(remoteKey({ key: 'Down' }), 'down');
  assert.equal(remoteKey({ key: 'Unidentified', keyCode: 19 }), 'up');
  assert.equal(remoteKey({ key: '', keyCode: 23 }), 'ok');
  assert.equal(remoteKey({ key: 'Unidentified', keyCode: 461 }), 'back');
  assert.equal(remoteKey({ key: 'Unidentified', keyCode: 10009 }), 'back');
  assert.equal(remoteKey({ key: 'MediaPlayPause' }), 'toggle');
  assert.equal(remoteKey({ key: "'", keyCode: 39 }), null);
  assert.equal(remoteKey({ key: 'a', keyCode: 65 }), null);
});

test('arrow presses move to the closest element in that direction', () => {
  const box = (left, top, width = 100, height = 60) => ({ left, top, right: left + width, bottom: top + height });
  const from = box(200, 100);
  const boxes = [box(320, 100), box(440, 100), box(80, 100), box(210, 200), box(600, 180), box(200, 20)];
  assert.equal(nearest(from, boxes, 'right'), 0);
  assert.equal(nearest(from, boxes, 'left'), 2);
  assert.equal(nearest(from, boxes, 'down'), 3);
  assert.equal(nearest(from, boxes, 'up'), 5);
  assert.equal(nearest(from, [box(80, 100)], 'right'), -1);
});

test('home rows show unfinished videos first and separate reels from wide videos', () => {
  const video = (id, changes) => ({ id, title: id, name: id, kind: 'video', created: 1, position: 0, duration: 100, width: 1280, height: 720, ...changes });
  const items = [video('wide'), video('half', { position: 40, watched: 5 }), video('nearly', { position: 96, watched: 9 }),
    video('tall', { width: 720, height: 1280, collectionId: 'c' }), video('unknown', { width: null, height: null, duration: null }), { id: 'p', title: 'p', name: 'p', kind: 'photo', created: 1 }];
  const rows = homeRows({ items, collections: [{ id: 'c', name: 'Trip' }, { id: 'none', name: 'Empty' }] });
  assert.deepEqual(rows.map(row => row.key), ['continue', 'reels', 'new', 'c:c', 'photos']);
  assert.deepEqual(rows[0].items.map(entry => entry.id), ['half']);
  assert.deepEqual(reelItems(items).map(entry => entry.id), ['tall', 'unknown']);
  assert.equal(canResume(video('x', { position: 40, done: true })), false);
});

test('playlist moves, times and skip distances', () => {
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 3, 0), ['d', 'a', 'b', 'c']);
  assert.deepEqual(moveItem(['a', 'b', 'c'], 0, 9), ['b', 'c', 'a']);
  assert.equal(clock(3725.4), '1:02:05');
  assert.equal(clock(NaN), '0:00');
  assert.deepEqual([1, 5, 15, 40].map(seekStep), [10, 20, 30, 60]);
});

test('gallery search finds words in media descriptions', () => {
  const photo = { ...media[0], description: 'Sunset at the Baltic coast.' };
  assert.deepEqual(buildGallery([photo, ...media.slice(1)], { query: 'baltic' }).items.map(entry => entry.id), [photo.id]);
});

test('discovery plays every candidate once and avoids an immediate repeat when reshuffled', () => {
  const queue = shuffleMedia(media, 'b', () => 0.99);
  assert.deepEqual(queue.map(entry => entry.id), ['c', 'b', 'a']);
  assert.deepEqual(media.map(entry => entry.id), ['b', 'c', 'a']);
  assert.deepEqual(shuffleMedia([media[0]], 'b').map(entry => entry.id), ['b']);
});

test('heavy videos are found by picture size or by data rate', () => {
  const shape = (width, height, size, duration, more = {}) => ({ kind: 'video', mime: 'video/mp4', width, height, size, duration, ...more });
  assert.equal(isHeavy(shape(2160, 3840, 56e6, 17)), true);
  assert.equal(isHeavy(shape(2560, 1440, 5e6, 17)), true);
  assert.equal(isHeavy(shape(1920, 1080, 60e6, 20)), true);
  assert.equal(isHeavy(shape(1080, 1920, 12e6, 17)), false);
  assert.equal(isHeavy({ kind: 'image', mime: 'image/jpeg', width: 6000, height: 4000 }), false);
  assert.equal(needsSmooth(shape(2160, 3840, 56e6, 17)), true);
  assert.equal(needsSmooth(shape(2160, 3840, 56e6, 17, { smooth: 5 })), false);
});

test('a random feed uses every video once and keeps recently shown ones for later', () => {
  const items = [...'abcdefghij'].map(id => ({ id }));
  const recent = ['j', 'i', 'h', 'g'];
  for (let round = 0; round < 40; round++) {
    const order = freshOrder(items, recent).map(item => item.id);
    assert.deepEqual([...order].sort(), items.map(item => item.id));
    assert.ok(order.slice(0, 6).every(id => !recent.includes(id)));
    assert.deepEqual(order.slice(8).sort(), ['g', 'h']);
  }
  const starts = new Set(Array.from({ length: 80 }, () => freshOrder(items)[0].id));
  assert.ok(starts.size > 4);
});

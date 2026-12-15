import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultEffect, isInspirationEffect, normalizeInspiration, createInspirationDeck, inspirationGeometry, inspirationOrbits, normalizeInspirationStyle } from '../shared/inspiration.mjs';

function random(seed = 17) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

test('inspiration visits all songs before refilling and changes each random round', () => {
  const songs = Array.from({ length: 500 }, (_, index) => index);
  const original = [...songs];
  const deck = createInspirationDeck(songs, random());
  let previous;
  for (let round = 0; round < 10; round++) {
    const order = [...deck.take(71), ...deck.take(429)];
    assert.deepEqual([...order].sort((a, b) => a - b), songs);
    assert.notDeepEqual(order, songs);
    if (previous) {
      assert.notDeepEqual(order, previous);
      assert.notEqual(order[0], previous.at(-1));
    }
    previous = order;
  }
  assert.deepEqual(songs, original);
});

test('inspiration has bounded refill behavior for empty, single and tiny playlists', () => {
  assert.deepEqual(createInspirationDeck([]).take(30), []);
  assert.deepEqual(createInspirationDeck(['a']).take(9), Array(9).fill('a'));
  const pair = createInspirationDeck(['a', 'b'], random()).take(100);
  assert.ok(pair.every((value, index) => !index || value !== pair[index - 1]));
});

test('identical random permutations cannot freeze a multi-song playlist into one repeating order', () => {
  const deck = createInspirationDeck(['a', 'b', 'c', 'd'], () => .99);
  let previous;
  for (let index = 0; index < 8; index++) {
    const order = deck.take(4);
    if (previous) assert.notDeepEqual(order, previous);
    previous = order;
  }
});

test('style preference accepts only supported styles and defaults safely', () => {
  for (const style of ['horizontal', 'vertical', 'diagonal', 'vortex']) assert.equal(normalizeInspirationStyle(style), style);
  for (const invalid of ['', null, 'spiral', {}, 4]) assert.equal(normalizeInspirationStyle(invalid), 'horizontal');
});

test('conveyor planes cover the viewport at all four corners, including with perspective', () => {
  for (const [width, height] of [[600, 480], [760, 560], [1480, 940], [1920, 1080], [480, 900], [3440, 1440]]) {
    for (const style of ['horizontal', 'vertical', 'diagonal']) {
      const geometry = inspirationGeometry(width, height, style);
      const cross = geometry.vertical ? geometry.planeWidth : geometry.planeHeight;
      let edge = -16;
      for (const row of geometry.rows) {
        assert.ok(Math.abs(row.offset - edge - 16) < .001, 'glow and cover rows share the same geometry');
        edge = row.offset + geometry.coverSize;
      }
      assert.ok(Math.abs(edge - cross) < .001);
      assert.ok(geometry.rows.some(row => row.keyboard));
      const angle = geometry.angle * Math.PI / 180;
      const tilt = geometry.tilt * Math.PI / 180;
      const project = (x, y) => {
        const w = geometry.perspective ? 1 - y * Math.sin(tilt) / geometry.perspective : 1;
        assert.ok(w > 0, 'the plane stays in front of the camera');
        return [(x * Math.cos(angle) - y * Math.cos(tilt) * Math.sin(angle)) / w,
          (x * Math.sin(angle) + y * Math.cos(tilt) * Math.cos(angle)) / w];
      };
      const { planeTop, planeHeight, planeWidth } = geometry;
      const topLeft = project(-planeWidth / 2, planeTop), topRight = project(planeWidth / 2, planeTop);
      const bottomRight = project(planeWidth / 2, planeTop + planeHeight), bottomLeft = project(-planeWidth / 2, planeTop + planeHeight);
      const corners = [topLeft, topRight, bottomRight, bottomLeft];
      for (const x of [-width / 2, width / 2]) {
        for (const y of [-height / 2, height / 2]) {
          assert.ok(corners.every(([ax, ay], index) => {
            const [bx, by] = corners[(index + 1) % corners.length];
            return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= -0.001;
          }), `${style} covers ${x}, ${y}`);
        }
      }
      if (style === 'diagonal') {
        assert.ok(bottomRight[0] - bottomLeft[0] > (topRight[0] - topLeft[0]) * 1.5);
        assert.ok(Math.abs(bottomLeft[1] - topLeft[1] - bottomRight[1] + topRight[1]) > 1,
          'side edges converge in perspective');
        assert.ok(geometry.rows.length * 3 * (Math.ceil(geometry.length / (geometry.coverSize + 16)) + 2) < 600);
      }
    }
  }
});

test('orbit tiles keep clear gaps, cover the corners, and keep rendering bounded', () => {
  for (const [width, height] of [[600, 480], [1480, 940], [1920, 1080]]) {
    const { coverSize, rings } = inspirationOrbits(width, height);
    assert.ok(rings.at(-1).radius >= Math.hypot(width, height) / 2);
    assert.ok(rings.reduce((sum, ring) => sum + ring.count, 0) < 220);
    for (let index = 1; index < rings.length; index++) {
      const ring = rings[index];
      assert.ok(ring.radius - rings[index - 1].radius > coverSize * Math.SQRT2 + 16);
      assert.ok(2 * ring.radius * Math.sin(Math.PI / ring.count) > coverSize * Math.SQRT2);
    }
  }
});

test('custom controls reject invalid effects without dropping settings for other styles', () => {
  const vertical = { ...defaultEffect, speed: 20, reverse: true };
  for (const invalid of [{ speed: 301 }, { angle: -46 }, { interval: 5 }, { brightness: NaN },
    { scale: 100.5 }, { reverse: 1 }, { private: true }]) {
    const diagonal = { ...defaultEffect, ...invalid };
    assert.equal(isInspirationEffect(diagonal), false);
    const saved = normalizeInspiration({ vertical, diagonal, style: 'vertical' });
    assert.deepEqual(saved.vertical, vertical);
    assert.deepEqual(saved.diagonal, defaultEffect);
    assert.notEqual(saved.horizontal, saved.diagonal);
  }
});

test('custom layouts preserve gap, direction and coverage across extreme settings', () => {
  for (const style of ['horizontal', 'vertical', 'diagonal']) {
    for (const angle of [-45, 0, 45]) for (const depth of [0, 100]) {
      for (const scale of [65, 160]) for (const gap of [0, 40]) {
        const effect = { ...defaultEffect, angle, depth, scale, gap, reverse: true, speed: 200 };
        const g = inspirationGeometry(1920, 1080, style, effect);
        const pitch = g.coverSize + gap;
        const cross = g.vertical ? g.planeWidth : g.planeHeight;
        assert.ok(g.rows.at(-1).offset + g.coverSize >= cross - .001);
        assert.ok(g.rows.length * 3 * (Math.ceil(g.length / pitch) + 2) < 900);
        assert.equal(g.rows[0].speed, style === 'diagonal' ? 88 : -52);
        g.rows.forEach(({ offset }, row) => assert.equal(offset, row * pitch));
        if (style === 'diagonal') {
          assert.equal(g.angle, angle);
          assert.equal(g.tilt === 0, depth === 0);
        }
      }
    }
  }
  const small = inspirationOrbits(1000, 700, { ...defaultEffect, scale: 65, gap: 0 });
  const large = inspirationOrbits(1000, 700, { ...defaultEffect, scale: 160, gap: 40 });
  assert.ok(large.coverSize > small.coverSize && large.rings.length < small.rings.length);
});

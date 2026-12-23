import test from 'node:test';
import assert from 'node:assert/strict';
import { wheelTarget, springZoom, anchoredPan } from '../core/motion';

test('wheel normalizes devices, caps extremes, and spring settles without jumping', () => {
  assert.equal(wheelTarget(1, 16), wheelTarget(1, 1, 1));
  assert.equal(wheelTarget(.2, 1000), .2); assert.equal(wheelTarget(2.5, -1000), 2.5);
  const target = wheelTarget(1, -120); let zoom = 1, velocity = 0, done = false;
  const first = springZoom(zoom, velocity, target, 1 / 60); assert(first.zoom > 1 && first.zoom < target);
  for (let i = 0; i < 180; i++) { const next = springZoom(zoom, velocity, target, 1 / 60); ({ zoom, velocity, done } = next); }
  assert(done); assert.equal(zoom, target);
});
test('cursor stays anchored at all intermediate zoom levels', () => {
  const anchor = { x: 225, y: 130 }, model = { x: -73, y: 412 };
  for (const zoom of [.2, .65, 1, 1.7, 2.5]) { const pan = anchoredPan(anchor, model, zoom); assert(Math.abs(model.x * zoom + pan.x - anchor.x) < 1e-10); assert(Math.abs(model.y * zoom + pan.y - anchor.y) < 1e-10); }
});

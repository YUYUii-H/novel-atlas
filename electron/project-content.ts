import { createHash } from 'node:crypto';
import type { Project } from '../core/model';

// Only canvas positions and save metadata may change without invalidating a review.
export function projectContentHash(p: Project) {
  const { positions: _positions, revision: _revision, updatedAt: _updatedAt, ...content } = p;
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

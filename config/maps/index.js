import { range } from './range.js';
import { fragment } from './fragment.js';

export const MAPS = [range, fragment];

export function getMap(id) {
  return MAPS.find((m) => m.id === id) || range;
}

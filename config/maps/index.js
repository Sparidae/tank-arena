import { range } from './range.js';
import { fragment } from './fragment.js';
import { hammond } from './hammond.js';

export const MAPS = [range, hammond, fragment];

export function getMap(id) {
  return MAPS.find((m) => m.id === id) || range;
}

import { closestPointOnShape } from './geometry.js';

// Default arena bots only act on obstacles directly in their path.
export function withBarrierInput(self, action, tick) {
  const b = self.nearbyBarrier;
  if (!b || b.open || b.hp <= 0 || 'interact' in action || 'melee' in action) return action;
  const pt = closestPointOnShape(self.x, self.y, b);
  const dx = pt.x - self.x;
  const dy = pt.y - self.y;
  const ca = Math.cos(self.angle), sa = Math.sin(self.angle);
  const approach = (action.forward || 0) * (ca * dx + sa * dy)
    + (action.strafe || 0) * (ca * dy - sa * dx);
  if (approach <= 0.5 * Math.hypot(dx, dy)) return action;
  // Breaking a linked gate avoids closing its partner on another route.
  if (b.kind === 'door' && !b.link) return tick < b.readyTick ? action : { ...action, interact: true };
  return self.meleeCd > 0 ? action : { ...action, melee: true };
}

import { Vector3 } from 'three';
import type { HandState } from '../input';
import type { Items } from '../items';

export interface FingerGap {
  origin: Vector3;
  axis: Vector3;
  edge: number;
  near: number;
  far: number;
}

/** 視点から両指先に伸ばしたレイを両端とする円錐。指先より奥だけを調べる。 */
export function fingerGap(eye: Vector3, hand: HandState): FingerGap | null {
  const index = new Vector3().subVectors(hand.tipPosition, eye);
  const thumb = new Vector3().subVectors(hand.thumbTip.position, eye);
  const near = Math.max(index.length(), thumb.length());
  const far = 6;
  if (index.lengthSq() === 0 || thumb.lengthSq() === 0 || near >= far) return null;
  index.normalize();
  const axis = new Vector3().addVectors(index, thumb.normalize()).normalize();
  const edge = axis.dot(index);
  if (!(edge > 0 && edge < 0.99995)) return null;
  return { origin: eye, axis, edge, near, far };
}

export function fingerGapTargets(items: Items, { origin, axis, edge, near, far }: FingerGap) {
  const offset = new Vector3();
  return items.all.flatMap((item) => {
    if (items.holdersOf(item).length) return [];
    offset.subVectors(item.object.position, origin);
    const distance = offset.length();
    if (distance <= near || distance > far) return [];
    const alignment = axis.dot(offset) / distance;
    return alignment >= edge ? [{ item, alignment, distance }] : [];
  }).sort((a, b) => b.alignment - a.alignment || a.distance - b.distance).map(({ item }) => item);
}

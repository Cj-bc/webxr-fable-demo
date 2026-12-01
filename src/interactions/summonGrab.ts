import { Vector3 } from 'three';
import type { App, Feature, FrameContext } from '../app';
import type { HandState } from '../input';
import type { Item } from '../items';
import { NearGrab } from './grabMethods';
import { TargetParticles } from './targetParticles';
import { palmTargets } from './palmTargets';

const PULL_ANGLE = 12 * Math.PI / 180;
const PULL_WINDOW = 0.65;

interface LockedTarget {
  item: Item;
  start: Vector3;
  direction: Vector3;
  time: number;
}

/** 親指と中指で狙い、薬指も合わせて対象を確定してから手前に引く。 */
export class SummonGrab extends NearGrab implements Feature {
  readonly name = 'summonGrab';
  private readonly summoned = new Set<HandState>();
  private readonly candidates = new Map<HandState, Item>();
  private readonly lockedTargets = new Map<HandState, LockedTarget>();
  private readonly flights = new Map<Item, HandState>();
  private readonly highlights = new Map<HandState, TargetParticles>();
  private readonly destination = new Vector3();

  constructor(private readonly app: App) {
    super();
  }

  update(ctx: FrameContext): void {
    const active = this.app.grabs.method === this;
    for (const hand of this.app.input.hands) {
      const [, middle, ring] = hand.fingertips;
      const thumb = hand.thumbTip;
      const tracking = hand.tracked && hand.isHand && hand.fingertipsTracked;
      const pinchingMiddle = tracking
        && thumb.position.distanceTo(middle.position) <= thumb.radius + middle.radius + 0.012;
      if (tracking && !pinchingMiddle) this.summoned.delete(hand);
      const canAim = active && pinchingMiddle && !this.summoned.has(hand)
        && !hand.selecting && !hand.squeezing && this.app.items.heldBy(hand).length === 0
        && ![...this.flights.values()].includes(hand);
      if (!canAim) {
        this.candidates.delete(hand);
        this.lockedTargets.delete(hand);
        this.show(hand, ctx.time);
        continue;
      }

      const pinchingRing = thumb.position.distanceTo(ring.position) <= thumb.radius + ring.radius + 0.012;
      const available = (item: Item) => !this.flights.has(item) && !this.app.items.holdersOf(item).length;
      if (!pinchingRing) {
        this.lockedTargets.delete(hand);
        const item = palmTargets(this.app.items, hand).find(available);
        if (item) this.candidates.set(hand, item);
        else this.candidates.delete(hand);
        this.show(hand, ctx.time, item);
        continue;
      }

      const locked = this.lockedTargets.get(hand);
      if (!locked) {
        const item = this.candidates.get(hand);
        this.candidates.delete(hand);
        if (item && this.app.items.all.includes(item) && available(item)) {
          this.lockedTargets.set(hand, {
            item,
            start: hand.grabPosition.clone(),
            direction: hand.palmNormal.clone(),
            time: ctx.time,
          });
          this.show(hand, ctx.time, item);
        } else this.show(hand, ctx.time);
        continue;
      }
      if (!this.app.items.all.includes(locked.item) || !available(locked.item)) {
        this.lockedTargets.delete(hand);
        this.show(hand, ctx.time);
        continue;
      }

      if (ctx.time - locked.time >= PULL_WINDOW) {
        locked.start.copy(hand.grabPosition);
        locked.direction.copy(hand.palmNormal);
        locked.time = ctx.time;
      } else {
        const travel = this.destination.subVectors(hand.grabPosition, locked.start);
        if (locked.direction.angleTo(hand.palmNormal) < PULL_ANGLE
            && travel.dot(locked.direction) < -0.11 && travel.length() < 0.28) {
          this.flights.set(locked.item, hand);
          this.summoned.add(hand);
          this.lockedTargets.delete(hand);
          this.show(hand, ctx.time);
          continue;
        }
      }
      this.show(hand, ctx.time, locked.item);
    }
    for (const [item, hand] of this.flights) {
      if (!active || !hand.tracked || !this.app.items.all.includes(item) || this.app.items.holdersOf(item).length) {
        this.flights.delete(item);
        continue;
      }
      this.destination.copy(hand.grabPosition).addScaledVector(hand.palmNormal, 0.065);
      const step = this.destination.sub(item.object.position);
      const distance = step.length();
      if (distance <= 2.8 * ctx.dt) this.flights.delete(item);
      step.clampLength(0, 2.8 * ctx.dt).add(item.object.position);
      item.setPose(step, item.object.quaternion);
    }
  }

  private show(hand: HandState, time: number, item?: Item): void {
    let effect = this.highlights.get(hand);
    if (!effect && item) {
      effect = new TargetParticles(this.app.scene, 0x74dfff);
      this.highlights.set(hand, effect);
    }
    if (item) effect?.update(item.object, time, hand.grabPosition);
    else effect?.hide();
  }

  end(): void {
    this.candidates.clear();
    this.lockedTargets.clear();
    this.summoned.clear();
    this.flights.clear();
    for (const effect of this.highlights.values()) effect.dispose();
    this.highlights.clear();
  }
}

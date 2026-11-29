import { Vector3 } from 'three';
import type { App, Feature, FrameContext } from '../app';
import type { HandState } from '../input';
import type { Item } from '../items';
import { NearGrab } from './grabMethods';
import { TargetParticles } from './targetParticles';
import { palmTargets } from './palmTargets';

const FLICK_WINDOW = 0.18;
const FLICK_ANGLE = 12 * Math.PI / 180;
const PULL_WINDOW = 0.65;

interface Aim {
  item: Item;
  start: Vector3;
  direction: Vector3;
  time: number;
  flickDirection: Vector3;
  flickTime: number;
  pullAfter: number;
}

/** 親指と中指でつまんだまま、手のひらを向けて手前に引くと、物が手元まで来る。 */
export class SummonGrab extends NearGrab implements Feature {
  readonly name = 'summonGrab';
  private readonly summoned = new Set<HandState>();
  private readonly aims = new Map<HandState, Aim>();
  private readonly flights = new Map<Item, HandState>();
  private readonly highlights = new Map<HandState, TargetParticles>();
  private readonly destination = new Vector3();

  constructor(private readonly app: App) {
    super();
  }

  update(ctx: FrameContext): void {
    const active = this.app.grabs.method === this;
    for (const hand of this.app.input.hands) {
      const middle = hand.fingertips[1];
      const contactDistance = hand.thumbTip.radius + middle.radius + 0.012;
      const pinchingMiddle = hand.tracked && hand.isHand && hand.fingertipsTracked
        && hand.thumbTip.position.distanceTo(middle.position) <= contactDistance;
      if (!pinchingMiddle) this.summoned.delete(hand);
      const canAim = active && pinchingMiddle && !this.summoned.has(hand)
        && !hand.selecting && !hand.squeezing && this.app.items.heldBy(hand).length === 0
        && ![...this.flights.values()].includes(hand);
      if (!canAim) {
        this.aims.delete(hand);
        this.show(hand, ctx.time);
        continue;
      }
      const aim = this.aims.get(hand);
      const available = (item: Item) => !this.flights.has(item) && !this.app.items.holdersOf(item).length;
      if (!aim || !this.app.items.all.includes(aim.item) || !available(aim.item)) {
        const item = palmTargets(this.app.items, hand).find(available);
        if (item) {
          this.aims.set(hand, {
            item, start: hand.grabPosition.clone(), direction: hand.palmNormal.clone(), time: ctx.time,
            flickDirection: hand.palmNormal.clone(), flickTime: ctx.time, pullAfter: ctx.time,
          });
        } else this.aims.delete(hand);
        this.show(hand, ctx.time, item);
        continue;
      }

      const flickElapsed = ctx.time - aim.flickTime;
      if (flickElapsed <= FLICK_WINDOW && aim.flickDirection.angleTo(hand.palmNormal) >= FLICK_ANGLE) {
        const next = palmTargets(this.app.items, hand).find((item) => item !== aim.item && available(item));
        if (next) aim.item = next;
        aim.flickDirection.copy(hand.palmNormal);
        aim.flickTime = ctx.time;
        aim.pullAfter = ctx.time + FLICK_WINDOW;
        aim.start.copy(hand.grabPosition);
        aim.direction.copy(hand.palmNormal);
        aim.time = ctx.time;
        this.show(hand, ctx.time, aim.item);
        continue;
      }
      if (flickElapsed >= FLICK_WINDOW) {
        aim.flickDirection.copy(hand.palmNormal);
        aim.flickTime = ctx.time;
      }

      if (ctx.time < aim.pullAfter || ctx.time - aim.time >= PULL_WINDOW) {
        aim.start.copy(hand.grabPosition);
        aim.direction.copy(hand.palmNormal);
        aim.time = ctx.time;
      } else {
        const travel = this.destination.subVectors(hand.grabPosition, aim.start);
        if (aim.direction.angleTo(hand.palmNormal) < FLICK_ANGLE
            && travel.dot(aim.direction) < -0.11 && travel.length() < 0.28) {
          this.flights.set(aim.item, hand);
          this.summoned.add(hand);
          this.aims.delete(hand);
          this.show(hand, ctx.time);
          continue;
        }
      }
      this.show(hand, ctx.time, aim.item);
    }
    for (const [item, hand] of this.flights) {
      if (!hand.tracked || !this.app.items.all.includes(item) || this.app.items.holdersOf(item).length) {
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
    this.aims.clear();
    this.summoned.clear();
    this.flights.clear();
    for (const effect of this.highlights.values()) effect.dispose();
    this.highlights.clear();
  }
}

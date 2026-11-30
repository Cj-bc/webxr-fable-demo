import { assert, assertEquals } from 'jsr:@std/assert';
import { Object3D, Vector3 } from 'three';
import type { HandState } from '../src/input.ts';
import type { Item, Items } from '../src/items.ts';
import { fingerGap, fingerGapTargets } from '../src/interactions/fingerGapTargets.ts';

Deno.test('指先の間を狙うと、指先より奥の円錐内にある物だけが候補に入る', () => {
  const eye = new Vector3();
  const hand = {
    tipPosition: new Vector3(0.05, 0, -0.5),
    thumbTip: { position: new Vector3(-0.05, 0, -0.5) },
  } as HandState;
  const gap = fingerGap(eye, hand);
  assert(gap);
  assert(gap.edge < 1);

  function itemAt(x: number, z: number): Item {
    const object = new Object3D();
    object.position.set(x, 0, z);
    return { object } as Item;
  }

  const centered = itemAt(0, -2);
  const within = itemAt(0.12, -2);
  const held = itemAt(0, -1);
  const items = {
    all: [within, itemAt(0.5, -2), itemAt(0, -0.3), itemAt(0, -6.1), held, centered],
    holdersOf: (item: Item) => item === held ? [hand] : [],
  } as unknown as Items;

  assertEquals(fingerGapTargets(items, gap), [centered, within]);
});

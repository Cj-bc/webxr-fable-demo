import { BoxHelper, MathUtils, Vector3 } from 'three';
import type { App, Feature, FrameContext } from '../app';
import type { HandState } from '../input';
import type { Item } from '../items';
import { fingerGap, fingerGapTargets } from '../interactions/fingerGapTargets';
import { TargetParticles } from '../interactions/targetParticles';
import { CanvasPanel, useMenuDepth } from '../ui/canvasPanel';
import { FingerGapVolume } from '../ui/fingerGapVolume';
import type { PointerEvent, PointerQuery, PointerTarget } from '../ui/pointers';

const MAX_CANDIDATES = 7;
const LABELS = { ball: 'ボール', block: 'ブロック', photo: '写真', stroke: '線' };
const PANEL_WIDTH = 0.22;
const PANEL_HEIGHT = 0.29;
const PIXELS_PER_METER = 2000;
const SLIDER_WIDTH = 52;
const SLIDER_MARGIN = 24;
const DRAG_STEP = PIXELS_PER_METER * 0.035;

export class PalmCandidates implements Feature, PointerTarget {
  readonly name = 'palmCandidates';
  enabled = false;
  private volume: FingerGapVolume | null = null;
  private panel: CanvasPanel | null = null;
  private aimHand: HandState | null = null;
  private candidates: Item[] = [];
  private focusedIndex = 0;
  private drag: { id: string; anchorY: number; y: number; index: number } | null = null;
  private highlight: BoxHelper | null = null;
  private readonly effects: TargetParticles[] = [];
  private readonly forward = new Vector3();
  private readonly viewRight = new Vector3();

  get selected(): Item | null {
    return this.candidates[this.focusedIndex] ?? null;
  }

  constructor(private readonly app: App) {
    app.pointers.register(this);
    app.menu.addSuppressor(() => this.panel?.mesh.visible ?? false);
    app.menu.addToggle('物の候補を手元に表示', () => this.enabled, (enabled) => {
      this.enabled = enabled;
      if (!enabled) this.clear();
    });
  }

  update(ctx: FrameContext): void {
    if (!this.enabled) return;
    const { left, right } = this.app.input;
    this.forward.set(0, 0, -1).applyQuaternion(ctx.headQuaternion);
    const current = this.aimHand ?? left;
    const other = current === left ? right : left;
    const currentGap = this.aimGap(ctx, current);
    const interacting = current.tracked && other.tracked && this.panel?.mesh.visible
      && (this.drag !== null || (currentGap !== null && this.sliderPoint(other.tipPosition, false) !== null));
    const hand = currentGap || interacting ? current : other;
    const gap = hand === current ? currentGap : this.aimGap(ctx, other);

    if (hand !== this.aimHand) {
      this.clearPanel();
      this.aimHand = hand;
    }
    if (!interacting) {
      if (!gap) {
        this.clear();
        return;
      }
      if (!this.volume) {
        this.volume = new FingerGapVolume();
        this.app.scene.add(this.volume);
      }
      this.volume.update(gap);
      this.updateCandidates(fingerGapTargets(this.app.items, gap));
      if (this.candidates.length) this.positionPanel(ctx, hand);
    } else {
      this.updateCandidates(this.candidates.filter((item) =>
        this.app.items.all.includes(item) && this.app.items.holdersOf(item).length === 0));
    }

    const visible = this.visibleCandidates();
    for (const [index, item] of visible.entries()) {
      const effect = this.effects[index] ??= new TargetParticles(this.app.scene, 0xffd275);
      effect.update(item.object, ctx.time);
    }
    for (const effect of this.effects.slice(visible.length)) effect.hide();
    this.showSelection();
  }

  private aimGap(ctx: FrameContext, hand: HandState) {
    const aiming = hand.tracked && hand.isHand && !hand.selecting && !hand.squeezing
      && hand.fingerExtension > 0.8 && this.forward.dot(hand.palmNormal) > 0.55;
    return aiming ? fingerGap(ctx.headPosition, hand) : null;
  }

  hitTest(query: PointerQuery, hand: HandState) {
    if (query.kind !== 'poke' || !this.aimHand || hand === this.aimHand) return null;
    const point = this.sliderPoint(query.position, this.drag !== null);
    return point && { distance: point.distance, panelPoint: point };
  }

  onPointer(event: PointerEvent): void {
    if (event.kind === 'cancel' || event.kind === 'up') {
      if (this.drag?.id === event.id) {
        this.drag = null;
        this.redraw();
      }
      return;
    }
    const point = event.hit?.panelPoint;
    if (!point) return;
    if (event.kind === 'down') {
      this.drag = { id: event.id, anchorY: point.y, y: point.y, index: this.focusedIndex };
      this.redraw();
    } else if (this.drag?.id === event.id && this.drag.y !== point.y) {
      this.drag.y = point.y;
      const steps = Math.round((this.drag.anchorY - point.y) / DRAG_STEP);
      const next = MathUtils.euclideanModulo(this.drag.index + steps, this.candidates.length);
      if (next !== this.focusedIndex) {
        this.focusedIndex = next;
        event.hand.pulse(0.2, 15);
        this.showSelection();
      }
      this.redraw();
    }
  }

  private sliderPoint(position: Vector3, dragging: boolean) {
    const panel = this.panel;
    if (!panel?.mesh.visible || this.candidates.length < 2) return null;
    const point = panel.project(position, dragging);
    if (!point || Math.abs(point.distance) >= 0.07) return null;
    return dragging || (Math.abs(point.x - this.sliderX(panel)) <= SLIDER_WIDTH / 2
      && point.y >= SLIDER_MARGIN && point.y <= panel.canvas.height - SLIDER_MARGIN)
      ? point : null;
  }

  private sliderX(panel: CanvasPanel): number {
    const inset = SLIDER_MARGIN + SLIDER_WIDTH / 2;
    return this.aimHand?.handedness === 'right' ? inset : panel.canvas.width - inset;
  }

  private updateCandidates(next: Item[]): void {
    if (next.length === this.candidates.length && next.every((item, i) => item === this.candidates[i])) return;
    const selected = this.selected;
    this.candidates = next;
    this.focusedIndex = Math.max(0, selected ? next.indexOf(selected) : 0);
    if (this.drag) this.app.pointers.cancel(this.drag.id);
    if (!next.length) this.clearPanel();
    else this.redraw();
  }

  private visibleCandidates(): Item[] {
    const count = Math.min(this.candidates.length, MAX_CANDIDATES);
    const first = this.focusedIndex - Math.floor(count / 2);
    return Array.from({ length: count }, (_, index) =>
      this.candidates[MathUtils.euclideanModulo(first + index, this.candidates.length)]);
  }

  private positionPanel(ctx: FrameContext, hand: HandState): void {
    if (!this.panel) {
      this.panel = new CanvasPanel(PANEL_WIDTH, PANEL_HEIGHT, PIXELS_PER_METER);
      this.panel.mesh.visible = false;
      useMenuDepth(this.panel.mesh.material);
      this.app.scene.add(this.panel.mesh);
    }
    const panel = this.panel;
    const side = hand.handedness === 'left' ? 1 : -1;
    this.viewRight.set(1, 0, 0).applyQuaternion(ctx.headQuaternion);
    panel.mesh.position.copy(hand.grabPosition)
      .addScaledVector(this.forward, 0.035)
      .addScaledVector(this.viewRight, side * (PANEL_WIDTH / 2 + 0.055));
    panel.mesh.lookAt(ctx.headPosition);
    panel.mesh.updateMatrixWorld();
    if (!panel.mesh.visible) {
      panel.mesh.visible = true;
      this.redraw();
    }
  }

  private redraw(): void {
    const panel = this.panel;
    if (!panel?.mesh.visible) return;
    const { context, canvas } = panel;
    const mirrored = this.aimHand?.handedness === 'right';
    const side = mirrored ? -1 : 1;
    const candidates = this.visibleCandidates();
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.font = '30px sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';

    for (const [index, item] of candidates.entries()) {
      const angle = (index - Math.floor(candidates.length / 2)) * 0.15;
      const x = 174 - (1 - Math.cos(angle)) * 480;
      const y = canvas.height / 2 + Math.sin(angle) * 480;
      context.save();
      context.translate(mirrored ? canvas.width - x : x, y);
      context.rotate(side * angle);
      context.fillStyle = item === this.selected ? '#245b79' : '#142131';
      context.beginPath();
      context.roundRect(-118, -26, 236, 52, 9);
      context.fill();
      if (item === this.selected) {
        context.strokeStyle = '#ffd275';
        context.lineWidth = 3;
        context.stroke();
      }
      context.fillStyle = '#ffffff';
      context.fillText(LABELS[item.kind], 0, 0);
      context.restore();
    }
    if (this.candidates.length > 1) {
      const x = this.sliderX(panel);
      const y = MathUtils.clamp(this.drag?.y ?? canvas.height / 2,
        SLIDER_MARGIN + 28, canvas.height - SLIDER_MARGIN - 28);
      context.fillStyle = 'rgba(167, 199, 211, 0.42)';
      context.beginPath();
      context.roundRect(x - 8, SLIDER_MARGIN, 16, canvas.height - SLIDER_MARGIN * 2, 8);
      context.fill();
      context.fillStyle = this.drag ? '#ffd275' : '#d9efff';
      context.beginPath();
      context.roundRect(x - 14, y - 28, 28, 56, 12);
      context.fill();
    }
    panel.markDirty();
  }

  private showSelection(): void {
    const item = this.selected;
    if (!this.highlight && item) {
      this.highlight = new BoxHelper(item.object, 0xffd275);
      this.app.scene.add(this.highlight);
    }
    if (!this.highlight) return;
    this.highlight.visible = !!item;
    if (item) this.highlight.setFromObject(item.object);
  }

  private clearPanel(): void {
    if (this.panel) this.panel.mesh.visible = false;
    if (this.drag) this.app.pointers.cancel(this.drag.id);
    this.drag = null;
    this.candidates = [];
    this.focusedIndex = 0;
    for (const effect of this.effects) effect.hide();
  }

  private clear(): void {
    if (this.volume) this.volume.visible = false;
    this.clearPanel();
    this.aimHand = null;
    this.showSelection();
  }

  end(): void {
    this.clear();
    this.volume?.dispose();
    this.volume = null;
    if (this.panel) {
      this.panel.mesh.removeFromParent();
      this.panel.mesh.geometry.dispose();
      this.panel.mesh.material.dispose();
      this.panel.texture.dispose();
      this.panel = null;
    }
    this.highlight?.removeFromParent();
    this.highlight?.dispose();
    this.highlight = null;
    for (const effect of this.effects) effect.dispose();
    this.effects.length = 0;
  }
}

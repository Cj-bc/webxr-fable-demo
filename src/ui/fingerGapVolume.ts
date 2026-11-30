import { DoubleSide, LatheGeometry, Mesh, MeshBasicMaterial, Vector2, Vector3 } from 'three';
import type { FingerGap } from '../interactions/fingerGapTargets';

const AXIS = new Vector3(0, 1, 0);
const CAP_SEGMENTS = 8;
const RADIAL_SEGMENTS = 48;

export class FingerGapVolume extends Mesh<LatheGeometry, MeshBasicMaterial> {
  private readonly profile: readonly Vector2[];

  constructor() {
    // 円錐の両端を視点から等距離の球面で閉じる。x は開き角の割合、y はどちらの端かを表す。
    const profile: Vector2[] = [];
    for (let i = 0; i <= CAP_SEGMENTS; i++) profile.push(new Vector2(i / CAP_SEGMENTS, 0));
    for (let i = CAP_SEGMENTS; i >= 0; i--) profile.push(new Vector2(i / CAP_SEGMENTS, 1));
    super(new LatheGeometry(profile, RADIAL_SEGMENTS), new MeshBasicMaterial({
      color: 0xffd275,
      opacity: 0.2,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      forceSinglePass: true,
    }));
    this.profile = profile;
    this.frustumCulled = false;
  }

  update({ origin, axis, edge, near, far }: FingerGap): void {
    const position = this.geometry.attributes.position;
    const opening = Math.acos(edge);
    for (const [ring, point] of this.profile.entries()) {
      const distance = point.y === 0 ? near : far;
      const angle = opening * point.x;
      const radius = distance * Math.sin(angle);
      const height = distance * Math.cos(angle);
      for (let segment = 0; segment <= RADIAL_SEGMENTS; segment++) {
        const azimuth = (segment / RADIAL_SEGMENTS) * 2 * Math.PI;
        position.setXYZ(segment * this.profile.length + ring,
          radius * Math.sin(azimuth), height, radius * Math.cos(azimuth));
      }
    }
    position.needsUpdate = true;
    this.position.copy(origin);
    this.quaternion.setFromUnitVectors(AXIS, axis);
    this.visible = true;
  }

  dispose(): void {
    this.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

// The three.js scene of the 3D viewer (#384): the model, a light that moves
// with the camera, orbit/pan/zoom (OrbitControls: mouse, touch with one
// finger to turn and two to pinch and pan, arrow keys to pan), the
// standard views (the view cube's directions, #791, turning there unless
// motion is reduced), the measuring tool and the dimension lines of the
// bounding box (#791). Drawn only when something changes; after each
// picture onFrame() lets the dialog move the view cube and the labels of
// the dimension lines. The arithmetic is in modules/viewers/model-geometry.ts.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { DURATION, tween } from "@/modules/ui/motion";
import {
  VIEW_KEYS,
  boxCenter,
  boxRadius,
  boxSize,
  cubeDirection,
  cubeMatrix,
  cubeViewName,
  dimensionLines,
  dimensionSide,
  fitDistance,
  measureDistance,
  orbitDirection,
  screenScale,
  zoomDistance,
  type CubeKey,
  type DimensionAxis,
  type DimensionSide,
  type StandardView,
  type Up,
  type Vec3,
} from "@/modules/viewers/model-geometry";

export type Measurement = { id: number; a: Vec3; b: Vec3; distance: number };
// A view's name: a standard view, an edge or corner of the view cube
// ("front-right", "back-left-top"), or "custom" once turned by hand.
export type ViewName = StandardView | (string & {});
// Where a dimension line's label goes, in CSS pixels of the stage; hidden
// when the line is seen end-on.
export type DimensionLabel = { axis: DimensionAxis; value: number; x: number; y: number; hidden: boolean };
type Shown = { data: Measurement; group: THREE.Group; label: THREE.Sprite; aspect: number };

const FOV = 35;
const ACCENT = 0xf2620f;
const DIMENSION = 0x2f7de1;
const LABEL_PX = 26;
const vec = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];

function isStandardView(view: ViewName): view is StandardView {
  return view in VIEW_KEYS;
}

function isMesh(child: THREE.Object3D): child is THREE.Mesh {
  return "isMesh" in child && !!child.isMesh;
}

export class ModelScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 1000);
  readonly scene = new THREE.Scene();
  readonly controls: OrbitControls;
  readonly size: Vec3;
  view: ViewName = "iso";
  private min: Vec3;
  private max: Vec3;
  private center: Vec3;
  private radius: number;
  private fitted = 1;
  private frame = 0;
  private width = 1;
  private height = 1;
  private stopTurn: (() => void) | null = null;
  private turning: { name: ViewName; direction: THREE.Vector3 } | null = null;
  private dimensions: { group: THREE.Group; labels: { axis: DimensionAxis; value: number; at: THREE.Vector3; from: THREE.Vector3; to: THREE.Vector3; lines: THREE.Object3D }[]; side: DimensionSide } | null = null;
  private measuring = false;
  private pending: { point: Vec3; marker: THREE.Mesh } | null = null;
  private shown: Shown[] = [];
  private nextId = 1;
  private overlay = new THREE.Group();
  private down: { x: number; y: number; at: number } | null = null;
  private raycaster = new THREE.Raycaster();

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly model: THREE.Object3D,
    readonly up: Up,
    private readonly events: {
      onMeasurements: (list: Measurement[]) => void;
      onPending: (pending: boolean) => void;
      onView: (view: ViewName) => void;
      label: (distance: number) => string;
      onFrame?: () => void;
    },
  ) {
    // The drawing buffer is kept so the picture can be read back (tests).
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    if (up === "z") this.camera.up.set(0, 0, 1);
    this.scene.add(model, this.overlay);
    // Soft light from everywhere, and one from just above the camera.
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.6));
    const light = new THREE.DirectionalLight(0xffffff, 1.8);
    light.position.set(0.4, 0.8, 0.3);
    this.camera.add(light);
    this.scene.add(this.camera);

    const box = new THREE.Box3().setFromObject(model);
    const min = vec(box.min),
      max = vec(box.max);
    this.min = min;
    this.max = max;
    this.size = boxSize(min, max);
    this.center = boxCenter(min, max);
    this.radius = boxRadius(min, max) || 1;
    this.camera.near = this.radius / 500;
    this.camera.far = this.radius * 200;

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.screenSpacePanning = true;
    this.controls.zoomToCursor = true;
    this.controls.listenToKeyEvents(canvas);
    this.controls.addEventListener("change", () => this.requestRender());
    // Turned by hand: no standard view any more (and a turn to one stops).
    this.controls.addEventListener("start", () => {
      this.stopTurning();
      this.setViewName("custom");
    });
    canvas.addEventListener("pointerdown", this.pointerDown);
    canvas.addEventListener("pointerup", this.pointerUp);
  }

  private setViewName(view: ViewName) {
    if (this.view === view) return;
    this.view = view;
    this.canvas.dataset.view = view;
    this.events.onView(view);
  }

  requestRender() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.updateDimensions();
      this.renderer.render(this.scene, this.camera);
      this.events.onFrame?.();
    });
  }

  resize(width: number, height: number) {
    if (width < 1 || height < 1) return;
    // Not the canvas's style: its size comes from the CSS (.viewer3d-canvas).
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.width = width;
    this.height = height;
    for (const shown of this.shown) this.scaleLabel(shown);
    this.fitted = fitDistance(this.radius, FOV, this.camera.aspect);
    this.controls.minDistance = this.fitted / 100;
    this.controls.maxDistance = this.fitted * 20;
    // A standard view stays fitted when the stage changes its size (the
    // bar below appears, the phone turns); one turned by hand stays as it
    // is. A turn under way ends at the new distance (it reads `fitted`).
    if (this.view !== "custom" && !this.turning) this.showDirection(this.keyOf(this.view), false);
    this.requestRender();
  }

  // A standard view of the whole model; turning there unless `animate` is
  // false or motion is reduced (modules/ui/motion.ts).
  setView(view: StandardView, animate = true) {
    this.showDirection(VIEW_KEYS[view], animate);
  }
  // A face, edge or corner of the view cube (#791).
  showDirection(key: CubeKey, animate = true) {
    const { from, up } = cubeDirection(key, this.up);
    const direction = new THREE.Vector3(...from);
    // Looking straight along the up axis: a hair off it, so the screen's
    // up is the view's (OrbitControls keeps the model's up axis).
    const along = direction.dot(this.camera.up);
    if (Math.abs(along) > 0.999) direction.addScaledVector(new THREE.Vector3(...up), -0.001 * Math.sign(along)).normalize();
    const name = cubeViewName(key);
    this.stopTurning();
    if (!animate) {
      this.place(direction, this.fitted);
      this.setViewName(name);
      return;
    }
    const start = this.camera.position.clone().sub(this.controls.target);
    const startTarget = this.controls.target.clone();
    const startDistance = start.length();
    const startDirection = start.normalize();
    const center = new THREE.Vector3(...this.center);
    this.turning = { name, direction };
    // The view's name once it is there (tests and the menu wait for it).
    this.stopTurn = tween(DURATION.camera, (progress) => {
      if (progress >= 1) {
        this.turning = null;
        this.stopTurn = null;
        this.place(direction, this.fitted);
        this.setViewName(name);
        return;
      }
      const now = new THREE.Vector3(...orbitDirection(vec(startDirection), vec(direction), progress, this.up));
      const distance = startDistance + (this.fitted - startDistance) * progress;
      this.controls.target.lerpVectors(startTarget, center, progress);
      this.camera.position.copy(this.controls.target).addScaledVector(now, distance);
      this.camera.lookAt(this.controls.target);
      this.controls.update();
      this.requestRender();
    });
  }
  private stopTurning() {
    this.stopTurn?.();
    this.stopTurn = null;
    this.turning = null;
  }
  // The cube key of a view's name (the inverse of cubeViewName).
  private keyOf(view: ViewName): CubeKey {
    if (isStandardView(view)) return VIEW_KEYS[view];
    const parts = view.split("-");
    const has = (a: string, b: string) => (parts.includes(a) ? 1 : parts.includes(b) ? -1 : 0);
    return [has("right", "left"), has("front", "back"), has("top", "bottom")];
  }
  // The isometric view, the whole model, measurements kept.
  home(animate = true) {
    this.setView("iso", animate);
  }
  // The whole model from where the camera looks now.
  fit() {
    this.stopTurning();
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    this.place(direction.lengthSq() ? direction : new THREE.Vector3(1, -1, 1).normalize(), this.fitted);
  }
  // The view cube's transform (modules/viewers/model-geometry.ts cubeMatrix) for the
  // camera as it is now.
  cubeTransform() {
    const m = new THREE.Matrix4().makeRotationFromQuaternion(this.camera.quaternion).transpose().elements;
    // elements are column-major: row i is elements[i], [i + 4], [i + 8].
    const rows = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]];
    return `matrix3d(${cubeMatrix(rows, this.up).join(",")})`;
  }
  zoom(direction: 1 | -1) {
    this.stopTurning();
    this.setViewName("custom");
    const offset = this.camera.position.clone().sub(this.controls.target);
    offset.setLength(zoomDistance(offset.length(), direction, this.fitted));
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
    this.requestRender();
  }
  private place(direction: THREE.Vector3, distance: number) {
    const target = new THREE.Vector3(...this.center);
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(direction, distance);
    this.camera.lookAt(target);
    this.controls.update();
    this.requestRender();
  }

  setWireframe(on: boolean) {
    this.model.traverse((mesh) => {
      if (!isMesh(mesh)) return;
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if ("wireframe" in material) material.wireframe = on;
      }
    });
    this.requestRender();
  }

  /* ---------- Dimension lines (#791) ---------- */

  // The bounding box's width, depth and height as dimension lines outside
  // the box, drawn over the model; the dialog shows their values as labels
  // where dimensionLabels() says.
  setDimensions(on: boolean, color?: string) {
    this.dropDimensions();
    if (on) {
      let tone = new THREE.Color(DIMENSION);
      try {
        if (color) tone = new THREE.Color(color);
      } catch {}
      this.dimensionTone = tone;
      this.buildDimensions(this.cameraSide());
    }
    this.requestRender();
  }
  private dimensionTone = new THREE.Color(DIMENSION);
  private cameraSide(): DimensionSide {
    const direction = this.camera.position.clone().sub(this.controls.target);
    return dimensionSide(vec(direction), this.up);
  }
  private buildDimensions(side: DimensionSide) {
    const group = new THREE.Group();
    const material = new THREE.LineBasicMaterial({ color: this.dimensionTone, depthTest: false, transparent: true });
    const labels = dimensionLines(this.min, this.max, this.up, side).map((line) => {
      const points = line.segments.flatMap(([a, b]) => [new THREE.Vector3(...a), new THREE.Vector3(...b)]);
      const segments = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), material);
      segments.renderOrder = 9;
      group.add(segments);
      return { axis: line.axis, value: line.value, at: new THREE.Vector3(...line.label), from: new THREE.Vector3(...line.from), to: new THREE.Vector3(...line.to), lines: segments };
    });
    this.dimensions = { group, labels, side };
    this.overlay.add(group);
  }
  private dropDimensions() {
    if (!this.dimensions) return;
    this.overlay.remove(this.dimensions.group);
    dispose(this.dimensions.group);
    this.dimensions = null;
  }
  // Before each picture: the lines on the edges the camera sees, and a
  // line seen end-on hidden with its label.
  private updateDimensions() {
    if (!this.dimensions) return;
    const side = this.cameraSide();
    const now = this.dimensions.side;
    if (side.right !== now.right || side.front !== now.front || side.frontish !== now.frontish) {
      this.dropDimensions();
      this.buildDimensions(side);
    }
    this.camera.updateMatrixWorld();
    const shown = this.dimensionLabels();
    this.dimensions!.labels.forEach((line, i) => (line.lines.visible = !shown[i].hidden));
  }
  // Where the labels of the dimension lines go on the stage now.
  dimensionLabels(): DimensionLabel[] {
    if (!this.dimensions) return [];
    const screen = (v: THREE.Vector3) => {
      const p = v.clone().project(this.camera);
      return { x: ((p.x + 1) / 2) * this.width, y: ((1 - p.y) / 2) * this.height, behind: p.z > 1 };
    };
    return this.dimensions.labels.map(({ axis, value, at, from, to }) => {
      const p = screen(at),
        a = screen(from),
        b = screen(to);
      // Seen (nearly) end-on – the height from straight above – or too short
      // on the screen: no label.
      const along = to.clone().sub(from).normalize();
      const ray = at.clone().sub(this.camera.position).normalize();
      const hidden = p.behind || Math.abs(along.dot(ray)) > 0.94 || Math.hypot(a.x - b.x, a.y - b.y) < 28;
      return { axis, value, x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, hidden };
    });
  }

  /* ---------- Measuring ---------- */

  setMeasuring(on: boolean) {
    this.measuring = on;
    this.canvas.classList.toggle("is-measuring", on);
    if (!on) this.dropPending();
  }
  private dropPending() {
    if (!this.pending) return;
    this.overlay.remove(this.pending.marker);
    dispose(this.pending.marker);
    this.pending = null;
    this.events.onPending(false);
    this.requestRender();
  }
  clearMeasurements() {
    this.dropPending();
    for (const shown of this.shown) {
      this.overlay.remove(shown.group);
      dispose(shown.group);
    }
    this.shown = [];
    this.events.onMeasurements([]);
    this.requestRender();
  }
  removeMeasurement(id: number) {
    const shown = this.shown.find((s) => s.data.id === id);
    if (!shown) return;
    this.overlay.remove(shown.group);
    dispose(shown.group);
    this.shown = this.shown.filter((s) => s !== shown);
    this.events.onMeasurements(this.shown.map((s) => s.data));
    this.requestRender();
  }
  // A click (not a drag) on the surface while measuring sets a point.
  private pointerDown = (event: PointerEvent) => {
    this.down = event.isPrimary ? { x: event.clientX, y: event.clientY, at: performance.now() } : null;
  };
  private pointerUp = (event: PointerEvent) => {
    const down = this.down;
    this.down = null;
    if (!this.measuring || !down || !event.isPrimary) return;
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6 || performance.now() - down.at > 800) return;
    const rect = this.canvas.getBoundingClientRect();
    const hit = this.pick((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
    if (hit) this.addPoint(hit);
  };
  // The point of the model's surface under (x, y), both 0–1 of the view.
  pick(x: number, y: number): Vec3 | null {
    this.raycaster.setFromCamera(new THREE.Vector2(x * 2 - 1, 1 - y * 2), this.camera);
    const hit = this.raycaster.intersectObject(this.model, true)[0];
    return hit ? vec(hit.point) : null;
  }
  addPoint(point: Vec3) {
    if (!this.pending) {
      const marker = this.marker(point);
      this.overlay.add(marker);
      this.pending = { point, marker };
      this.events.onPending(true);
      this.requestRender();
      return;
    }
    const a = this.pending.point;
    this.overlay.remove(this.pending.marker);
    dispose(this.pending.marker);
    this.pending = null;
    this.events.onPending(false);
    const data: Measurement = { id: this.nextId++, a, b: point, distance: measureDistance(a, point) };
    const group = new THREE.Group();
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...a), new THREE.Vector3(...point)]),
      new THREE.LineBasicMaterial({ color: ACCENT, depthTest: false, transparent: true }),
    );
    line.renderOrder = 10;
    const { sprite, aspect } = labelSprite(this.events.label(data.distance));
    sprite.position.set((a[0] + point[0]) / 2, (a[1] + point[1]) / 2, (a[2] + point[2]) / 2);
    group.add(line, this.marker(a), this.marker(point), sprite);
    this.overlay.add(group);
    const shown = { data, group, label: sprite, aspect };
    this.scaleLabel(shown);
    this.shown.push(shown);
    this.events.onMeasurements(this.shown.map((s) => s.data));
    this.requestRender();
  }
  private marker(point: Vec3) {
    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(this.radius * 0.012, 16, 12),
      new THREE.MeshBasicMaterial({ color: ACCENT, depthTest: false, transparent: true }),
    );
    marker.renderOrder = 11;
    marker.position.set(...point);
    return marker;
  }
  private scaleLabel(shown: Shown) {
    const h = screenScale(LABEL_PX, this.height, FOV);
    shown.label.scale.set(h * shown.aspect, h, 1);
  }

  dispose() {
    this.stopTurning();
    cancelAnimationFrame(this.frame);
    this.canvas.removeEventListener("pointerdown", this.pointerDown);
    this.canvas.removeEventListener("pointerup", this.pointerUp);
    this.controls.dispose();
    dispose(this.scene);
    this.renderer.dispose();
  }
}

// The distance as a label that keeps its size on the screen.
function labelSprite(text: string) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d")!;
  const font = "600 30px system-ui, -apple-system, 'Segoe UI', sans-serif";
  context.font = font;
  const width = Math.ceil(context.measureText(text).width) + 28;
  canvas.width = width;
  canvas.height = 46;
  context.font = font;
  context.fillStyle = "rgba(22, 21, 27, 0.88)";
  context.beginPath();
  context.roundRect(0, 0, width, 46, 12);
  context.fill();
  context.fillStyle = "#ffffff";
  context.textBaseline = "middle";
  context.fillText(text, 14, 24);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, sizeAttenuation: false, transparent: true }));
  sprite.renderOrder = 12;
  return { sprite, aspect: width / 46 };
}

function dispose(root: THREE.Object3D) {
  root.traverse((item) => {
    if (!isMesh(item) && !(item instanceof THREE.Line || item instanceof THREE.Points || item instanceof THREE.Sprite)) return;
    item.geometry?.dispose();
    for (const material of Array.isArray(item.material) ? item.material : item.material ? [item.material] : []) {
      if ("map" in material && material.map instanceof THREE.Texture) material.map.dispose();
      material.dispose();
    }
  });
}

/**
 * Maps every catalog `type` to its runtime implementation: the core nodes
 * here, plugin nodes added when a plugin is installed (src/plugins/host.ts).
 * Adding a core node = one entry in src/nodes/catalog.ts + one factory here.
 */
import type { NodeFactory } from './types';
import { cameraSource, imageSource, videoFileSource } from './nodes/sources';
import { oneEuroFilter } from './nodes/filters';
import { babylonRenderer, threeRenderer } from './nodes/renderers';
import { anchor, arCamera, environment, fog, geometryNode, gltf, group, light, materialNode, mesh, sceneNode, shadowCatcher, textureNode } from './nodes/scene';
import { GEOMETRY_TYPES } from '../core/geometry';
import { customGeometry } from './nodes/custom-geometry';
import { arView } from './nodes/ar-view';
import {
  add,
  addVector3,
  cross,
  decomposeMatrix4,
  distance,
  dot,
  invert as invertMatrix,
  matrix4,
  matrixFromPose,
  matrixMultiply,
  multiply,
  normalize,
  number,
  NUMBER_FUNCTIONS,
  numberFunction,
  scaleVector3,
  sin,
  splitVector2,
  splitVector3,
  time,
  transformPoint,
  vector2,
  vector3,
  vectorLength,
} from './nodes/math';
import { brightness, hex, hsv, invert, mix, rgba, split } from './nodes/color';
import { expression } from './nodes/expression';
import { and, branch, compare, edge, not, or, switchNode, timer, toggle } from './nodes/logic';
import { dispatchEvent, openUrl, playAnimation, playSound, setVisible } from './nodes/actions';
import { pageEvent } from './nodes/page';
import { scriptLite } from './nodes/script';
import { threeScript } from './nodes/three-script';
import { threeRenderScript } from './nodes/three-render-script';
import { nodeMaterialNode } from './nodes/babylon-node-material';
import { button, colorPicker, select, slider, toggle as uiToggle } from './nodes/ui';
import { inspector, statsNode, traceNode } from './nodes/debug';
import { helperAxes, helperBounds, helperGrid, helperMarkerOutline } from './nodes/helpers';
import { selectMarkerNode } from './nodes/tracking';

export const NODE_REGISTRY: Record<string, NodeFactory> = {
  'source.camera': cameraSource,
  'source.image': imageSource,
  'source.videoFile': videoFileSource,
  'tracking.selectMarker': selectMarkerNode,
  'filter.oneEuro': oneEuroFilter,
  'three.renderer': threeRenderer,
  'babylon.renderer': babylonRenderer,
  'scene.scene': sceneNode,
  'scene.arCamera': arCamera,
  'scene.light': light,
  'scene.mesh': mesh,
  'scene.material': materialNode,
  'babylon.nodeMaterial': nodeMaterialNode,
  'scene.texture': textureNode,
  'scene.shadowCatcher': shadowCatcher,
  'scene.environment': environment,
  'scene.fog': fog,
  'scene.group': group,
  // The geometry.* nodes (#132), one per shape of the core's GEOMETRY_TYPES: a new shape is one entry there.
  ...Object.fromEntries(Object.entries(GEOMETRY_TYPES).map(([type, shape]) => [type, geometryNode(shape)])),
  // geometry.custom (#220): its spec comes from a meshData value, not params, so it has its own factory.
  'geometry.custom': customGeometry,
  'scene.gltf': gltf,
  'scene.anchor': anchor,
  'output.arView': arView,
  'math.number': number,
  'math.vector3': vector3,
  'math.splitVector3': splitVector3,
  'math.addVector3': addVector3,
  'math.scaleVector3': scaleVector3,
  'math.vector2': vector2,
  'math.splitVector2': splitVector2,
  'math.length': vectorLength,
  'math.normalize': normalize,
  'math.dot': dot,
  'math.cross': cross,
  'math.distance': distance,
  'math.matrix4': matrix4,
  'math.decomposeMatrix4': decomposeMatrix4,
  'math.matrixFromPose': matrixFromPose,
  'math.matrixMultiply': matrixMultiply,
  'math.invert': invertMatrix,
  'math.transformPoint': transformPoint,
  'math.add': add,
  'math.multiply': multiply,
  'math.sin': sin,
  'math.time': time,
  // Arithmetic and functions (#66), from one table.
  ...Object.fromEntries(Object.entries(NUMBER_FUNCTIONS).map(([type, fn]) => [type, numberFunction(fn)])),
  'color.rgba': rgba,
  'color.split': split,
  'color.hex': hex,
  'color.hsv': hsv,
  'color.mix': mix,
  'color.brightness': brightness,
  'color.invert': invert,
  'math.expression': expression,
  'logic.and': and,
  'logic.or': or,
  'logic.not': not,
  'logic.toggle': toggle,
  'logic.timer': timer,
  'logic.compare': compare,
  'logic.edge': edge,
  'logic.branch': branch,
  'logic.switch': switchNode,
  'action.playAnimation': playAnimation,
  'action.setVisible': setVisible,
  'action.playSound': playSound,
  'action.openUrl': openUrl,
  'action.dispatchEvent': dispatchEvent,
  'page.event': pageEvent,
  'script.lite': scriptLite,
  'three.script': threeScript,
  'three.renderScript': threeRenderScript,
  'ui.button': button,
  'ui.toggle': uiToggle,
  'ui.slider': slider,
  'ui.colorPicker': colorPicker,
  'ui.select': select,
  'debug.inspector': inspector,
  'debug.stats': statsNode,
  'debug.trace': traceNode,
  'helper.axes': helperAxes,
  'helper.grid': helperGrid,
  'helper.markerOutline': helperMarkerOutline,
  'helper.bounds': helperBounds,
};

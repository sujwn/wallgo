import { CanvasTexture, MeshMatcapMaterial, SRGBColorSpace } from 'three';
import { mix } from '../tokens.ts';

/*
 * Painted light. The material looks up its colour in a picture of a ball, by the way each
 * part of a shape faces: the middle of the ball is what faces up, and its edge what faces
 * sideways. So the light falls from the upper left on every piece, whichever way it is turned.
 */
const SIZE = 128;
const HALF = SIZE / 2;

function material(paint: (context: CanvasRenderingContext2D) => void): MeshMatcapMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext('2d')!;
  paint(context);
  const matcap = new CanvasTexture(canvas);
  matcap.colorSpace = SRGBColorSpace;
  return new MeshMatcapMaterial({ matcap });
}

/** From the upper left of the ball to its lower right. */
function slope(context: CanvasRenderingContext2D, stops: readonly (readonly [number, string])[]): void {
  const reach = HALF * Math.SQRT1_2;
  const gradient = context.createLinearGradient(HALF - reach, HALF - reach, HALF + reach, HALF + reach);
  for (const [at, colour] of stops) gradient.addColorStop(at, colour);
  context.fillStyle = gradient;
  context.fillRect(0, 0, SIZE, SIZE);
}

function spot(context: CanvasRenderingContext2D, [x, y, radius]: readonly [number, number, number], stops: readonly (readonly [number, string])[]): void {
  const gradient = context.createRadialGradient(x * SIZE, y * SIZE, 0, x * SIZE, y * SIZE, radius * SIZE);
  for (const [at, colour] of stops) gradient.addColorStop(at, colour);
  context.fillStyle = gradient;
  context.fillRect(0, 0, SIZE, SIZE);
}

/** A plain face with a lit edge on one side and a shaded edge on the other. */
export const bevelled = (own: string, ink: string): MeshMatcapMaterial => material((context) => {
  slope(context, [[0, mix(own, '#ffffff', 0.8)], [0.4, mix(own, '#ffffff', 0.4)], [0.6, mix(own, ink, 0.28)], [1, mix(own, ink, 0.6)]]);
  spot(context, [0.5, 0.5, 0.26], [[0, own], [0.75, own], [1, own + '00']]);
});

/** Painted wood with a soft shine. */
export const satin = (own: string, ink: string): MeshMatcapMaterial => material((context) => {
  slope(context, [[0, mix(own, '#ffffff', 0.45)], [0.4, mix(own, '#ffffff', 0.08)], [0.6, own], [1, mix(own, ink, 0.6)]]);
  spot(context, [0.33, 0.31, 0.24], [[0, '#ffffff80'], [1, '#ffffff00']]);
});

/** Like coloured glass: deep towards the edge, with a sharp reflection of a lamp and a little light from below. */
export const glazed = (own: string, ink: string): MeshMatcapMaterial => material((context) => {
  slope(context, [[0, mix(own, '#ffffff', 0.3)], [0.5, own], [0.86, mix(own, ink, 0.5)], [1, mix(own, ink, 0.25)]]);
  spot(context, [0.31, 0.29, 0.15], [[0, '#ffffff'], [0.55, '#fffffff0'], [0.8, '#ffffff50'], [1, '#ffffff00']]);
  spot(context, [0.76, 0.78, 0.16], [[0, mix(own, '#ffffff', 0.45) + 'b0'], [1, mix(own, '#ffffff', 0.45) + '00']]);
});

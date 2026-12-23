export const clampZoom = (zoom: number) => Math.max(.2, Math.min(2.5, zoom));
export function wheelTarget(target: number, delta: number, mode = 0, height = 700) {
  const pixels = delta * (mode === 1 ? 16 : mode === 2 ? height : 1);
  return clampZoom(target * Math.exp(-Math.max(-240, Math.min(240, pixels)) * .002));
}
export function springZoom(current: number, velocity: number, target: number, seconds: number) {
  let position = Math.log(current), v = velocity;
  const destination = Math.log(target), count = Math.max(1, Math.ceil(seconds / .008)), dt = Math.min(seconds, .05) / count;
  for (let i = 0; i < count; i++) { v += ((destination - position) * 245 - v * 29) * dt; position += v * dt; }
  const done = Math.abs(destination - position) < .0002 && Math.abs(v) < .002;
  return { zoom: done ? target : clampZoom(Math.exp(position)), velocity: done ? 0 : v, done };
}
export function anchoredPan(anchor: { x: number; y: number }, model: { x: number; y: number }, zoom: number) {
  return { x: anchor.x - model.x * zoom, y: anchor.y - model.y * zoom };
}

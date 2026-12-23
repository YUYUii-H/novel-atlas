import { useEffect, useRef, forwardRef, useImperativeHandle } from 'react';
import cytoscape, { type Core } from 'cytoscape';
import type { Project } from '../../core/model';
import { clampZoom, wheelTarget, springZoom, anchoredPan } from '../../core/motion';
import { relationshipBundles } from '../../core/view';

const palette = ['#447e73', '#b18d59', '#7681a0', '#b4766c', '#75918b', '#8a7a9d'];
const relationColors = { kinship: '#ac8062', alliance: '#5b8b70', conflict: '#b46e73', neutral: '#899a93' };
// 焦点视图的椭圆半径：邻居越多圈越大；纵向不再压得过扁，避免关系词挤在中心人物周围。
function focusRadii(neighbors: number) {
  const radiusX = neighbors > 12 ? 380 : neighbors > 8 ? 340 : neighbors > 4 ? 280 : 230;
  const radiusY = neighbors > 12 ? 230 : neighbors > 8 ? 205 : neighbors > 4 ? 170 : 140;
  return { radiusX, radiusY };
}
function fitGraph(c: Core, focusNode: string | null) {
  if (!c.nodes().length) return;
  if (!focusNode) { c.fit(c.elements(), 45); if (c.zoom() > 1.3) c.zoom({ level: 1.3, renderedPosition: { x: c.width() / 2, y: c.height() / 2 } }); return; }
  const { radiusX, radiusY } = focusRadii(c.nodes().length - 1);
  const zoom = Math.max(c.minZoom(), Math.min(1.3, (c.width() - 40) / (radiusX * 2 + 110), (c.height() - 40) / (radiusY * 2 + 110)));
  c.viewport({ zoom, pan: { x: c.width() / 2, y: c.height() / 2 } });
}
// 只给人数最多的前几个分组分配独立颜色；其余分组统一用灰色，避免颜色循环造成"同色不同组"的误读。
const OTHER_GROUP_COLOR = '#a3aea8';
export function groupColor(group: string, groups: string[]) { const index = groups.indexOf(group); return index >= 0 && index < palette.length ? palette[index] : OTHER_GROUP_COLOR; }
function nodeLabel(name: string) { return name.length > 10 ? `${name.slice(0, 9)}…` : name; }
function nodeFont(name: string) { return name.length <= 3 ? 15 : name.length === 4 ? 14 : 12; }
export type GraphHandle = { fit(): void; zoom(delta: number): void; layout(): void; png(): string; focus(id: string): void };
type Props = { project: Project; allGroups: string[]; selected: string | null; focusNode: string | null; viewKey: string; motion: boolean; onSelect(type: 'character' | 'relationBundle', id: string): void; onPositions(value: Project['positions']): void; onZoom(zoom: number): void };
export const Graph = forwardRef<GraphHandle, Props>((props, ref) => {
  const container = useRef<HTMLDivElement>(null), effects = useRef<HTMLCanvasElement>(null), cy = useRef<Core | null>(null), callbacks = useRef(props), first = useRef(true);
  const autoPlaced = useRef<Project['positions']>({});
  const zoomTo = useRef<(target: number, point?: { x: number; y: number }) => void>(() => {}), stopZoom = useRef(() => {});
  const reduced = useRef(false), activeMotion = () => callbacks.current.motion && !reduced.current;
  callbacks.current = props;
  useImperativeHandle(ref, () => ({
    fit() { const c = cy.current; if (!c) return; stopZoom.current(); c.stop(); c.resize(); fitGraph(c, callbacks.current.focusNode); },
    zoom(delta) { const c = cy.current; if (c) zoomTo.current(c.zoom() * delta); },
    layout() {
      const c = cy.current; if (!c) return; stopZoom.current();
      const layout = c.layout({ name: 'cose', animate: activeMotion(), animationDuration: 800, animationEasing: 'ease-out-cubic', fit: true, padding: 55, nodeRepulsion: () => 16000, idealEdgeLength: () => 140, gravity: .12, randomize: false });
      layout.one('layoutstop', () => { if (callbacks.current.focusNode) return; const positions: Project['positions'] = {}; c.nodes().forEach(n => { positions[n.id()] = n.position(); }); callbacks.current.onPositions(positions); }); layout.run();
    },
    png() { return cy.current?.png({ full: true, scale: 2, bg: '#f8faf8' }) || ''; },
    focus(id) { const c = cy.current, node = c?.getElementById(id); if (c && node?.length) { stopZoom.current(); c.stop(); c.animate({ center: { eles: node }, zoom: Math.max(c.zoom(), .8), duration: activeMotion() ? 550 : 0, easing: 'ease-out-cubic' }); } },
  }), []);
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)'); reduced.current = media.matches;
    const motionPreference = () => { reduced.current = media.matches; }; media.addEventListener('change', motionPreference);
    const c = cytoscape({ container: container.current, elements: [], minZoom: .2, maxZoom: 2.5, boxSelectionEnabled: false,
      style: [
        { selector: 'node', style: { width: 76, height: 76, 'background-color': '#ffffff', 'border-width': 2, 'border-color': 'data(color)', label: 'data(label)', color: '#34433f', 'font-family': 'Microsoft YaHei, sans-serif', 'font-size': 'data(font)' as unknown as number, 'font-weight': 500, 'text-valign': 'center', 'text-halign': 'center', 'text-wrap': 'wrap', 'text-max-width': '60px', 'line-height': 1.15, 'min-zoomed-font-size': 7, 'overlay-opacity': 0 } },
        { selector: 'node.focused', style: { width: 90, height: 90, 'border-width': 3, 'background-color': '#e8f3ec', 'font-weight': 700, 'text-max-width': '72px', 'z-index': 10 } },
        { selector: 'node.neighbor', style: { 'background-color': '#f4f9f4', 'border-width': 2.2 } },
        { selector: 'node.hovered', style: { 'background-color': '#edf7f0', 'border-width': 3.2 } },
        { selector: 'node.dragging', style: { 'background-color': '#e0f1e6', 'border-width': 3.5 } },
        // 缩小到看不清时隐藏关系词，只留线条，避免全局视图糊成一片；放大后自动出现。
        { selector: 'edge', style: { width: 1.7, 'line-color': 'data(color)', 'target-arrow-color': 'data(color)', 'target-arrow-shape': edge => edge.data('arrow'), 'arrow-scale': .8, 'curve-style': 'bezier', 'control-point-step-size': 44, label: 'data(label)', color: '#54675e', 'font-size': 12, 'font-family': 'Microsoft YaHei, sans-serif', 'text-background-color': '#f8faf8', 'text-background-opacity': 1, 'text-background-padding': '4px', 'text-rotation': 'none', 'min-zoomed-font-size': 8, 'overlay-opacity': 0, 'overlay-padding': 6 } },
        { selector: 'edge.focused, edge.hovered', style: { 'line-color': 'data(color)', 'target-arrow-color': 'data(color)', width: 2.4, color: '#2f5b48', 'font-weight': 600, 'z-index': 9 } },
        { selector: 'node.dimmed, edge.dimmed', style: { opacity: .28 } },
      ],
    });
    cy.current = c;
    let hovered: string | null = null, targetZoom = c.zoom(), velocity = 0, zooming = false;
    let anchor = { x: 0, y: 0 }, modelPoint = { x: 0, y: 0 }, lastFrame = 0, lastDraw = 0, lastNotify = 0, frame = 0;
    const ripples: { x: number; y: number; radius: number; start: number }[] = [];
    stopZoom.current = () => { zooming = false; velocity = 0; targetZoom = c.zoom(); };
    zoomTo.current = (target, point = { x: c.width() / 2, y: c.height() / 2 }) => {
      c.stop(); targetZoom = clampZoom(target); anchor = point; const pan = c.pan();
      modelPoint = { x: (point.x - pan.x) / c.zoom(), y: (point.y - pan.y) / c.zoom() };
      if (!activeMotion()) { c.viewport({ zoom: targetZoom, pan: anchoredPan(anchor, modelPoint, targetZoom) }); zooming = false; }
      else zooming = true;
    };
    const wheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return; event.preventDefault(); event.stopImmediatePropagation();
      const bounds = container.current!.getBoundingClientRect();
      zoomTo.current(wheelTarget(zooming ? targetZoom : c.zoom(), event.deltaY, event.deltaMode, c.height()), { x: event.clientX - bounds.left, y: event.clientY - bounds.top });
    };
    container.current!.addEventListener('wheel', wheel, { passive: false, capture: true });
    const pulse = (node: cytoscape.NodeSingular) => { if (activeMotion()) { ripples.push({ ...node.position(), radius: node.width() / 2, start: performance.now() }); if (ripples.length > 8) ripples.shift(); } };
    const animateSize = (node: cytoscape.NodeSingular, large: boolean) => {
      node.stop(true, false); node.removeStyle('opacity'); const size = node.hasClass('focused') ? 90 : 76;
      if (!activeMotion()) { node.removeStyle('width height'); return; }
      // Cytoscape supports parameterized springs; its typings list only the bare keyword.
      node.animate({ style: { width: size + (large ? 12 : 0), height: size + (large ? 12 : 0) }, duration: 420, easing: 'spring(500, 22)' as cytoscape.Css.TransitionTimingFunction, complete: () => { if (!large && !node.removed()) node.removeStyle('width height'); } });
    };
    c.on('mouseover', 'node', e => { hovered = e.target.id(); e.target.addClass('hovered'); e.target.connectedEdges().addClass('hovered'); animateSize(e.target, true); container.current!.style.cursor = 'grab'; });
    c.on('mouseout', 'node', e => { hovered = null; e.target.removeClass('hovered'); e.target.connectedEdges().removeClass('hovered'); animateSize(e.target, false); container.current!.style.cursor = 'default'; });
    c.on('tapstart', () => stopZoom.current());
    c.on('tap', 'node', e => { pulse(e.target); callbacks.current.onSelect('character', e.target.id()); });
    c.on('tap', 'edge', e => callbacks.current.onSelect('relationBundle', e.target.id()));
    c.on('grab', 'node', e => { e.target.addClass('dragging'); container.current!.style.cursor = 'grabbing'; });
    c.on('dragfree', 'node', e => { e.target.removeClass('dragging'); pulse(e.target); container.current!.style.cursor = 'grab'; if (!callbacks.current.focusNode) callbacks.current.onPositions({ [e.target.id()]: { ...e.target.position() } }); });
    c.on('zoom', () => { const now = performance.now(); if (now - lastNotify > 40 || !zooming) { callbacks.current.onZoom(c.zoom()); lastNotify = now; } });
    let resizeFrame = 0;
    const observer = new ResizeObserver(() => { cancelAnimationFrame(resizeFrame); resizeFrame = requestAnimationFrame(() => { stopZoom.current(); c.resize(); fitGraph(c, callbacks.current.focusNode); }); }); observer.observe(container.current!);
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw); if (document.hidden) { lastFrame = now; return; }
      const seconds = Math.min(.04, (now - (lastFrame || now - 16)) / 1000); lastFrame = now;
      if (zooming) { const next = springZoom(c.zoom(), velocity, targetZoom, seconds); velocity = next.velocity; c.viewport({ zoom: next.zoom, pan: anchoredPan(anchor, modelPoint, next.zoom) }); if (next.done || !activeMotion()) { zooming = false; callbacks.current.onZoom(c.zoom()); } }
      if (now - lastDraw < 32) return; lastDraw = now;
      const canvas = effects.current, ctx = canvas?.getContext('2d'); if (!canvas || !ctx) return;
      const width = c.width(), height = c.height(), ratio = Math.min(devicePixelRatio, 2);
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) { canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio); }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, width, height); if (!activeMotion()) return;
      const chosen = c.getElementById(hovered || callbacks.current.selected || '');
      if (chosen.length && chosen.isNode()) {
        const center = chosen.renderedPosition(), radius = chosen.renderedWidth() / 2, wave = Math.sin(now / 700) * 3;
        const gradient = ctx.createRadialGradient(center.x, center.y, radius + 1, center.x, center.y, radius + 25 + wave);
        gradient.addColorStop(0, '#69a88923'); gradient.addColorStop(1, '#69a88900');
        ctx.fillStyle = gradient; ctx.beginPath(); ctx.arc(center.x, center.y, radius + 25 + wave, 0, Math.PI * 2); ctx.arc(center.x, center.y, radius + 1, 0, Math.PI * 2, true); ctx.fill('evenodd');
        ctx.strokeStyle = '#70a88a55'; ctx.lineWidth = 1; ctx.setLineDash([3, 7]); ctx.lineDashOffset = -now / 180; ctx.beginPath(); ctx.arc(center.x, center.y, radius + 10 + wave, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
        chosen.connectedEdges().slice(0, 12).forEach((edge, i) => {
          const start = edge.renderedSourceEndpoint(), end = edge.renderedTargetEndpoint(), modelControl = edge.controlPoints()?.[0], pan = c.pan(), z = c.zoom();
          const control = modelControl ? { x: modelControl.x * z + pan.x, y: modelControl.y * z + pan.y } : undefined, phase = (now / 2800 + i * .19) % 1;
          for (let tail = 0; tail < 3; tail++) {
            const t = (phase - tail * .018 + 1) % 1, u = 1 - t;
            const point = control ? { x: u * u * start.x + 2 * u * t * control.x + t * t * end.x, y: u * u * start.y + 2 * u * t * control.y + t * t * end.y } : { x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t };
            if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
            ctx.fillStyle = tail ? '#76ab8d45' : '#579f7fcc'; ctx.beginPath(); ctx.arc(point.x, point.y, tail ? 1.7 : 2.7, 0, Math.PI * 2); ctx.fill();
          }
        });
      }
      for (let i = ripples.length - 1; i >= 0; i--) {
        const ripple = ripples[i], progress = (now - ripple.start) / 650; if (progress >= 1) { ripples.splice(i, 1); continue; }
        const pan = c.pan(), z = c.zoom(); ctx.strokeStyle = `rgba(75,145,110,${.5 * (1 - progress)})`; ctx.lineWidth = 1.5 * (1 - progress); ctx.beginPath(); ctx.arc(ripple.x * z + pan.x, ripple.y * z + pan.y, ripple.radius * z + 4 + (1 - (1 - progress) ** 3) * 38, 0, Math.PI * 2); ctx.stroke();
      }
    };
    frame = requestAnimationFrame(draw);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); cancelAnimationFrame(resizeFrame); media.removeEventListener('change', motionPreference); container.current?.removeEventListener('wheel', wheel, true); c.destroy(); cy.current = null; };
  }, []);
  useEffect(() => { first.current = true; autoPlaced.current = {}; stopZoom.current(); }, [props.project.id]);
  useEffect(() => {
    const c = cy.current; if (!c) return;
    const bundles = relationshipBundles(props.project.relationships);
    const ids = new Set([...props.project.characters.map(v => v.id), ...bundles.map(v => v.id)]), entering: cytoscape.NodeSingular[] = [];
    const unplaced: string[] = [], auto = autoPlaced.current;
    c.batch(() => {
      c.elements().filter(e => !ids.has(e.id())).remove();
      props.project.characters.forEach(person => {
        const saved = props.project.positions[person.id] || auto[person.id];
        if (!saved) unplaced.push(person.id);
        const data = { id: person.id, name: person.name, label: nodeLabel(person.name), font: nodeFont(person.name), color: groupColor(person.group, props.allGroups) }, old = c.getElementById(person.id), position = saved || { x: 0, y: 0 };
        if (!old.length) { const node = c.add({ group: 'nodes', data, position }); entering.push(node[0] as cytoscape.NodeSingular); }
        else { old.data(data); if (!old.grabbed() && saved) old.position(position); }
      });
      bundles.forEach(bundle => {
        const data = { id: bundle.id, source: bundle.source, target: bundle.target, label: bundle.label, arrow: 'none', color: relationColors[bundle.tone], count: bundle.relations.length }, old = c.getElementById(bundle.id);
        if (old.length) old.data(data); else c.add({ group: 'edges', data });
      });
      if (props.focusNode) {
        const center = c.getElementById(props.focusNode);
        if (center.length) center.position({ x: 0, y: 0 });
        const neighbors = props.project.characters.filter(person => person.id !== props.focusNode).sort((a, b) => a.name.localeCompare(b.name, 'zh'));
        const { radiusX, radiusY } = focusRadii(neighbors.length);
        const positions = neighbors.map((person, index) => {
          const angle = -Math.PI / 2 + index * Math.PI * 2 / neighbors.length;
          return { id: person.id, x: Math.cos(angle) * radiusX, y: Math.sin(angle) * radiusY };
        });
        for (let pass = 0; pass < 4; pass++) for (let i = 0; i < positions.length; i++) for (let j = i + 1; j < positions.length; j++) {
          const a = positions[i], b = positions[j], dx = b.x - a.x, dy = b.y - a.y, distance = Math.hypot(dx, dy);
          if (distance >= 98 || distance < .01) continue;
          const push = (98 - distance) / 2;
          a.x -= dx / distance * push; a.y -= dy / distance * push;
          b.x += dx / distance * push; b.y += dy / distance * push;
        }
        positions.forEach(point => c.getElementById(point.id).position({ x: point.x, y: point.y }));
      }
    });
    // 全局视图里没有保存坐标的人物（例如 AI 刚导入的）自动摆放，而不是全部叠在一个圈上。
    // 自动坐标只留在内存，不写入项目，避免产生用户无法撤销过去的"布局修改"；拖动或点"自动整理布局"时才保存。
    if (!props.focusNode && unplaced.length) {
      const total = c.nodes().length;
      if (unplaced.length >= Math.max(3, total * .5)) {
        const placedIds = new Set(c.nodes().map(n => n.id()).filter(id => !unplaced.includes(id)));
        c.nodes().forEach((n, i) => { if (!placedIds.has(n.id())) n.position({ x: Math.cos(i * 2.4) * (60 + i * 18), y: Math.sin(i * 2.4) * (60 + i * 18) }); });
        c.layout({ name: 'cose', animate: false, fit: false, randomize: false, nodeRepulsion: () => 20000, idealEdgeLength: () => 150, gravity: .25, numIter: 1500 }).run();
        unplaced.forEach(id => { auto[id] = { ...c.getElementById(id).position() }; });
        placedIds.forEach(id => { const p = props.project.positions[id] || auto[id]; if (p) c.getElementById(id).position(p); });
      } else {
        for (const id of unplaced) {
          const node = c.getElementById(id), anchors = node.neighborhood().nodes().filter(n => !unplaced.includes(n.id()) || !!auto[n.id()]).toArray() as cytoscape.NodeSingular[];
          const others = c.nodes().filter(n => n.id() !== id), otherNodes = others.toArray() as cytoscape.NodeSingular[], box = others.boundingBox();
          const base = anchors.length ? { x: anchors.reduce((s, n) => s + n.position().x, 0) / anchors.length, y: anchors.reduce((s, n) => s + n.position().y, 0) / anchors.length } : otherNodes.length ? { x: box.x2 + 120, y: (box.y1 + box.y2) / 2 } : { x: 0, y: 0 };
          let spot = base;
          for (let step = 0; step < 36; step++) {
            const angle = step * 2.4, radius = 120 + step * 10, candidate = { x: base.x + Math.cos(angle) * radius, y: base.y + Math.sin(angle) * radius };
            if (otherNodes.every(n => Math.hypot(n.position().x - candidate.x, n.position().y - candidate.y) > 100)) { spot = candidate; break; }
          }
          node.position(spot); auto[id] = { ...spot };
        }
      }
    }
    if (activeMotion() && entering.length < 100) for (const node of entering) { node.style('opacity', .15); node.animate({ style: { opacity: 1 }, duration: 450, complete: () => { if (!node.removed()) node.removeStyle('opacity'); } }); }
    if (first.current && c.nodes().length) { first.current = false; requestAnimationFrame(() => { if (!c.destroyed()) { c.resize(); fitGraph(c, callbacks.current.focusNode); } }); }
  }, [props.project, props.allGroups, props.focusNode]);
  useEffect(() => {
    const c = cy.current; if (!c || !c.nodes().length) return;
    const frame = requestAnimationFrame(() => { if (!c.destroyed()) { stopZoom.current(); c.stop(); c.resize(); fitGraph(c, props.focusNode); } });
    return () => cancelAnimationFrame(frame);
  }, [props.viewKey]);
  useEffect(() => {
    const c = cy.current; if (!c) return; c.elements().removeClass('focused neighbor dimmed');
    const target = props.selected ? c.getElementById(props.selected) : null;
    if (target?.length) {
      target.addClass('focused');
      if (target.isNode()) {
        target.neighborhood().edges().addClass('focused'); target.neighborhood().nodes().addClass('neighbor');
        // 全局视图人多时，淡化与选中人物无关的部分，让直接关系一眼可见。
        if (!props.focusNode && c.nodes().length > 8) c.elements().difference(target.closedNeighborhood()).addClass('dimmed');
      }
    }
  }, [props.selected, props.project, props.focusNode]);
  return <div className="graph-canvas" data-motion={props.motion ? 'on' : 'off'} aria-label="人物关系图：点击圆圈查看人物，拖动调整位置"><div className="graph-engine" ref={container} /><canvas className="graph-effects" ref={effects} aria-hidden="true" /></div>;
});

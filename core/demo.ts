import { type Project, uid } from './model';
export function emptyProject(title = '未命名作品'): Project {
  return { schemaVersion: 1, id: uid(), title, revision: 0, chapters: [], characters: [], relationships: [], events: [], positions: {}, updatedAt: new Date().toISOString(),
    stages: [{ order: 1, label: '故事的开始' }, { order: 2, label: '初遇' }, { order: 3, label: '同行' }, { order: 4, label: '转折' }, { order: 5, label: '风暴' }, { order: 6, label: '重逢' }] };
}
export function demoProject(): Project {
  const p = emptyProject('长风手记 · 示例作品');
  p.stages = ['雁城初雨', '旧友重逢', '书院风波', '暗流涌动', '北境来信', '长风归处'].map((label, i) => ({ order: i + 1, label }));
  const people = [
    ['lin', '林舟', '行旅者', '故事的中心，也是一个仍在寻找答案的人。带着父亲留下的旧地图来到雁城，擅长观察，却不轻易表达自己的心事。', '阿舟', 1],
    ['shen', '沈月', '雁城', '雁城药铺的年轻医者。温和而坚定，习惯先救人、后问缘由。与林舟在雨夜相识。', '沈姑娘', 1],
    ['gu', '顾川', '书院', '隐居书院的先生，曾行走江湖。知道旧地图的来历，也知道有些答案必须由林舟自己找到。', '顾先生', 2],
    ['lu', '陆衡', '书院', '书院的学生，外表冷静，骨子里重情重义。曾与林舟一起长大，重逢时却各怀心事。', '阿衡', 2],
    ['wen', '温棠', '雁城', '经营渡口茶楼，听过许多故事，却很少说起自己。她的消息总比城里的风来得更早。', '温掌柜', 3],
    ['xiao', '萧野', '北境', '来自北境的信使，爽朗直接。一封迟到的信，将他与雁城众人的命运联系在一起。', '小野', 5],
    ['su', '苏砚', '书院', '整理书院旧档的学者。记忆力极好，相信细小的文字里藏着被人遗忘的真相。', '苏先生', 3],
    ['ye', '叶知秋', '北境', '北境守城人，也是顾川多年的故交。山河与旧友，是他守在风雪里的理由。', '叶将军', 5],
  ] as const;
  p.characters = people.map(([id, name, group, bio, alias, ch]) => ({ id, name, group, chapter: ch, locked: false, aliases: [{ name: alias, chapter: ch }], facts: [{ id: uid(), label: '生平概览', value: bio, chapter: ch, kind: 'creative', evidence: null }] }));
  const relations: [string, string, string, boolean, number, number, number | null][] = [
    ['lin', 'shen', '相识', false, 1, 1, null], ['gu', 'lin', '师徒', true, 2, 2, null], ['lin', 'lu', '旧友', false, 2, 2, 4],
    ['gu', 'lu', '师徒', true, 2, 2, null], ['shen', 'wen', '知己', false, 3, 3, null], ['wen', 'lin', '相助', false, 3, 3, null],
    ['su', 'gu', '同门', false, 3, 3, null], ['lu', 'su', '求学', true, 3, 3, null], ['lin', 'lu', '生隙', false, 4, 4, 6],
    ['xiao', 'ye', '信使', true, 5, 5, null], ['ye', 'gu', '故交', false, 5, 5, null], ['xiao', 'lin', '同行', false, 5, 5, null],
    ['lin', 'lu', '和解', false, 6, 6, null],
  ];
  p.relationships = relations.map(([source, target, label, directed, ch, start, end]) => ({ id: uid(), source, target, label, directed, chapter: ch, start, end, note: '虚构示例关系，可自由编辑。', evidence: null }));
  const contents = [
    ['雨落雁城', '林舟在雨夜来到雁城，衣袖里藏着父亲留下的旧地图。药铺的沈月将伞递给他，说前面的渡口已经封了。两个人在檐下等到天亮。', ['lin', 'shen']],
    ['故人相逢', '顾川收林舟为徒，教他辨认地图上的旧字。在书院后山，林舟遇见少年时的旧友陆衡。陆衡同样拜在顾川门下。', ['lin', 'gu', 'lu']],
    ['渡口茶话', '沈月带林舟去见好友温棠。温棠经营渡口茶楼，答应替林舟寻找消息。书院里，陆衡向苏砚求教。苏砚和顾川曾是同门。', ['lin', 'shen', 'wen', 'su', 'lu']],
    ['未说出口', '林舟发现陆衡隐瞒了旧地图的线索。两人为此争执，旧日的信任出现裂痕。陆衡没有解释，只说有一天林舟会明白。', ['lin', 'lu']],
    ['北境来信', '萧野从北境带来叶知秋的信。叶知秋是顾川多年的故交，守在风雪中的边城。萧野决定与林舟同行，去寻找地图的下一处标记。', ['xiao', 'ye', 'gu', 'lin']],
    ['长风归处', '真相终于在旧档里浮现。陆衡当日的隐瞒，是为了保护故人的家人。林舟与陆衡在渡口和解，决定一同走向长风吹来的地方。', ['lin', 'lu', 'su']],
  ] as const;
  p.chapters = contents.map(([title, text], i) => ({ id: uid(), title: `第${i + 1}章 ${title}`, order: i + 1, text }));
  p.events = contents.map(([title, summary, participants], i) => ({ id: uid(), title, summary, participants: [...participants], chapter: i + 1, storyTime: i + 1, evidence: { chapter: i + 1, quote: summary } }));
  p.positions = { lin: { x: 450, y: 280 }, shen: { x: 660, y: 145 }, gu: { x: 315, y: 100 }, lu: { x: 235, y: 320 }, wen: { x: 770, y: 355 }, su: { x: 90, y: 150 }, xiao: { x: 575, y: 475 }, ye: { x: 165, y: 480 } };
  return p;
}

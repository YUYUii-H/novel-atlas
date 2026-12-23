import { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles, ArrowUp, Check, Settings2, Square, RotateCcw, ChevronDown, ChevronRight, AlertCircle, BookOpen, CheckCheck, Users, UserRound, GitBranch, CalendarDays, ListFilter, Plus, FileSearch, Search, ArrowRight, Minus, History, Clock3, ShieldCheck } from 'lucide-react';
import { type Bootstrap, type AnalysisRequest, type Job, type Suggestion } from '../../core/model';
import { requestBudget } from '../../core/analysis-plan';
import { bridge } from '../bridge';
import { ErrorMessage, SuggestionEditor } from './Editors';
import { reviewProblems, withDependencies } from '../../core/review';

const typeNames = { character: '新增人物', profile: '人物设定', relationship: '关系', event: '事件' } as const;
const statusNames = { running: '进行中', completed: '待校对', failed: '已暂停', cancelled: '已取消', applied: '已应用' } as const;
export function suggestionTitle(s: Suggestion, project?: Bootstrap['project']) {
  const name = (ref?: string) => project?.characters.find(c => c.id === ref)?.name || ref;
  return s.type === 'relationship' ? `${name(s.source)} · ${s.label} · ${name(s.target)}` : s.type === 'event' ? s.title : s.name || name(s.characterId);
}

type Props = { data: Bootstrap; currentChapter: number; selectedCharacter?: { id: string; name: string }; intent?: { id: string; at: number } | null; onSettings(): void; onApplied(data: Bootstrap): void; onJob(job: Job): void };
type Filter = 'all' | 'character' | 'profile' | 'relationship' | 'event' | 'attention';

const TASKS = [
  { name: '整章成图', icon: FileSearch, desc: '人物、关系、事件一次提取', prompt: '完整审查所选章节，提取所有重要人物、别名、经历、人物关系与事件，并提出可导入知识图谱的候选。结合上下文识别错别字与称呼变化，身份有疑问时明确提示，不自动认定同一人。' },
  { name: '梳理时间轴', icon: CalendarDays, desc: '重点整理事件与先后顺序', prompt: '提取所选章节的重要事件和参与人物，识别插叙、发生顺序，将事件补充到时间轴。不确定的时间保持待定。' },
  { name: '人物画像', icon: UserRound, desc: '', prompt: '为选定人物写结构化画像：身份、性格、动机、关系张力与变化。', portrait: true },
  { name: '关系解读', icon: GitBranch, desc: '解释关系变化并给出依据', prompt: '解释所选章节中人物之间的关系及变化，给出原文依据，并提出关系整理建议。' },
];
const duration = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`; };
const wan = (n: number) => n >= 10000 ? `${(n / 10000).toFixed(1)} 万` : n.toLocaleString();
// 多片段任务的说明按【片段】拆开，便于逐段展开，而不是一整堵文字墙。
function answerSections(answer: string) {
  const parts = answer.split(/(?:^|\n\n)【([^】]+)】\n/);
  if (parts.length < 3) return [{ title: '', text: answer.trim() }];
  const sections: { title: string; text: string }[] = [];
  if (parts[0].trim()) sections.push({ title: '', text: parts[0].trim() });
  for (let i = 1; i < parts.length; i += 2) sections.push({ title: parts[i], text: (parts[i + 1] || '').trim() });
  return sections.filter(s => s.text);
}

export function Assistant({ data, currentChapter, selectedCharacter, intent, onSettings, onApplied, onJob }: Props) {
  const [stage, setStage] = useState<'compose' | 'result'>(() => (data.jobs[0] ? 'result' : 'compose'));
  const [task, setTask] = useState(''), [focusId, setFocusId] = useState<string | null>(null);
  // 章节较多时默认只分析当前章，避免长篇小说一点就发送整本书；3 章以内的短篇默认全选。
  const maxChapter = Math.max(1, ...data.project.chapters.map(c => c.order), currentChapter);
  const [from, setFrom] = useState(() => maxChapter <= 3 ? 1 : currentChapter), [to, setTo] = useState(currentChapter), [mode, setMode] = useState<'reading' | 'creative'>('reading');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [activeId, setActiveId] = useState(data.jobs[0]?.id || '');
  const [checked, setChecked] = useState<number[]>([]), [answerOpen, setAnswerOpen] = useState(false), [filter, setFilter] = useState<Filter>('all'), [keyword, setKeyword] = useState('');
  const [collapsed, setCollapsed] = useState<Filter[]>([]), [editing, setEditing] = useState<number | null>(null), seen = useRef({ id: '', count: 0 });
  const [now, setNow] = useState(Date.now()), runStart = useRef<{ id: string; at: number; done: number } | null>(null);
  const job = data.jobs.find(j => j.id === activeId) || data.jobs[0];
  const running = data.jobs.some(j => j.status === 'running');
  const focus = job?.focus ? data.project.characters.find(c => c.id === job.focus) : undefined;
  const isPortrait = !!job?.focus;
  const nameOf = (ref?: string) => data.project.characters.find(c => c.id === ref)?.name || ref || '未指定';

  useEffect(() => { setFrom(maxChapter <= 3 ? 1 : currentChapter); setTo(currentChapter); }, [currentChapter, maxChapter]);
  const rangeChars = useMemo(() => data.project.chapters.filter(c => c.order >= from && c.order <= to).reduce((sum, c) => sum + c.text.length, 0), [data.project.chapters, from, to]);
  // 与后端同一套分段预算估算请求次数，开始前就知道大概要跑多久。
  const estimate = useMemo(() => {
    const size = requestBudget(data.settings).segmentChars;
    return data.project.chapters.filter(c => c.order >= from && c.order <= to).reduce((n, c) => n + Math.ceil(c.text.length / size), 0);
  }, [data.project.chapters, data.settings, from, to]);
  useEffect(() => {
    if (!intent) return;
    const target = data.project.characters.find(c => c.id === intent.id);
    setFocusId(intent.id); setMode('reading'); setStage('compose'); setError('');
    setTask(`为${target?.name || '选定人物'}写一份结构化画像：身份、性格、动机、关系张力与变化，每条都附原文依据。`);
  }, [intent?.at]);
  useEffect(() => {
    if (!job) return;
    const previous = seen.current.id === job.id ? seen.current.count : 0;
    const added = job.suggestions.flatMap((s, i) => i >= previous && s.quoteMatch !== 'approximate' && !s.reviewNotes?.length && !reviewProblems(data.project, job.suggestions, i).length ? [i] : []);
    const same = seen.current.id === job.id; setChecked(v => [...new Set([...(same ? v : []), ...added])]);
    if (!same) { setEditing(null); setFilter('all'); setAnswerOpen(false); setKeyword(''); } seen.current = { id: job.id, count: job.suggestions.length };
  }, [job?.id, job?.suggestions.length]);
  // 运行中每秒刷新一次，显示已用时间和预计剩余时间。
  useEffect(() => {
    if (job?.status !== 'running') { runStart.current = null; return; }
    if (runStart.current?.id !== job.id) runStart.current = { id: job.id, at: Date.now(), done: job.completed };
    const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer);
  }, [job?.id, job?.status]);

  const selected = job ? checked.filter(i => i < job.suggestions.length) : [];
  const blocked = job ? selected.flatMap(i => reviewProblems(data.project, job.suggestions, i, selected)) : [];
  const attention = (s: Suggestion, i: number) => s.quoteMatch === 'approximate' || !!s.reviewNotes?.length || (!!job && reviewProblems(data.project, job.suggestions, i).length > 0);
  const visible = useMemo(() => {
    if (!job) return [];
    const word = keyword.trim().toLowerCase();
    return job.suggestions.map((s, i) => ({ s, i })).filter(({ s, i }) => filter === 'all' ? true : filter === 'attention' ? attention(s, i) : s.type === filter)
      .filter(({ s }) => !word || [suggestionTitle(s, data.project), s.bio, s.summary, s.quote, s.group, ...(s.aliases || []), ...(s.participants || []).map(nameOf)].join(' ').toLowerCase().includes(word));
  }, [job, filter, keyword, data.project]);
  const groups = (['character', 'profile', 'relationship', 'event'] as const).map(type => ({ type, items: visible.filter(v => v.s.type === type) })).filter(g => g.items.length);
  const invoke = async (fn: () => Promise<void>) => { setBusy(true); setError(''); try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : '操作失败'); } finally { setBusy(false); } };
  const start = () => invoke(async () => {
    const request: AnalysisRequest = { task: task.trim(), from, to, mode, ...(focusId ? { focus: focusId } : {}) };
    const result = await bridge.startAnalysis(request); setActiveId(result.id); onJob(result); setStage('result'); setFilter('all');
  });
  const toggle = (i: number, on: boolean) => setChecked(v => on ? [...new Set([...v, i])] : v.filter(n => n !== i));
  const allIn = (items: { i: number }[]) => setChecked(v => [...new Set([...v, ...items.map(x => x.i)])]);
  const noneIn = (items: { i: number }[]) => setChecked(v => v.filter(n => !items.some(x => x.i === n)));
  // 冲突往往来自同名人物或缺失引用：逐轮剔除有问题的条目，而不是让用户逐条找。
  const dropConflicts = () => setChecked(current => {
    let next = [...current];
    for (let pass = 0; pass < 6; pass++) {
      const bad = new Set(next.filter(i => reviewProblems(data.project, job!.suggestions, i, next).length));
      if (!bad.size) break;
      next = next.filter(i => !bad.has(i));
    }
    return next;
  });
  const cleanOnly = () => job && setChecked(job.suggestions.flatMap((s, i) => attention(s, i) ? [] : [i]));

  if (stage === 'compose') return <div className="ai-panel">
    <div className="ai-scroll">
      <div className="ai-model-row">
        {data.settings.model ? <span className="model-chip ok"><span className="status-dot" />{data.settings.model}</span> : <span />}
        <span className="ai-model-actions">
          {!!data.jobs.length && <button className="text-button" onClick={() => setStage('result')}><History size={13} />上次结果</button>}
          {data.settings.model && <button className="text-button" onClick={onSettings}><Settings2 size={13} />设置</button>}
        </span>
      </div>
      {!data.settings.model && <button className="connect-callout" onClick={onSettings}><Settings2 size={19} /><span><strong>连接模型 API</strong><small>使用你自己的服务与密钥</small></span><ChevronRight size={16} /></button>}
      <ol className="ai-steps"><li className={task.trim() ? 'done' : 'current'}><span>1</span>选任务</li><li className={task.trim() ? 'current' : ''}><span>2</span>定范围</li><li><span>3</span>校对后入图</li></ol>
      <div className="task-grid">{TASKS.map(t => {
        const Icon = t.icon, active = t.portrait ? !!focusId : task === t.prompt && !focusId;
        return <button key={t.name} aria-label={t.name} className={`task-card ${active ? 'active' : ''}`} onClick={() => {
          if (t.portrait) {
            if (!selectedCharacter) { setError('先在图谱或列表里选中一个人物，再来做画像。'); return; }
            setFocusId(selectedCharacter.id); setTask(t.prompt); setMode('reading'); setError('');
          } else { setFocusId(null); setTask(t.prompt); setError(''); }
        }}><Icon size={16} /><strong>{t.name}</strong><small>{t.portrait ? (selectedCharacter ? `为「${selectedCharacter.name}」写画像` : '先在图谱中选中人物') : t.desc}</small></button>;
      })}</div>
      <textarea className="ai-input" aria-label="向 AI 助手提问" rows={3} value={task} onChange={e => { setTask(e.target.value); if (focusId) setFocusId(null); }} placeholder="也可以直接写下你想知道的事，例如：整理这几章的事件，补全林舟的经历…" />
      <div className="ai-range-row">
        <span>范围</span>
        <select aria-label="起始章节" value={from} onChange={e => { const v = Number(e.target.value); setFrom(v); if (v > to) setTo(v); }}>{Array.from({ length: maxChapter }, (_, i) => <option key={i} value={i + 1}>第 {i + 1} 章</option>)}</select>
        <span>至</span>
        <select aria-label="结束章节" value={to} onChange={e => { const v = Number(e.target.value); setTo(v); if (v < from) setFrom(v); }}>{Array.from({ length: maxChapter }, (_, i) => <option key={i} value={i + 1}>第 {i + 1} 章</option>)}</select>
        <button className="chip" onClick={() => { setFrom(currentChapter); setTo(currentChapter); }}>本章</button>
        <button className="chip" onClick={() => { setFrom(1); setTo(maxChapter); }}>全书</button>
      </div>
      {!focusId && <p className={`ai-range-size ${rangeChars > 60000 ? 'warn' : ''}`}>共 {to - from + 1} 章 · 约 {wan(rangeChars)} 字{estimate > 0 ? ` · 预计 ${estimate} 次请求` : ''}{rangeChars > 60000 ? '：范围较大，耗时更长、API 费用更高，建议分批整理。' : rangeChars === 0 ? '：所选范围没有导入正文。' : ''}</p>}
      <div className="ai-range-row">
        <span>依据</span>
        <div className="segmented mini" role="radiogroup" aria-label="整理模式"><button role="radio" aria-checked={mode === 'reading'} className={mode === 'reading' ? 'active' : ''} onClick={() => setMode('reading')}>只写原文明示</button><button role="radio" aria-checked={mode === 'creative'} disabled={!!focusId} className={mode === 'creative' ? 'active' : ''} onClick={() => setMode('creative')}>允许创作建议</button></div>
      </div>
      {focusId && <p className="ai-note">人物画像会把「{data.project.characters.find(c => c.id === focusId)?.name}」出现过的段落集中阅读一遍，输出可核对的六项判断，不会直接改写设定。</p>}
      <button className="button primary full" disabled={busy || running || !task.trim() || !data.settings.model || !data.desktop || from > to} onClick={start}><Sparkles size={15} />{running ? '正在理解故事…' : focusId ? '生成人物画像' : '开始整理'}<ArrowUp size={15} /></button>
      {!task.trim() && data.settings.model && <p className="ai-hint">先选一个任务卡片，或在输入框里写下问题。</p>}
      <ErrorMessage error={error} />
      <p className="ai-foot"><ShieldCheck size={12} />结果先进入待校对列表，确认后才写入图谱，写入后也可撤销。长章节自动分段并保留人物记忆；服务限流或网络抖动时会自动重试。</p>
    </div>
  </div>;

  if (!job) return <div className="ai-panel"><div className="ai-scroll"><p className="ai-lead">还没有分析记录。</p><button className="button primary full" onClick={() => setStage('compose')}><Plus size={15} />发起一次分析</button></div></div>;

  const sections = answerSections(job.answer || '');
  const startedAt = runStart.current?.id === job.id ? runStart.current : null;
  const elapsed = startedAt ? now - startedAt.at : 0, doneSince = startedAt ? job.completed - startedAt.done : 0;
  const eta = job.status === 'running' && doneSince > 0 && job.total > job.completed ? elapsed / doneSince * (job.total - job.completed) : 0;
  const attentionCount = job.suggestions.filter((s, i) => attention(s, i)).length;

  return <div className="ai-panel">
    <div className="ai-result-head">
      <div className="ai-result-title">
        <button className="icon-button" title="新建分析" onClick={() => { setStage('compose'); setError(''); }}><Plus size={16} /></button>
        <div><strong>{isPortrait ? `人物画像 · ${focus?.name || '人物'}` : job.task.slice(0, 26) || '分析'}</strong><small>第 {job.from}–{job.to} 章 · {new Date(job.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}{job.tokens > 0 ? ` · ${job.tokens.toLocaleString()} tokens` : ''}</small></div>
        <span className={`badge ${job.status === 'failed' ? 'warm' : job.status === 'running' ? 'live' : ''}`}>{statusNames[job.status]}</span>
      </div>
      {data.jobs.length > 1 && <select className="job-selector" aria-label="分析记录" value={job.id} onChange={e => setActiveId(e.target.value)}>{data.jobs.map(j => <option key={j.id} value={j.id}>{statusNames[j.status]} · {new Date(j.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · {(j.focus ? '画像 ' : '') + j.task.slice(0, 14)}（第 {j.from}{j.to !== j.from ? `–${j.to}` : ''} 章）</option>)}</select>}
      {(job.status === 'running' || job.total > 1) && <div className="ai-progress-row"><div className="job-progress"><div style={{ width: `${job.completed / Math.max(1, job.total) * 100}%` }} /></div><span>{job.completed}/{job.total} 段</span>{job.status === 'running' ? <button className="text-button" onClick={() => void invoke(async () => bridge.cancelAnalysis(job.id))}><Square size={11} />停止</button> : ['failed', 'cancelled'].includes(job.status) && <button className="text-button" onClick={() => void invoke(async () => onJob(await bridge.retryAnalysis(job.id)))}><RotateCcw size={12} />继续</button>}</div>}
      {job.status === 'running' && startedAt && <p className="ai-timing"><Clock3 size={11} />已用 {duration(elapsed)}{eta > 0 ? ` · 预计还需约 ${duration(eta)}` : ''}</p>}
      {job.current && <p className="ai-note">{job.current}</p>}
    </div>

    <div className="ai-body">
      {job.error && <div className="notice warm">{job.error}{['failed', 'cancelled'].includes(job.status) && ' 已完成的片段和候选都保留，点上方「继续」从中断处接着处理。'}</div>}
      {job.status === 'applied' && <div className="ai-applied"><CheckCheck size={18} /><div><strong>本次建议已写入图谱</strong><span>不满意可以点顶部的撤销按钮恢复。</span></div><button className="button secondary" onClick={() => { setStage('compose'); setError(''); }}><Plus size={14} />新分析</button></div>}
      {!isPortrait && !!job.coverage?.length && <details className="ai-coverage"><summary>正文覆盖 {job.coverage.filter(c => c.processed === c.total).length}/{job.coverage.length} 章{(job.rejected || 0) > 0 ? ` · 拦截 ${job.rejected} 条无效候选` : ''}</summary>{job.coverage.map(c => <div key={c.chapter}><span>第 {c.chapter} 章</span><progress value={c.processed} max={Math.max(1, c.total)} /><small>{Math.floor(c.processed / Math.max(1, c.total) * 100)}%</small></div>)}</details>}

      {!!job.answer && <section className="answer-block">
        <button className="answer-toggle" onClick={() => setAnswerOpen(!answerOpen)}><BookOpen size={14} />{isPortrait ? '整体判断' : '阅读与理解'}{sections.length > 1 && <small>{sections.length} 段</small>}{answerOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
        {sections.length <= 1 ? <p className={`answer-content ${answerOpen ? '' : 'clamped'}`}>{sections[0]?.text || job.answer}</p>
          : answerOpen ? <div className="answer-sections">{sections.map((s, i) => <details key={i} open={i === 0}><summary>{s.title || '总述'}</summary><p className="answer-content">{s.text}</p></details>)}</div>
          : <p className="answer-content clamped">{sections[0].text}</p>}
      </section>}

      {!!job.warnings.length && <details className="warnings"><summary><AlertCircle size={13} />{job.warnings.length} 条校验提示</summary>{job.warnings.map((w, i) => <p key={i}>{w}</p>)}</details>}

      {job.status === 'running' && !job.suggestions.length && <div className="ai-waiting"><span className="ai-waiting-dots"><i /><i /><i /></span><p>正在阅读原文。第一批候选出现后就可以边看边校对，不必等全部完成。</p></div>}

      {!!job.suggestions.length && <>
        <div className="ai-filter">
          <ListFilter size={13} />
          {([['all', `全部 ${job.suggestions.length}`], ['character', '人物'], ['profile', isPortrait ? '画像' : '设定'], ['relationship', '关系'], ['event', '事件'], ['attention', `待核对 ${attentionCount}`]] as [Filter, string][]).map(([key, label]) => <button key={key} className={`chip ${filter === key ? 'active' : ''} ${key === 'attention' && attentionCount ? 'warn' : ''}`} onClick={() => setFilter(key)}>{label}</button>)}
        </div>
        {job.suggestions.length > 8 && <label className="ai-search"><Search size={13} /><input aria-label="在候选中搜索" value={keyword} onChange={e => setKeyword(e.target.value)} placeholder="搜索人物、关系或事件…" />{keyword && <button className="text-button" onClick={() => setKeyword('')}>清除</button>}</label>}
        {isPortrait ? <div className="portrait-list">{visible.map(({ s, i }) => <article className={`portrait-card ${checked.includes(i) ? 'checked' : ''}`} key={i}>
          <div className="portrait-card-head"><input aria-label={`选择画像条目 ${i + 1}`} type="checkbox" disabled={job.status === 'applied' || job.status === 'running'} checked={checked.includes(i)} onChange={e => toggle(i, e.target.checked)} /><strong>{s.factLabel || '画像'}</strong><small>{s.kind === 'inferred' ? '据行为推断' : '原文明示'} · 第 {s.chapter} 章</small></div>
          <p className="portrait-text">{s.bio}</p>
          {s.quote && <blockquote>{s.quote}</blockquote>}
          {s.reviewNotes?.map((n, x) => <p className="review-note" key={x}>{n}</p>)}
          {job.status !== 'applied' && reviewProblems(data.project, job.suggestions, i).map((p, x) => <p className="inline-error" key={x}>{p}</p>)}
        </article>)}</div> : groups.map(g => {
          const open = !collapsed.includes(g.type), Icon = { character: Users, profile: UserRound, relationship: GitBranch, event: CalendarDays }[g.type];
          const chosen = g.items.filter(x => checked.includes(x.i)).length;
          return <section className="ai-group" key={g.type}>
            <header className="ai-group-head">
              <button onClick={() => setCollapsed(v => open ? [...v, g.type] : v.filter(x => x !== g.type))}>{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}<Icon size={14} /><strong>{typeNames[g.type]}</strong><span>{chosen}/{g.items.length}</span></button>
              <button className="text-button" disabled={job.status === 'applied' || job.status === 'running'} onClick={() => g.items.every(x => checked.includes(x.i)) ? noneIn(g.items) : allIn(g.items)}>{g.items.every(x => checked.includes(x.i)) ? '取消' : '全选'}</button>
            </header>
            {open && g.items.map(({ s, i }) => <article className={`ai-item ai-item-${s.type} ${checked.includes(i) ? 'checked' : ''} ${attention(s, i) ? 'attention' : ''}`} key={i}>
              <div className="ai-item-top">
                <input aria-label={`选择候选 ${i + 1}`} type="checkbox" disabled={job.status === 'applied' || job.status === 'running'} checked={checked.includes(i)} onChange={e => toggle(i, e.target.checked)} />
                <strong>{suggestionTitle(s, data.project)}</strong>
                {s.quoteMatch === 'approximate' && <small className="tag-warn">错字</small>}
                {s.kind === 'inferred' && <small className="tag-soft">推测</small>}
                {s.kind === 'creative' && <small className="tag-warn">创作</small>}
                <small className="tag-chapter">第 {s.chapter} 章</small>
              </div>
              {s.type === 'relationship' && <div className="ai-relation"><span>{nameOf(s.source)}</span><em>{s.directed ? <ArrowRight size={13} /> : <Minus size={13} />}{s.label}</em><span>{nameOf(s.target)}</span></div>}
              {s.type === 'character' && (s.group || !!s.aliases?.length) && <p className="ai-meta">{s.group && <span>分组：{s.group}</span>}{!!s.aliases?.length && <span>别名：{s.aliases.join('、')}</span>}</p>}
              {s.type === 'profile' && <p className="ai-meta"><span>补充到：{nameOf(s.characterId || s.name)}</span>{s.factLabel && <span>{s.factLabel}</span>}</p>}
              {s.type === 'event' && !!s.participants?.length && <div className="ai-people">{s.participants.map(ref => <span key={ref}>{nameOf(ref)}</span>)}</div>}
              {(s.bio || s.summary) && <p>{s.bio || s.summary}</p>}
              {s.quote && <blockquote>{s.quote}</blockquote>}
              {s.originalQuote && s.originalQuote !== s.quote && <small className="muted">模型引文：{s.originalQuote}</small>}
              {s.reviewNotes?.map((n, x) => <p className="review-note" key={x}>{n}</p>)}
              {(job.status === 'applied' ? [] : reviewProblems(data.project, job.suggestions, i)).map((p, x) => <p className="inline-error" key={x}>{p}</p>)}
              {job.status !== 'applied' && <button className="text-button" disabled={job.status === 'running'} onClick={() => setEditing(i)}>编辑</button>}
            </article>)}
          </section>;
        })}
        {!visible.length && <div className="panel-empty"><Check size={24} /><h3>这个筛选下没有条目</h3><p>{keyword ? '换个关键词试试。' : '换一个筛选，或回到「全部」。'}</p></div>}
      </>}
      {!job.suggestions.length && job.status === 'completed' && <p className="muted">本次没有数据修改建议。</p>}
      {job.status === 'completed' && job.suggestions.some((_, i) => reviewProblems(data.project, job.suggestions, i).some(p => p.includes('不存在'))) && <button className="button secondary full" disabled={busy} onClick={() => void invoke(async () => onJob(await bridge.repairDependencies(job.id)))}>用 API 修复缺失人物</button>}
    </div>

    {job.status !== 'applied' && !!job.suggestions.length && <footer className="ai-footer">
      <div className="ai-footer-info"><strong>已选 {selected.length} / {job.suggestions.length}</strong><button className="text-button" onClick={() => setChecked(selected.length === job.suggestions.length ? [] : job.suggestions.map((_, i) => i))}>{selected.length === job.suggestions.length ? '取消全选' : '全选'}</button>{attentionCount > 0 && <button className="text-button" title="只勾选不需要人工核对的候选" onClick={cleanOnly}>只选可靠项</button>}<button className="text-button" disabled={job.status === 'running'} onClick={() => setChecked(withDependencies(data.project, job.suggestions, selected))}>补齐依赖</button></div>
      {!!blocked.length && <p className="inline-error">{blocked.length} 条已选项存在冲突，暂时无法应用：{[...new Set(blocked)].slice(0, 1).join('')} <button className="text-button" onClick={dropConflicts}>排除冲突项</button></p>}
      <button className="button primary full" disabled={!selected.length || !!blocked.length || busy || job.status === 'running' || (data.project.revision !== job.baseRevision && !job.contentCompatible)} onClick={() => void invoke(async () => onApplied(await bridge.applySuggestions(job.id, selected, data.project.revision)))}><CheckCheck size={16} />应用 {selected.length} 条{isPortrait ? '到人物设定' : '建议'}</button>
      {job.status === 'running' && <p className="ai-footer-note">任务还在进行，可以先校对已出现的候选，完成后再应用。</p>}
      {data.project.revision !== job.baseRevision && !job.contentCompatible && <p className="inline-error">正文或设定已修改，请重新分析以保护最新内容。</p>}
    </footer>}

    <ErrorMessage error={error} />
    {editing !== null && job.suggestions[editing] && <SuggestionEditor key={`${job.id}-${editing}`} value={job.suggestions[editing]} project={data.project} onClose={() => setEditing(null)} onSave={async value => { onJob(await bridge.reviseSuggestion(job.id, editing, value)); setEditing(null); }} />}
  </div>;
}

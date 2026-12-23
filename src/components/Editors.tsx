import { useEffect, useRef, useState, type ReactNode, type FormEvent } from 'react';
import { X, Plus, Trash2, Upload, FileText, ShieldCheck, FolderOpen, BookOpen, Sparkles, LockKeyhole } from 'lucide-react';
import { type Character, type Relationship, type StoryEvent, type Project, type Fact, type Chapter, type ApiInput, type ApiSettings, type ApiCheck, type ImportedBook, type Suggestion, uid, parseNovel } from '../../core/model';
import { bridge } from '../bridge';

export function Modal({ title, subtitle, children, onClose, wide = false }: { title: string; subtitle?: string; children: ReactNode; onClose(): void; wide?: boolean }) {
  // 表单一旦被修改，按 Esc 或点遮罩时先确认，避免误触丢掉刚写的内容。
  const dirty = useRef(false), close = useRef(onClose);
  close.current = onClose;
  const requestClose = () => { if (!dirty.current || window.confirm('有尚未保存的修改，确定放弃吗？')) close.current(); };
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); requestClose(); } };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, []);
  const markDirty = (e: { target: EventTarget }) => { if ((e.target as HTMLElement).closest?.('form')) dirty.current = true; };
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) requestClose(); }}><section className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} onInput={markDirty} onChange={markDirty}>
    <header className="modal-head"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button className="icon-button" onClick={requestClose} title="关闭"><X size={19} /></button></header>{children}
  </section></div>;
}
export function FormActions({ onClose, busy = false, label = '保存修改' }: { onClose(): void; busy?: boolean; label?: string }) { return <footer className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>取消</button><button className="button primary" type="submit" disabled={busy}>{busy ? '正在保存…' : label}</button></footer>; }
export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) { return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>; }
export function ErrorMessage({ error }: { error: string }) { return error ? <div role="alert" className="inline-error">{error}</div> : null; }
function useSave(onSave: () => Promise<void>) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  return { busy, error, submit: async (e: FormEvent) => { e.preventDefault(); setBusy(true); setError(''); try { await onSave(); } catch (err) { setError(err instanceof Error ? err.message : '保存失败'); } finally { setBusy(false); } } };
}

export function CharacterEditor({ value, chapter, onSave, onClose }: { value?: Character; chapter: number; onSave(c: Character): Promise<void>; onClose(): void }) {
  const [form, setForm] = useState<Character>(() => value ? structuredClone(value) : { id: uid(), name: '', aliases: [], group: '未分组', chapter, locked: false, facts: [{ id: uid(), label: '生平概览', value: '', chapter, kind: 'creative', evidence: null }] });
  const [aliases, setAliases] = useState(form.aliases.map(a => a.name).join('，'));
  const save = useSave(() => onSave({ ...form, aliases: aliases.split(/[,，]/).map(v => v.trim()).filter(Boolean).map(name => ({ name, chapter: value?.aliases.find(a => a.name === name)?.chapter || form.chapter })), facts: form.facts.filter(f => f.value.trim()) }));
  const updateFact = (i: number, update: Partial<Fact>) => setForm(v => ({ ...v, facts: v.facts.map((f, j) => i === j ? { ...f, ...update } : f) }));
  return <Modal title={value ? `编辑人物 · ${value.name}` : '让一个人物走进故事'} subtitle="名字、经历，以及让这个人物与众不同的细节。" onClose={onClose}><form onSubmit={save.submit}>
    <div className="modal-body"><div className="form-row"><Field label="姓名"><input autoFocus required maxLength={80} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="人物姓名" /></Field><Field label="阵营 / 分组"><input maxLength={80} value={form.group} onChange={e => setForm({ ...form, group: e.target.value })} placeholder="例如：书院" /></Field></div>
    <Field label="别名 / 称呼" hint="用逗号分隔。新增称呼沿用人物首次出现章节。"><input value={aliases} onChange={e => setAliases(e.target.value)} placeholder="例如：阿舟，林公子" /></Field>
    <div className="form-row"><Field label="首次出现章节"><input type="number" min={1} max={100000} required value={form.chapter} onChange={e => setForm({ ...form, chapter: Number(e.target.value) })} /></Field><label className="check-field"><input type="checkbox" checked={form.locked} onChange={e => setForm({ ...form, locked: e.target.checked })} /><LockKeyhole size={15} />锁定 API 对此人物的修改</label></div>
    <div className="section-heading"><h3>人物设定与生平</h3><button type="button" className="text-button" onClick={() => setForm(v => ({ ...v, facts: [...v.facts, { id: uid(), label: '设定补充', value: '', chapter, kind: 'creative', evidence: null }] }))}><Plus size={14} />添加条目</button></div>
    {form.facts.map((fact, i) => <div className="fact-editor" key={fact.id}><div className="form-row"><input aria-label="设定标题" value={fact.label} required maxLength={80} onChange={e => updateFact(i, { label: e.target.value })} /><button className="icon-button danger" type="button" title="删除此条设定" onClick={() => setForm(v => ({ ...v, facts: v.facts.filter((_, j) => j !== i) }))}><Trash2 size={15} /></button></div><textarea aria-label="设定内容" rows={3} maxLength={12000} value={fact.value} onChange={e => updateFact(i, { value: e.target.value, evidence: null })} placeholder="写下这个人物的经历、性格或动机…" /><div className="form-row"><Field label="揭示章节"><input type="number" min={1} required value={fact.chapter} onChange={e => updateFact(i, { chapter: Number(e.target.value) })} /></Field><Field label="内容性质"><select value={fact.kind} onChange={e => updateFact(i, { kind: e.target.value as Fact['kind'] })}><option value="creative">作者设定</option><option value="explicit">原文明示</option><option value="inferred">个人推测</option></select></Field></div></div>)}
    <ErrorMessage error={save.error} /></div><FormActions onClose={onClose} busy={save.busy} label={value ? '保存人物' : '创建人物'} /></form></Modal>;
}

export function RelationshipEditor({ value, project, chapter, source, onSave, onClose }: { value?: Relationship; project: Project; chapter: number; source?: string; onSave(v: Relationship): Promise<void>; onClose(): void }) {
  const [form, setForm] = useState<Relationship>(() => value ? structuredClone(value) : { id: uid(), source: source || project.characters[0]?.id || '', target: project.characters.find(c => c.id !== (source || project.characters[0]?.id))?.id || '', label: '', directed: false, chapter, start: null, end: null, note: '', evidence: null });
  const save = useSave(() => onSave(form));
  return <Modal title={value ? '编辑关系' : '连接两个人物'} subtitle="关系可以随故事变化，也可以同时拥有不同含义。" onClose={onClose}><form onSubmit={save.submit}><div className="modal-body">
    <div className="form-row">{(['source', 'target'] as const).map((key, i) => <Field key={key} label={i ? '目标人物' : '起点人物'}><select required value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })}>{project.characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>)}</div>
    <Field label="关系名称"><input autoFocus required maxLength={80} value={form.label} onChange={e => setForm({ ...form, label: e.target.value })} placeholder="例如：旧友、师徒、同盟" /></Field>
    <label className="check-field"><input type="checkbox" checked={form.directed} onChange={e => setForm({ ...form, directed: e.target.checked })} />有方向的关系（起点 → 目标）</label>
    <div className="form-row"><Field label="从哪个故事阶段开始"><select value={form.start ?? ''} onChange={e => setForm({ ...form, start: e.target.value ? Number(e.target.value) : null })}><option value="">时间待定</option>{project.stages.map(t => <option key={t.order} value={t.order}>{t.label}</option>)}</select></Field><Field label="在哪个阶段之前结束"><select value={form.end ?? ''} onChange={e => setForm({ ...form, end: e.target.value ? Number(e.target.value) : null })}><option value="">未设置结束</option>{project.stages.map(t => <option key={t.order} value={t.order}>{t.label}</option>)}</select></Field></div>
    <Field label="揭示章节"><input type="number" min={1} required value={form.chapter} onChange={e => setForm({ ...form, chapter: Number(e.target.value) })} /></Field><Field label="关系说明"><textarea rows={3} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} placeholder="他们之间发生过什么？" /></Field><ErrorMessage error={save.error} />
  </div><FormActions onClose={onClose} busy={save.busy} /></form></Modal>;
}

export function EventEditor({ value, project, chapter, onSave, onClose }: { value?: StoryEvent; project: Project; chapter: number; onSave(v: StoryEvent): Promise<void>; onClose(): void }) {
  const [form, setForm] = useState<StoryEvent>(() => value ? structuredClone(value) : { id: uid(), title: '', summary: '', participants: [], chapter, storyTime: null, evidence: null });
  const save = useSave(() => onSave(form));
  return <Modal title={value ? '编辑事件' : '记下故事的转折'} subtitle="将一段经历与人物、时间联系起来。" onClose={onClose}><form onSubmit={save.submit}><div className="modal-body">
    <Field label="事件名称"><input autoFocus required value={form.title} maxLength={120} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="发生了什么？" /></Field><Field label="事件经过"><textarea rows={5} maxLength={12000} value={form.summary} onChange={e => setForm({ ...form, summary: e.target.value })} placeholder="描述经过、原因与结果…" /></Field>
    <div className="form-row"><Field label="揭示章节"><input required type="number" min={1} value={form.chapter} onChange={e => setForm({ ...form, chapter: Number(e.target.value) })} /></Field><Field label="故事发生阶段"><select value={form.storyTime ?? ''} onChange={e => setForm({ ...form, storyTime: e.target.value ? Number(e.target.value) : null })}><option value="">时间待定</option>{project.stages.map(t => <option key={t.order} value={t.order}>{t.label}</option>)}</select></Field></div>
    <div className="field"><span>参与人物</span><div className="participant-picker">{project.characters.map(c => <label key={c.id} className={`person-chip ${form.participants.includes(c.id) ? 'chosen' : ''}`}><input type="checkbox" checked={form.participants.includes(c.id)} onChange={e => setForm({ ...form, participants: e.target.checked ? [...form.participants, c.id] : form.participants.filter(id => id !== c.id) })} />{c.name}</label>)}</div></div><ErrorMessage error={save.error} />
  </div><FormActions onClose={onClose} busy={save.busy} /></form></Modal>;
}

export function ImportEditor({ file, onSave, onClose }: { file: ImportedBook; onSave(chapters: Chapter[], title: string): Promise<void>; onClose(): void }) {
  const [chapters, setChapters] = useState(() => file.chapters ?? parseNovel(file.text)), [selected, setSelected] = useState(0);
  const save = useSave(() => onSave(chapters, file.title || file.name));
  return <Modal wide title="导入小说" subtitle="先检查章节与正文。导入保存在本地，分析由你主动发起。" onClose={onClose}><form onSubmit={save.submit}><div className="modal-body"><div className="import-summary"><FileText size={25} /><div><strong>{file.name}</strong><span>{chapters.length} 个章节 · {file.text.length.toLocaleString()} 字符</span></div><span className="badge">{file.format || 'TXT'} · 本地解析</span></div>
    {!!file.warnings?.length && <div className="notice">{file.warnings.join('；')}</div>}<div className="import-preview"><nav>{chapters.map((c, i) => <button type="button" key={c.id} className={selected === i ? 'active' : ''} onClick={() => setSelected(i)}><span>{String(i + 1).padStart(2, '0')}</span>{c.title}</button>)}</nav><div><Field label="章节标题"><input value={chapters[selected]?.title || ''} required onChange={e => setChapters(v => v.map((c, i) => i === selected ? { ...c, title: e.target.value } : c))} /></Field><textarea aria-label="章节正文" className="source-editor" value={chapters[selected]?.text || ''} onChange={e => setChapters(v => v.map((c, i) => i === selected ? { ...c, text: e.target.value } : c))} /></div></div>
    <p className="muted">章节将追加到当前作品。建议先新建作品，再导入另一部小说。</p><ErrorMessage error={save.error} /></div><FormActions onClose={onClose} busy={save.busy} label="确认导入" /></form></Modal>;
}

export function ApiEditor({ settings, desktop, onSave, onClose }: { settings: ApiSettings; desktop: boolean; onSave(v: ApiInput): Promise<void>; onClose(): void }) {
  const [form, setForm] = useState<ApiInput>({ endpoint: settings.endpoint, model: settings.model, apiKey: '', maxTokens: settings.maxTokens, contextTokens: settings.contextTokens || 16384 });
  const [testing, setTesting] = useState(false), [check, setCheck] = useState<ApiCheck | null>(null);
  const save = useSave(() => onSave(form));
  return <Modal title="连接你的 AI 助手" subtitle="使用兼容 Chat Completions 的模型 API。" onClose={onClose}><form onSubmit={save.submit}><div className="modal-body">
    {!desktop && <div className="notice">当前为浏览器预览。请启动桌面版配置 API。</div>}
    <Field label="API 基础地址" hint="通常以 /v1 结尾；也支持填写完整的 /chat/completions 地址。"><input required type="url" value={form.endpoint} placeholder="https://your-provider.com/v1" onChange={e => setForm({ ...form, endpoint: e.target.value })} /></Field>
    <Field label="模型名称" hint={form.endpoint.includes('api.deepseek.com') ? 'DeepSeek V4.1 Flash 的 API 模型 ID 是 deepseek-flash。' : undefined}><input required value={form.model} placeholder="填写服务商提供的模型 ID" onChange={e => setForm({ ...form, model: e.target.value })} /></Field>
    <Field label="API 密钥" hint={settings.hasKey ? '已保存加密密钥。留空保留；更换地址后需要重新填写。' : '本机免密服务可以留空。'}><input type="password" autoComplete="off" value={form.apiKey} placeholder={settings.hasKey ? '已保存 · 输入以替换' : 'sk-…'} onChange={e => setForm({ ...form, apiKey: e.target.value })} /></Field>
    {settings.hasKey && <label className="check-field"><input type="checkbox" checked={!!form.clearKey} onChange={e => setForm({ ...form, clearKey: e.target.checked })} />清除已保存密钥</label>}
    <Field label="单次输出 token 上限"><input type="number" min={512} max={16000} required value={form.maxTokens} onChange={e => setForm({ ...form, maxTokens: Number(e.target.value) })} /></Field>
    <Field label="模型上下文容量" hint="填写服务商支持的 token 容量。应用会据此分段；输出截断或上下文超限时继续缩段，不截掉章节正文。"><input type="number" min={4096} max={262144} required value={form.contextTokens} onChange={e => setForm({ ...form, contextTokens: Number(e.target.value) })} /></Field>
    <div className="api-test-row"><button type="button" className="button secondary" disabled={testing || !desktop || !form.endpoint || !form.model} onClick={async () => { setTesting(true); setCheck(null); try { const result = await bridge.testApi(form); setCheck(result); } catch { setCheck({ ok: false, message: '配置无效或已保存的密钥无法读取，请检查配置。', model: form.model, elapsedMs: 0 }); } finally { setTesting(false); } }}>{testing ? '正在测试…' : '测试连接'}</button><small>只发送一条固定测试消息，不发送小说内容。可能产生少量 API 用量。</small></div>
    {check && <div className={`api-test-result ${check.ok ? '' : 'failed'}`} role="status">{check.message}<br />{check.model} · {check.elapsedMs} ms{check.status && ` · HTTP ${check.status}`}{check.tokens && ` · ${check.tokens} tokens`}</div>}
    <div className="privacy-note"><ShieldCheck size={19} /><p>密钥使用系统加密保存在本机，不进入项目备份。只有点击“开始整理”后，所选原文与相关设定才会发送给该服务。</p></div><ErrorMessage error={save.error} />
    </div><FormActions onClose={onClose} busy={save.busy} label="保存 API 配置" /></form></Modal>;
}

export function SuggestionEditor({ value, project, onSave, onClose }: { value: Suggestion; project: Project; onSave(s: Suggestion): Promise<void>; onClose(): void }) {
  const [form, setForm] = useState(() => structuredClone(value));
  const [aliases, setAliases] = useState(value.aliases?.join('，') || ''), [participants, setParticipants] = useState(value.participants?.join('，') || '');
  const save = useSave(() => onSave({ ...form, ...(form.type === 'character' && form.characterId ? { type: 'profile' as const, name: project.characters.find(c => c.id === form.characterId)?.name } : {}), ...(['character', 'profile'].includes(form.type) ? { aliases: aliases.split(/[,，]/).map(s => s.trim()).filter(Boolean) } : {}), ...(form.type === 'event' ? { participants: participants.split(/[,，]/).map(s => s.trim()).filter(Boolean) } : {}) }));
  const refInput = (key: 'source' | 'target' | 'characterId', label: string) => <Field label={label} hint="填写已有 ID、唯一姓名或待新增人物姓名。"><input required list="review-characters" value={form[key] || ''} onChange={e => setForm({ ...form, [key]: e.target.value })} /></Field>;
  return <Modal title="校对图谱候选" subtitle="修正姓名、人物引用与设定后再导入；修改会保存到本次审查记录。" onClose={onClose}><form onSubmit={save.submit}><div className="modal-body">
    <datalist id="review-characters">{project.characters.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}</datalist>
    {form.type === 'character' && <><Field label="候选姓名"><input required value={form.name || ''} maxLength={80} onChange={e => setForm({ ...form, name: e.target.value })} /></Field><Field label="合并到已有人物" hint="仅在原文能确认同一身份时选择；关系与事件引用会同步更新。"><select value={form.characterId || ''} onChange={e => setForm({ ...form, characterId: e.target.value || undefined })}><option value="">保留为新增人物</option>{project.characters.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}</select></Field><Field label="候选分组"><input value={form.group || ''} onChange={e => setForm({ ...form, group: e.target.value })} /></Field></>}
    {['character', 'profile'].includes(form.type) && <Field label="候选别名" hint="可记录原文里的错字变体，用逗号分隔；通用称呼不能作为身份依据。"><input value={aliases} onChange={e => setAliases(e.target.value)} /></Field>}
    {form.type === 'profile' && refInput('characterId', '补充设定的人物')}
    {(form.type === 'character' || form.type === 'profile') && <Field label="候选设定"><textarea required rows={4} value={form.bio || ''} onChange={e => setForm({ ...form, bio: e.target.value })} /></Field>}
    {form.type === 'relationship' && <><div className="form-row">{refInput('source', '关系起点')}{refInput('target', '关系终点')}</div><Field label="候选关系"><input required value={form.label || ''} onChange={e => setForm({ ...form, label: e.target.value })} /></Field><label className="check-field"><input type="checkbox" checked={!!form.directed} onChange={e => setForm({ ...form, directed: e.target.checked })} />有方向的关系</label></>}
    {form.type === 'event' && <><Field label="候选事件标题"><input required value={form.title || ''} onChange={e => setForm({ ...form, title: e.target.value })} /></Field><Field label="候选事件摘要"><textarea rows={3} value={form.summary || ''} onChange={e => setForm({ ...form, summary: e.target.value })} /></Field><Field label="候选参与人物" hint="用逗号分隔唯一姓名或 ID。"><input value={participants} onChange={e => setParticipants(e.target.value)} /></Field></>}
    {form.type === 'event' && <Field label="候选故事阶段"><select value={form.storyTime ?? ''} onChange={e => setForm({ ...form, storyTime: e.target.value ? Number(e.target.value) : null })}><option value="">时间待定</option>{project.stages.map(s => <option key={s.order} value={s.order}>{s.label}</option>)}</select></Field>}
    <Field label="候选揭示章节"><input required type="number" min={1} value={form.chapter} onChange={e => setForm({ ...form, chapter: Number(e.target.value) })} /></Field>
    <Field label="原文依据" hint="阅读整理必须能定位到所选章节；原文正文不会自动更改。"><textarea rows={3} value={form.quote} onChange={e => setForm({ ...form, quote: e.target.value })} /></Field>
    <ErrorMessage error={save.error} /></div><FormActions onClose={onClose} busy={save.busy} label="保存候选校对" /></form></Modal>;
}

export function StagesEditor({ project, onSave, onClose }: { project: Project; onSave(v: Project['stages']): Promise<void>; onClose(): void }) {
  const [text, setText] = useState(project.stages.map(s => s.label).join('\n'));
  const save = useSave(() => { const stages = text.split('\n').map(v => v.trim()).filter(Boolean).map((label, i) => ({ order: i + 1, label })); return onSave(stages); });
  return <Modal title="设置故事阶段" subtitle="每行一个阶段，按故事发生顺序排列。" onClose={onClose}><form onSubmit={save.submit}><div className="modal-body"><textarea className="stages-input" rows={9} value={text} onChange={e => setText(e.target.value)} /><p className="muted">已有事件按阶段编号关联。重命名保留编号；新增阶段请追加在末尾。</p><ErrorMessage error={save.error} /></div><FormActions onClose={onClose} busy={save.busy} /></form></Modal>;
}

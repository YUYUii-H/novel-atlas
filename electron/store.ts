import { DatabaseSync } from 'node:sqlite';
import { demoProject, emptyProject } from '../core/demo';
import { type Project, type Mutation, type Job, mutateProject, validateProject, applySuggestions, uid } from '../core/model';
import { projectContentHash } from './project-content';

export class Store {
  db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, title TEXT NOT NULL, updated_at TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS history (id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), before_body TEXT NOT NULL, after_body TEXT NOT NULL, undone INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), body TEXT NOT NULL);
    `);
    const version = this.getMeta('schema-version');
    if (version && version !== '1') throw new Error('数据库版本不兼容，请使用更新版本的叙间。');
    this.setMeta('schema-version', '1');
    if (!this.list().length) this.insert(demoProject());
    if (!this.getMeta('active-project')) this.setMeta('active-project', this.list()[0].id);
    for (const row of this.db.prepare('SELECT body FROM jobs').all()) {
      const job = JSON.parse(row.body as string) as Job;
      if (job.status === 'running') { job.status = 'failed'; job.error = '上次运行意外中断，可以继续未完成片段。'; this.saveJob(job); }
    }
  }
  close() { this.db.close(); }
  getMeta(key: string): string | undefined { return this.db.prepare('SELECT value FROM metadata WHERE key=?').get(key)?.value as string | undefined; }
  setMeta(key: string, value: string) { this.db.prepare('INSERT INTO metadata(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value); }
  list() { return this.db.prepare('SELECT id,title,updated_at AS updatedAt FROM projects ORDER BY updated_at DESC').all() as unknown as { id: string; title: string; updatedAt: string }[]; }
  get(id = this.getMeta('active-project')): Project {
    const row = this.db.prepare('SELECT body FROM projects WHERE id=?').get(id || '');
    if (!row) throw new Error('项目不存在');
    return validateProject(JSON.parse(row.body as string));
  }
  insert(p: Project) { validateProject(p); this.db.prepare('INSERT INTO projects(id,title,updated_at,body) VALUES(?,?,?,?)').run(p.id, p.title, p.updatedAt, JSON.stringify(p)); this.setMeta('active-project', p.id); return p; }
  create(title: string, demo = false) { const p = demo ? demoProject() : emptyProject(title); return this.insert(p); }
  import(input: unknown) { const p = validateProject(input); p.id = uid(); p.revision = 0; p.updatedAt = new Date().toISOString(); return this.insert(p); }
  switch(id: string) { this.get(id); this.setMeta('active-project', id); }
  update(p: Project) { this.db.prepare('UPDATE projects SET title=?,updated_at=?,body=? WHERE id=?').run(p.title, p.updatedAt, JSON.stringify(p), p.id); }
  commit(before: Project, after: Project, appliedJob?: Job) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.get(before.id).revision !== before.revision) throw new Error('保存冲突，请刷新后再试。');
      this.db.prepare('DELETE FROM history WHERE project_id=? AND undone=1').run(before.id);
      this.db.prepare('INSERT INTO history(project_id,before_body,after_body) VALUES(?,?,?)').run(before.id, JSON.stringify(before), JSON.stringify(after));
      this.update(after);
      if (appliedJob) this.saveJob({ ...appliedJob, status: 'applied' });
      // Bound history by count; each record is a complete recoverable project snapshot.
      this.db.prepare('DELETE FROM history WHERE project_id=? AND id NOT IN (SELECT id FROM history WHERE project_id=? ORDER BY id DESC LIMIT 40)').run(before.id, before.id);
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    return after;
  }
  mutate(command: Mutation, revision: number) { const before = this.get(); return this.commit(before, mutateProject(before, command, revision)); }
  historyState() { const id = this.get().id; return { canUndo: !!this.db.prepare('SELECT 1 FROM history WHERE project_id=? AND undone=0 LIMIT 1').get(id), canRedo: !!this.db.prepare('SELECT 1 FROM history WHERE project_id=? AND undone=1 LIMIT 1').get(id) }; }
  history(direction: 'undo' | 'redo', revision: number) {
    const before = this.get();
    if (before.revision !== revision) throw new Error('内容已更新，请重新尝试。');
    const row = this.db.prepare(`SELECT * FROM history WHERE project_id=? AND undone=? ORDER BY id ${direction === 'undo' ? 'DESC' : 'ASC'} LIMIT 1`).get(before.id, direction === 'undo' ? 0 : 1);
    if (!row) return before;
    const after = validateProject(JSON.parse(row[direction === 'undo' ? 'before_body' : 'after_body'] as string));
    after.revision = before.revision + 1; after.updatedAt = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try { this.update(after); this.db.prepare('UPDATE history SET undone=? WHERE id=?').run(direction === 'undo' ? 1 : 0, row.id!); this.db.exec('COMMIT'); }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
    return after;
  }
  jobs(projectId = this.get().id): Job[] { return this.db.prepare('SELECT body FROM jobs WHERE project_id=? ORDER BY rowid DESC LIMIT 30').all(projectId).map(r => JSON.parse(r.body as string)); }
  job(id: string): Job { const row = this.db.prepare('SELECT body FROM jobs WHERE id=?').get(id); if (!row) throw new Error('分析任务不存在'); return JSON.parse(row.body as string); }
  saveJob(job: Job) { this.db.prepare('INSERT INTO jobs(id,project_id,body) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(job.id, job.projectId, JSON.stringify(job)); }
  private baseContentHash(job: Job): string | undefined {
    if (job.baseContentHash) return job.baseContentHash;
    // Recover pre-upgrade reviews only from their actual saved base snapshot.
    for (const column of ['before_body', 'after_body']) {
      const row = this.db.prepare(`SELECT ${column} AS body FROM history WHERE project_id=? AND json_extract(${column}, '$.revision')=? ORDER BY id DESC LIMIT 1`).get(job.projectId, job.baseRevision);
      if (row) return projectContentHash(validateProject(JSON.parse(row.body as string)));
    }
    return undefined;
  }
  compatible(job: Job, p: Project, hash = projectContentHash(p)) {
    return job.projectId === p.id && (job.baseRevision === p.revision || this.baseContentHash(job) === hash);
  }
  reviewJobs(p = this.get()) {
    const hash = projectContentHash(p);
    return this.jobs(p.id).map(job => ({ ...job, contentCompatible: job.status !== 'applied' && this.compatible(job, p, hash) }));
  }
  alignReview(job: Job, p: Project) {
    const hash = projectContentHash(p);
    if (!this.compatible(job, p, hash)) throw new Error('审查后正文或设定已有修改，请重新分析以保护最新内容。仅调整节点位置不会使审查失效。');
    if (job.baseRevision !== p.revision) job.warnings = [...new Set([...job.warnings, '审查期间仅调整了画布布局；已保留最新节点位置，原审查结果仍可使用。'])];
    job.baseRevision = p.revision; job.baseContentHash = hash; job.contentCompatible = true;
    return job;
  }
  apply(jobId: string, indices: number[], revision: number) {
    const before = this.get(), job = this.job(jobId);
    if (before.revision !== revision) throw new Error('项目版本已变化，请刷新。');
    if (job.status === 'running') throw new Error('请等待分析完成，或取消后应用已有建议。');
    if (job.status === 'applied') throw new Error('这些建议已经应用，无需重复写入。');
    this.alignReview(job, before);
    return this.commit(before, applySuggestions(before, job, indices), job);
  }
}

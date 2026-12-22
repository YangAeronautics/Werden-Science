import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {Context} from '@deepseek-ai/cordis'
import * as workspace from '../src/index.ts'
import {DatabaseSync} from 'node:sqlite'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect,it} from 'vitest'
import {Facts} from '../src/facts.ts'

it('backs up v2 before replacing its supervisor index and admits a replacement after archival',()=>{
 const root=mkdtempSync(join(tmpdir(),'werden-v2-')),path=join(root,'store.db')
 try{
  const v2=new DatabaseSync(path);try{v2.exec(`CREATE TABLE session_bindings(id TEXT PRIMARY KEY,topic TEXT,node TEXT,doc TEXT NOT NULL);CREATE UNIQUE INDEX one_home ON session_bindings((1)) WHERE json_extract(doc,'$.role')='home';PRAGMA user_version=2;`);v2.prepare('INSERT INTO session_bindings VALUES (?,null,null,?)').run('s',JSON.stringify({sessionId:'s',topicId:null,nodeId:null,role:'home',parentSessionId:null,title:'original',presetId:'werden-supervisor'}))}finally{v2.close()}
  const facts=new Facts(path,()=>{});try{const old=facts.getBinding('s')!;expect(old.revision).toBeUndefined();facts.archiveBinding('s',0);facts.bindSession({...old,sessionId:'new'});expect(facts.listBindings().map(x=>x.sessionId)).toEqual(['new']);expect(facts.listBindings(true)).toHaveLength(2)}finally{facts.close()}
  const backup=new DatabaseSync(`${path}.v2.backup`,{readOnly:true});try{expect(backup.prepare('pragma user_version').get()?.user_version).toBe(2);expect(backup.prepare('select count(*) n from session_bindings').get()?.n).toBe(1)}finally{backup.close()}
 }finally{rmSync(root,{recursive:true,force:true})}
})

it('backs up v4 and preserves supervisor identity, pins and unique primary after restart', () => {
 const root=mkdtempSync(join(tmpdir(),'werden-v4-')), path=join(root,'facts.db')
 try {
  const seed=new Facts(path,()=>{})
  seed.close()
  const old={sessionId:'primary',topicId:':legacy-home:',title:'original',presetId:'werden-supervisor',revision:3,agentRevision:1,runtime:'dsh-native' as const}
  const db=new DatabaseSync(path)
  try {
    db.exec("DROP TABLE session_bindings; CREATE TABLE session_bindings(id TEXT PRIMARY KEY,topic TEXT,node TEXT,doc TEXT NOT NULL); CREATE UNIQUE INDEX one_home ON session_bindings((1)) WHERE json_extract(doc,'$.role')='home'; PRAGMA user_version=4;")
    db.prepare('INSERT INTO session_bindings VALUES (?,NULL,NULL,?)').run(old.sessionId,JSON.stringify({...old,topicId:null,nodeId:null,role:'home',parentSessionId:null}))
  } finally {db.close()}
  const migrated=new Facts(path,()=>{})
  try {
   expect(migrated.getBinding(old.sessionId)).toEqual(old)
   expect(()=>migrated.bindSession({...old,sessionId:'another'},{fresh:true})).toThrow(expect.objectContaining({code:'SUPERVISOR_SINGLETON'}))
   expect(()=>migrated.bindSession({...old,sessionId:'duplicate-primary'})).toThrow(expect.objectContaining({code:'SUPERVISOR_SINGLETON'}))
  } finally {migrated.close()}
  const backup=new DatabaseSync(`${path}.v4.backup`,{readOnly:true})
  try {expect(backup.prepare('PRAGMA user_version').get()?.user_version).toBe(4)} finally {backup.close()}
  const reopened=new Facts(path,()=>{})
  try {expect(reopened.listBindings().map(b=>b.sessionId)).toEqual(['primary']); expect(reopened.getBinding('primary')).toEqual(old)} finally {reopened.close()}
 } finally {rmSync(root,{recursive:true,force:true})}
})

it('migrates v12 duplicate active topic supervisors into one singleton and archives older duplicates', () => {
 const root = mkdtempSync(join(tmpdir(), 'werden-v12-sup-')), path = join(root, 'facts.db')
 try {
  const seed = new Facts(path, () => {})
  seed.upsertTopic({ id: 't1', slug: 'topic-1', title: 'Topic 1', phase: 'ideating', updatedAt: 1 })
  seed.bindSession({ sessionId: 'sup-old', topicId: 't1', presetId: 'werden-supervisor', title: '小准旧会话', state: 'active' })
  seed.close()

  // Simulate legacy v12 schema where additionalSupervisor=true bypassed one_topic_supervisor
  const v12 = new DatabaseSync(path)
  try {
    v12.exec(`
      DROP INDEX IF EXISTS one_topic_supervisor;
      CREATE UNIQUE INDEX one_topic_supervisor ON session_bindings(topic_id)
        WHERE preset_id='werden-supervisor' AND coalesce(json_extract(doc,'$.state'),'active')!='archived'
        AND coalesce(json_extract(doc,'$.additionalSupervisor'),0)=0;
      PRAGMA user_version=12;
    `)
    const oldRow = JSON.parse(String(v12.prepare('SELECT doc FROM session_bindings WHERE id=?').get('sup-old')?.doc))
    v12.prepare('UPDATE session_bindings SET doc=? WHERE id=?').run(JSON.stringify({ ...oldRow, updatedAt: 100 }), 'sup-old')
    v12.prepare('INSERT INTO session_bindings VALUES (?,?,?,?,?)').run(
      'sup-recent',
      't1',
      'werden-supervisor',
      null,
      JSON.stringify({ ...oldRow, sessionId: 'sup-recent', title: '小准最近会话', updatedAt: 500, additionalSupervisor: true }),
    )
  } finally { v12.close() }

  const upgraded = new Facts(path, () => {})
  try {
    expect(upgraded.listBindings().map(b => b.sessionId)).toEqual(['sup-recent'])
    expect(upgraded.getBinding('sup-recent')?.state).toBe('active')
    expect((upgraded.getBinding('sup-recent') as { additionalSupervisor?: boolean })?.additionalSupervisor).toBeUndefined()
    expect(upgraded.getBinding('sup-old', true)?.state).toBe('archived')
    expect(() => upgraded.bindSession({ sessionId: 'sup-third', topicId: 't1', presetId: 'werden-supervisor', title: '新小准', state: 'active' }, { fresh: true }))
      .toThrow(expect.objectContaining({ code: 'SUPERVISOR_SINGLETON' }))
  } finally { upgraded.close() }
 } finally { rmSync(root, { recursive: true, force: true }) }
})

it('upgrades the v1 fact database without losing existing topics, bindings, effects or event cursor',()=>{
 const root=mkdtempSync(join(tmpdir(),'werden-migrate-')),dir=join(root,'.werden'),path=join(dir,'werden.db');mkdirSync(dir)
 try{const v1=new DatabaseSync(path);try{v1.exec(`CREATE TABLE topics(id TEXT PRIMARY KEY,slug TEXT NOT NULL UNIQUE,doc TEXT NOT NULL);CREATE TABLE session_bindings(id TEXT PRIMARY KEY,topic TEXT,node TEXT,doc TEXT NOT NULL);CREATE TABLE effects(id TEXT PRIMARY KEY,doc TEXT NOT NULL);CREATE TABLE events(seq INTEGER PRIMARY KEY AUTOINCREMENT,type TEXT NOT NULL,payload TEXT NOT NULL);PRAGMA user_version=1;`)
 v1.prepare('INSERT INTO topics VALUES (?,?,?)').run('t','old',JSON.stringify({id:'t',slug:'old',title:'Original',phase:'surveying',updatedAt:1}));v1.prepare('INSERT INTO session_bindings VALUES (?,?,?,?)').run('s','t',null,JSON.stringify({sessionId:'s',presetId:'werden-supervisor',role:'topic',topicId:'t',nodeId:null,parentSessionId:null,title:'Original'}));v1.prepare('INSERT INTO effects VALUES (?,?)').run('op',JSON.stringify({opId:'op',kind:'relay',status:'pending',payload:{sessionId:'s'},attempts:0,nextAttemptAt:0,result:null}));v1.exec("INSERT INTO events VALUES(27,'legacy','{}')")
 }finally{v1.close()}
 const upgraded=new Facts(path,()=>{});try{expect(upgraded.snapshot().topics[0]?.title).toBe('Original');expect(upgraded.getBinding('s')?.topicId).toBe('t');expect(upgraded.getOperation('op')?.status).toBe('pending');expect(upgraded.appendEvent('next',{}).seq).toBe(28)}finally{upgraded.close()}
 const backup=new DatabaseSync(`${path}.backup`,{readOnly:true});try{expect(backup.prepare('pragma user_version').get()?.user_version).toBe(1);expect(backup.prepare('select max(seq) n from events').get()?.n).toBe(27)}finally{backup.close()}
 }finally{rmSync(root,{recursive:true,force:true})}
})


it('backs up v5 and preserves file IDs, placements, edges and topic-only session metadata', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-v5-'))
  const path = workspace.resolveSciencePath(root, 'database')
  const active = randomUUID(), pending = randomUUID()
  let ctx = new Context()
  try {
    mkdirSync(join(root, '.werden'))
    const db = new DatabaseSync(path)
    try {
      db.exec(`PRAGMA journal_mode=WAL; PRAGMA user_version=5;
        CREATE TABLE topics(id TEXT PRIMARY KEY,slug TEXT NOT NULL UNIQUE,doc TEXT NOT NULL);
        CREATE TABLE nodes(id TEXT PRIMARY KEY,topic TEXT REFERENCES topics(id),doc TEXT,UNIQUE(id,topic));
        CREATE TABLE edges(id TEXT PRIMARY KEY,src TEXT REFERENCES nodes(id),dst TEXT REFERENCES nodes(id),doc TEXT);
        CREATE TABLE object_refs(id TEXT PRIMARY KEY,topic TEXT REFERENCES topics(id),node TEXT UNIQUE,kind TEXT,state TEXT,FOREIGN KEY(node,topic) REFERENCES nodes(id,topic));
        CREATE TABLE session_bindings(id TEXT PRIMARY KEY,topic TEXT REFERENCES topics(id),node TEXT,doc TEXT,FOREIGN KEY(node,topic) REFERENCES nodes(id,topic));
        CREATE TABLE events(seq INTEGER PRIMARY KEY AUTOINCREMENT,type TEXT NOT NULL,payload TEXT NOT NULL);
        INSERT INTO events VALUES(12,'legacy','{}');`)
      for (const id of ['t1', 't2']) db.prepare('INSERT INTO topics VALUES (?,?,?)').run(id, id, JSON.stringify({ id, slug: id, title: id, phase: 'surveying', updatedAt: 1 }))
      for (const [id, topicId, kind, title] of [['legacy-active', 't1', 'literature', 'Survey'], ['legacy-pending', 't2', 'presentation', 'Slides']]) {
        db.prepare('INSERT INTO nodes VALUES (?,?,?)').run(id!, topicId!, JSON.stringify({ id, topicId, kind, title, position: { x: 2.25, y: -1 }, revision: 7, status: 'idle', updatedAt: 1, artifactPaths: ['previous/report.md'] }))
      }
      db.prepare('INSERT INTO object_refs VALUES (?,?,?,?,?)').run(active, 't1', 'legacy-active', 'survey', 'active')
      db.prepare('INSERT INTO object_refs VALUES (?,?,?,?,?)').run(pending, 't2', 'legacy-pending', 'deck', 'pending')
      db.prepare('INSERT INTO edges VALUES (?,?,?,?)').run('e', 'legacy-active', 'legacy-pending', JSON.stringify({ id: 'e', fromNodeId: 'legacy-active', toNodeId: 'legacy-pending', relation: 'inspires', crossTopic: true, revision: 3 }))
      db.prepare('INSERT INTO session_bindings VALUES (?,?,?,?)').run('s', 't2', 'legacy-pending', JSON.stringify({ sessionId: 's', topicId: 't2', nodeId: 'legacy-pending', role: 'node', title: 'Pinned', presetId: 'werden-presentation', state: 'pending', agentRevision: 1, revision: 4 }))
      const objectDir = join(root, 'objects', active)
      for (const dir of ['draft', 'assets', 'versions']) mkdirSync(join(objectDir, dir), { recursive: true })
      writeFileSync(join(objectDir, 'object.json'), JSON.stringify({ id: active, kind: 'survey', status: 'active', body: {}, draftRevision: 2, currentVersion: 0 }))
      writeFileSync(join(objectDir, 'draft', 'report.md'), 'Original bytes')
      await ctx.plugin(workspace, { dataRoot: root }).await()
    } finally { db.close() }
    const ws = ctx.werdenWorkspace
    expect(ws.latestEventSeq()).toBe(13)
    expect(ws.eventsSince(12)).toEqual([{ seq: 13, type: 'object-ready', payload: { objectId: pending, state: 'active' } }])
    expect(ws.getBinding('s')).toEqual({ sessionId: 's', topicId: 't2', title: 'Pinned', presetId: 'werden-presentation', state: 'pending', agentRevision: 1, revision: 4 })
    expect(ws.objectForNode('legacy-active')).toBe(active)
    expect(ws.snapshot('t1').nodes[0]?.artifactPaths).toEqual(['previous/report.md'])
    expect(ws.objectPlacements('t1')).toEqual([{ topicId: 't1', objectId: active, role: 'primary', x: 2.25, y: -1, revision: 7 }])
    expect(ws.topicObjectSnapshot('t2')).toMatchObject({
      objects: [{ objectId: pending, kind: 'deck', title: 'Slides', activeReferenceCount: 1 }],
      objectEdges: [{ id: 'e', fromObjectId: active, toObjectId: pending, relation: 'inspires', revision: 3 }],
      ghostObjects: [{ objectId: active, title: 'Survey', originTopicId: 't1' }],
    })
    await expect(ctx.werdenObjects.read(active, 'report.md')).resolves.toBe('Original bytes')
    expect(readFileSync(join(root, 'objects', pending, 'object.json'), 'utf8')).toContain(pending)
    const backup = new DatabaseSync(`${path}.v5.backup`, { readOnly: true })
    try {
      expect(backup.prepare('PRAGMA user_version').get()?.user_version).toBe(5)
      expect(backup.prepare('SELECT state FROM object_refs WHERE id=?').get(pending)?.state).toBe('pending')
      expect(backup.prepare('SELECT node FROM session_bindings WHERE id=?').get('s')?.node).toBe('legacy-pending')
    } finally { backup.close() }
    await ctx.fiber.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
    const reopened = new DatabaseSync(path, { readOnly: true })
    try {
      expect(reopened.prepare('PRAGMA user_version').get()?.user_version).toBe(workspace.WORKSPACE_SCHEMA_VERSION)
      expect(reopened.prepare('PRAGMA foreign_key_check').all()).toEqual([])
      expect(reopened.prepare("SELECT name FROM sqlite_schema WHERE name IN ('nodes','object_refs','edges')").all()).toEqual([])
    } finally { reopened.close() }
    ctx = new Context()
    await ctx.plugin(workspace, { dataRoot: root }).await()
    expect(ctx.werdenWorkspace.latestEventSeq()).toBe(13)
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

it('upgrades v7 to v10 with working-doc and decision tables and a v7 backup', () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-v7-'))
  const path = join(root, '.werden', 'werden.db')
  mkdirSync(join(root, '.werden'), { recursive: true })
  try {
    const v7 = new DatabaseSync(path)
    try {
      v7.exec(`CREATE TABLE topics(id TEXT PRIMARY KEY,slug TEXT NOT NULL UNIQUE,doc TEXT NOT NULL);
        INSERT INTO topics VALUES ('t1','diffusion',json_object('id','t1','slug','diffusion','title','扩散','phase','surveying','updatedAt',0));
        PRAGMA user_version=7;`)
    } finally { v7.close() }
    const facts = new Facts(path, () => {})
    try {
      expect(facts.workingDocs.list({ topicId: 't1' })).toEqual([])
      expect(facts.workingDocs.create({
        topicId: 't1', kind: 'note', title: '迁移后可用', text: '正文',
        origin: { sessionId: 's1', presetId: 'werden-supervisor' },
      })).toMatchObject({ topicId: 't1', kind: 'note', revision: 1 })
    } finally { facts.close() }
    const backup = new DatabaseSync(`${path}.v7.backup`, { readOnly: true })
    try { expect(backup.prepare('PRAGMA user_version').get()?.user_version).toBe(7) } finally { backup.close() }
    const upgraded = new DatabaseSync(path, { readOnly: true })
    try {
      expect(upgraded.prepare('PRAGMA user_version').get()?.user_version).toBe(workspace.WORKSPACE_SCHEMA_VERSION)
      expect(upgraded.prepare("SELECT name FROM sqlite_schema WHERE name IN ('working_docs','working_docs_fts')").all()).toHaveLength(2)
      expect(upgraded.prepare("SELECT name FROM sqlite_schema WHERE name='object_decisions'").all()).toHaveLength(1)
      expect(upgraded.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    } finally { upgraded.close() }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('upgrades an existing v8 root to v10 without replaying the graph migration', () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-v8-'))
  const path = join(root, '.werden', 'werden.db')
  mkdirSync(join(root, '.werden'), { recursive: true })
  try {
    // The released v8 schema has no working-doc tables and no legacy `topic` column.
    const v8 = new DatabaseSync(path)
    try {
      v8.exec(`CREATE TABLE topics(id TEXT PRIMARY KEY,slug TEXT NOT NULL UNIQUE,doc TEXT NOT NULL);
        CREATE TABLE objects(id TEXT PRIMARY KEY, kind TEXT NOT NULL, origin_topic_id TEXT NOT NULL REFERENCES topics(id),
          state TEXT NOT NULL CHECK(state IN ('pending','active','archived')), doc TEXT NOT NULL, legacy_node_id TEXT UNIQUE);
        CREATE TABLE topic_objects(topic_id TEXT NOT NULL REFERENCES topics(id), object_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
          role TEXT NOT NULL CHECK(role IN ('primary','shared')), x REAL NOT NULL, y REAL NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
          PRIMARY KEY(topic_id,object_id));
        CREATE TABLE session_bindings(id TEXT PRIMARY KEY, topic_id TEXT NOT NULL REFERENCES topics(id), preset_id TEXT NOT NULL,
          parent_session_id TEXT, doc TEXT NOT NULL);
        INSERT INTO topics VALUES ('t1','diffusion',json_object('id','t1','slug','diffusion','title','扩散','phase','surveying','updatedAt',0));
        INSERT INTO objects VALUES ('o1','survey','t1','active',json_object('id','o1','kind','survey','title','综述','draftRevision',0,'currentVersion',0,'status','active'),NULL);
        INSERT INTO topic_objects VALUES ('t1','o1','primary',0,0,1);
        PRAGMA user_version=8;`)
    } finally { v8.close() }
    const facts = new Facts(path, () => {})
    try {
      expect(facts.workingDocs.list({ topicId: 't1' })).toEqual([])
      expect(facts.objectIds('t1')).toEqual(['o1'])
      expect(facts.transaction(() => facts.snapshot('t1').nodes)).toHaveLength(0)
    } finally { facts.close() }
    const backup = new DatabaseSync(`${path}.v8.backup`, { readOnly: true })
    try { expect(backup.prepare('PRAGMA user_version').get()?.user_version).toBe(8) } finally { backup.close() }
    const upgraded = new DatabaseSync(path, { readOnly: true })
    try {
      expect(upgraded.prepare('PRAGMA user_version').get()?.user_version).toBe(workspace.WORKSPACE_SCHEMA_VERSION)
      expect(upgraded.prepare("SELECT name FROM sqlite_schema WHERE name IN ('working_docs','working_docs_fts')").all()).toHaveLength(2)
      expect(upgraded.prepare("SELECT name FROM sqlite_schema WHERE name='object_decisions'").all()).toHaveLength(1)
      // Replaying the graph migration would have renamed the new-shape bindings table and dropped its index.
      expect(upgraded.prepare("SELECT name FROM sqlite_schema WHERE name='legacy_session_bindings'").all()).toEqual([])
      expect(upgraded.prepare("SELECT name FROM sqlite_schema WHERE name='one_topic_supervisor'").all()).toHaveLength(1)
      expect(upgraded.prepare("SELECT state FROM objects WHERE id='o1'").get()?.state).toBe('active')
      expect(upgraded.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    } finally { upgraded.close() }
    // Re-opening an already upgraded root is a no-op.
    const again = new Facts(path, () => {})
    try { expect(again.objectIds('t1')).toEqual(['o1']) } finally { again.close() }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

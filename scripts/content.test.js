const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {parsePosts,cleanBody,parseDate}=require('./content');
const {parseCSV}=require('./csv');
const {build}=require('./build');
const root=path.resolve(__dirname,'..');
const categories=['화장품/미용','생활/건강','식품','가구/인테리어','디지털/가전'].map((name,i)=>({name,slug:String(i)}));
const columns=['슬러그','카테고리','제목','원고(본문)','썸네일','쇼핑링크'];
const extra=['메타설명','작성일','수정일','관련글','출처','검색의도','검수상태','제품명'];
const encode=rows=>rows.map(r=>r.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\n')+'\n';
const good=['test','생활/건강','상품 설명','<p>보관 조건과 사용할 환경을 확인하는 상세 안내입니다.</p>','https://example.com/image.jpg','https://naver.me/example'];
const baseline=fs.readFileSync(path.join(root,'data/sheet.csv'),'utf8');
const baselineRows=parseCSV(baseline);
const identity=JSON.parse(fs.readFileSync(path.join(root,'data/identity.json'),'utf8'));
const noWarnings={onWarning:()=>{}};
function fixture(t){
  const dir=fs.mkdtempSync(path.join(root,'.build-test-'));
  fs.cpSync(path.join(root,'templates'),path.join(dir,'templates'),{recursive:true});
  fs.cpSync(path.join(root,'scripts/client'),path.join(dir,'scripts/client'),{recursive:true});
  fs.mkdirSync(path.join(dir,'data'),{recursive:true});
  fs.copyFileSync(path.join(root,'data/identity.json'),path.join(dir,'data/identity.json'));
  fs.writeFileSync(path.join(dir,'data/sheet.csv'),baseline);
  fs.copyFileSync(path.join(root,'favicon.svg'),path.join(dir,'favicon.svg'));
  t.after(()=>{
    const resolved=path.resolve(dir);
    if(path.dirname(resolved)!==root||!path.basename(resolved).startsWith('.build-test-'))throw new Error('Unsafe fixture cleanup');
    fs.rmSync(resolved,{recursive:true,force:true});
  });
  return dir;
}
function snapshot(dir){
  const result={};
  const walk=p=>{for(const e of fs.readdirSync(p,{withFileTypes:true})){const f=path.join(p,e.name);if(e.isDirectory())walk(f);else result[path.relative(dir,f)]=crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');}};
  for(const name of ['posts','category','assets','index.html','sitemap.xml','rss.xml','robots.txt','data/sheet.csv','data/content-history.json']){
    const f=path.join(dir,name);if(!fs.existsSync(f))continue;if(fs.statSync(f).isDirectory())walk(f);else result[name]=crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  }
  return result;
}
const readHistory=dir=>JSON.parse(fs.readFileSync(path.join(dir,'data/content-history.json'),'utf8'));

test('CSV quotes, embedded newlines and malformed input',()=>{
  assert.deepEqual(parseCSV('\uFEFF"a","b"\r\n"x\nq","a""b"'),[['a','b'],['x\nq','a"b']]);
  assert.throws(()=>parseCSV('a,b\n"unterminated'));
});
test('required A:F validation remains strict',()=>{
  for(const rows of [[columns],[columns,good.slice(0,5)],[columns,good,good],[columns,[good[0],'다른 분류',...good.slice(2)]]])assert.throws(()=>parsePosts(encode(rows),categories));
});
test('G:N can be absent, blank, or missing from the end of a new row',()=>{
  for(const rows of [[columns,good],[[...columns,...extra],[...good,...Array(8).fill('')]],[[...columns,...extra],good],[[...columns,...Array(8).fill('')],good]]){
    const p=parsePosts(encode(rows),categories,null,noWarnings)[0];assert.ok(p.desc.includes('상품 설명'));assert.equal(p.productName,good[2]);assert.equal(p.publishedAt,'');assert.equal(p.modifiedAt,'');assert.deepEqual(p.sources,[]);
  }
});
test('invalid optional data does not create new manual work or fictional sources/dates',()=>{
  const values=['<script>bad</script>','2026-02-31','nonsense','missing,self','not JSON','','anything',''];
  const p=parsePosts(encode([[...columns,...extra],[...good,...values]]),categories,null,noWarnings)[0];
  assert.equal(p.descriptionMode,'automatic');assert.equal(p.publishedAt,'');assert.equal(p.modifiedAt,'');assert.deepEqual(p.sources,[]);assert.deepEqual(p.related,[]);
  assert.throws(()=>parseDate('2026-02-31T12:00:00Z','date'));
});
test('provided metadata and exact known dates survive A:F-only exports',()=>{
  const initial=parsePosts(encode([[...columns,...extra],[...good,'직접 관리한 요약','2026-11-01','2026-11-02','','[]','','','원래 제품명']]),categories,null,{seed:true,...noWarnings});
  const p=parsePosts(encode([columns,good]),categories,null,{history:initial.history,...noWarnings})[0];
  assert.equal(p.desc,'직접 관리한 요약');assert.equal(p.productName,'원래 제품명');assert.equal(p.publishedAt,'2026-11-01');assert.equal(p.modifiedAt,'2026-11-02');
});
test('content changes refresh stale metadata and do not invent authoring dates',()=>{
  const input=encode([[...columns,...extra],[...good,'이전 원고의 요약','','2026-11-02','','[]','','','예전 상품명']]);
  const first=parsePosts(input,categories,null,{seed:true,...noWarnings});
  const changed=[...good];changed[2]='수정한 상품 설명';changed[3]='<p>변경한 본문에 맞는 설치 위치와 유지 관리 조건을 설명합니다.</p>';
  const second=parsePosts(encode([columns,changed]),categories,null,{history:first.history,now:'2026-12-07T12:00:00.000Z',...noWarnings});
  assert.ok(second[0].desc.includes('변경한 본문'));assert.equal(second[0].productName,changed[2]);assert.equal(second[0].modifiedAt,'');assert.equal(second[0].publishedAt,'');
  assert.equal(second.history.posts.test.events[0].type,'content-change-observed');assert.equal(second.history.posts.test.events[0].observedAt,'2026-12-07T12:00:00.000Z');
  const again=parsePosts(encode([columns,changed]),categories,null,{history:second.history,now:'2026-12-07T13:00:00.000Z',...noWarnings});
  assert.equal(again[0].desc,second[0].desc);assert.equal(again[0].modifiedAt,'');assert.deepEqual(again.history,second.history);
});
test('automatic related links require matching purpose and body relevance',()=>{
  const make=(slug,title,body)=>[slug,'디지털/가전',title,'<p>'+body+'</p>',good[4],good[5]];
  const body='작은 손에 맞는 버티컬 마우스입니다. 손목 각도와 버튼 위치를 확인하고 블루투스 연결 환경에서 그립을 비교합니다.';
  const rows=[columns,make('mouse-a','버티컬 마우스 작은 손 연결 가이드',body),make('mouse-b','버티컬 마우스 작은 손 그립 비교',body),make('tablet','대화면 태블릿 필기용', '대화면 패널에서 펜으로 필기하고 문서를 읽는 제품입니다.')];
  const posts=parsePosts(encode(rows),categories,null,noWarnings);
  assert.ok(posts[0].related.includes('mouse-b'));assert.ok(!posts[0].related.includes('tablet'));assert.deepEqual(posts[2].related,[]);
  const firstRows=[[...columns,...extra],[...rows[1],'','','','mouse-b','','','',''],[...rows[2],...Array(8).fill('')],[...rows[3],...Array(8).fill('')]];
  const first=parsePosts(encode(firstRows),categories,null,{seed:true,...noWarnings});
  const changed=firstRows.map(r=>r.slice());changed[2][2]='대화면 태블릿';changed[2][3]='<p>펜으로 문서를 작성하고 영상과 필기를 확인하는 대화면 화면입니다.</p>';
  const second=parsePosts(encode(changed),categories,null,{history:first.history,...noWarnings});assert.ok(!second[0].related.includes('mouse-b'));
});
test('automatic summaries remain unique when introductions match',()=>{
  const p=parsePosts(encode([columns,good,['second',good[1],'다른 제품',...good.slice(3)]]),categories,null,noWarnings);
  assert.notEqual(p[0].desc,p[1].desc);
});
test('sanitizer and protected article/affiliate identity remain enforced',()=>{
  const html=cleanBody('<p onclick=alert(1)>안내</p><script>alert(1)</script><iframe src="https://x.test"></iframe><a href="java&#x73;cript:alert(1)" onmouseover=alert(1)>링크</a><!-- SHOPPING_BOX_MIDDLE -->');
  assert.ok(!/onclick|onmouseover|javascript|<script|<iframe/i.test(html));assert.ok(html.includes('SHOPPING_BOX_MIDDLE'));
  const locked={posts:[{slug:'test',category:good[1],image:good[4],affiliateLink:good[5]}]};
  assert.throws(()=>parsePosts(encode([columns,[...good.slice(0,5),'https://different.example/']]),categories,locked),/보존/);
  const rows=baselineRows.map(r=>r.slice());rows[1][2]+=' 변경';assert.throws(()=>parsePosts(encode(rows),categories,identity),/보호된/);
});
test('protected article keeps the established meta-description fallback and no added related links',()=>{
  const post=parsePosts(baseline,categories,identity,{seed:true,...noWarnings})[0];
  const original=post.paragraphs[0];assert.equal(post.desc,original.length>150?original.slice(0,150).trim()+'…':original);assert.deepEqual(post.related,[]);
});

test('integration: existing 124 articles build with SEO and manual metadata preserved',async t=>{
  const dir=fixture(t),result=await build({root:dir,csv:baseline});assert.equal(result.posts,124);assert.equal(result.pages,130);
  const history=readHistory(dir);const post=parsePosts(baseline,categories,identity,{history,...noWarnings})[1];
  assert.equal(post.desc,baselineRows[2][6]);assert.equal(post.modifiedAt,baselineRows[2][8]);
  assert.equal(fs.readFileSync(path.join(dir,'data/sheet.csv'),'utf8'),baseline);
  assert.equal(history.posts[identity.posts[0].slug].events.length,0);
});
test('integration: a new A:F-only article creates page 125, canonical, search, sitemap and related links',async t=>{
  const dir=fixture(t),rows=baselineRows.map(r=>r.slice());
  const original=rows.find(r=>r[0]==='logitech-lift-vertical-mouse-review-guide');
  rows.push(['a-f-only-new-article',original[1],'로지텍 LIFT 버티컬 마우스 작은 손 비교',original[3],good[4],good[5]]);
  const result=await build({root:dir,csv:encode(rows)});assert.equal(result.posts,125);
  const html=fs.readFileSync(path.join(dir,'posts/a-f-only-new-article.html'),'utf8');
  assert.ok(html.includes('https://secret-general-store.vercel.app/posts/a-f-only-new-article.html'));
  assert.ok(html.includes('함께 살펴볼 기록'));
  const json=JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);assert.ok(json.description);assert.equal(json.datePublished,undefined);assert.equal(json.dateModified,undefined);assert.equal(json.citation,undefined);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'assets/search-index.json'))).length,125);
});
test('integration: a standalone A:F-only dataset builds without metadata columns or a previous snapshot',async t=>{
  const dir=fixture(t);fs.unlinkSync(path.join(dir,'data/sheet.csv'));
  const result=await build({root:dir,csv:encode(baselineRows.map(r=>r.slice(0,6)))});assert.equal(result.posts,124);
  const history=readHistory(dir);assert.equal(Object.values(history.posts).filter(p=>p.metadata.publishedAt||p.metadata.modifiedAt).length,0);
  const rss=fs.readFileSync(path.join(dir,'rss.xml'),'utf8');assert.ok(!rss.includes('<pubDate>'));
});
test('integration: editing only A:F refreshes derived metadata, persists changes and stays stable on repeat builds',async t=>{
  const dir=fixture(t);await build({root:dir,csv:baseline});
  const rows=baselineRows.map(r=>r.slice(0,6));const index=rows.findIndex(r=>r[0]==='samsung-sm-m1300q-wireless-vertical-mouse-analysis');
  rows[index][2]='삼성 SM-M1300Q 버티컬 마우스 연결과 그립 확인';
  rows[index][3]='<h2>연결 환경 확인</h2><p>삼성 버티컬 마우스의 블루투스 연결과 수신기 연결을 비교하고 작은 손의 그립 위치를 확인하는 변경된 안내입니다.</p>';
  const csv=encode(rows),slug=rows[index][0];await build({root:dir,csv,now:'2026-12-07T14:00:00.000Z'});
  const h1=readHistory(dir),meta=h1.posts[slug].metadata;assert.ok(meta.description.includes('변경된 안내'));assert.equal(meta.modifiedAt,'');assert.equal(h1.posts[slug].events.at(-1).type,'content-change-observed');
  const after=snapshot(dir);await build({root:dir,csv,now:'2026-12-07T15:00:00.000Z'});assert.deepEqual(readHistory(dir),h1);assert.deepEqual(snapshot(dir),after);
});
test('integration: invalid live sheet/HTTP errors fail without falling back to the valid cache or replacing output',async t=>{
  const dir=fixture(t);await build({root:dir,csv:baseline});const before=snapshot(dir);
  const invalid=baselineRows.map(r=>r.slice());invalid[2][5]='';const csv=encode(invalid);
  await assert.rejects(()=>build({root:dir,fetchImpl:async()=>({ok:true,text:async()=>csv})}),/쇼핑링크/);assert.deepEqual(snapshot(dir),before);
  await assert.rejects(()=>build({root:dir,fetchImpl:async()=>({ok:false,status:503})}),/HTTP 503/);assert.deepEqual(snapshot(dir),before);
  const input=path.join(dir,'invalid.csv');fs.writeFileSync(input,csv);
  const child=spawnSync(process.execPath,[path.join(root,'scripts/build.js'),'--root',dir,'--input',input],{encoding:'utf8'});
  assert.equal(child.status,1);assert.match(child.stderr,/\[build failed\].*쇼핑링크/);assert.match(child.stderr,/캐시는 교체하지 않았습니다/);assert.ok(!child.stdout.includes('[done]'));assert.deepEqual(snapshot(dir),before);
});
test('integration: a failure after rendering preserves pages, cache and metadata journal',async t=>{
  const dir=fixture(t);await build({root:dir,csv:baseline});const before=snapshot(dir);
  await assert.rejects(()=>build({root:dir,csv:baseline,failBeforeCommit:true}),/검증용 실패/);assert.deepEqual(snapshot(dir),before);
  assert.equal(fs.readdirSync(dir).some(n=>n.startsWith('.build-stage-')),false);
});

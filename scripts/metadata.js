const crypto = require('node:crypto');

const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const optionalColumns = ['메타설명','작성일','수정일','관련글','출처','검색의도','제품명'];
const derivedColumns = ['메타설명','수정일','관련글','검색의도','제품명'];
const clip = (s, n) => s.length <= n ? s : s.slice(0, n-1).trimEnd()+'…';

function automaticDescription(post) {
  if(post.protected){
    const original=post.paragraphs[0]||post.bodyText;
    return original.length>150?original.slice(0,150).trim()+'…':original;
  }
  const paragraphs=post.paragraphs.filter(s=>s.length>15);
  const summary=paragraphs.join(' ') || post.bodyText;
  const label=clip(post.title,65);
  return clip(summary.startsWith(post.title) ? summary : label+' — '+summary,160);
}

function productType(p) {
  // Category alone or a shared brand does not establish relevance.
  const s=(p.title+' '+p.productName+' '+p.slug).toLowerCase();
  const rules=[
    ['vertical-mouse',/버티컬|vertical|\blift\b/],['mouse',/마우스|mouse|superlight/],['keyboard',/키보드|keyboard|keys|mk295|mk540/],['headset',/헤드셋|headset/],['monitor',/모니터|monitor/],['tablet',/태블릿|갤럭시\s*탭|galaxy-tab/],
    ['air-fryer',/에어프라이어|air-fryer/],['fan',/선풍기|purefan|pure-fan/],['humidifier',/가습기|humidifier/],['chair',/의자|chair|duoback/],['mattress',/매트리스|mattress/],['bed-frame',/침대프레임|침대\s*프레임|bed-frame|bed-storage/],
    ['spread',/잼|땅콩버터|스프레드|jam|peanut-butter|spread/],['noodle',/두부면|두유면|noodle/],['sauce',/소스|케첩|케찹|쌈장|고추장|드레싱|마요네즈|sauce|ketchup|ssamjang|gochujang|mustard|dressing|mayonnaise/],['sweetener',/알룰로스|시럽|유자청|매실청|allulose|syrup|yuzu|maesil/],['snack',/쿠키|초코볼|아이스|젤리|푸딩|현미|cookie|icebar|icecream|gummy|pudding|choco|chip/],
    ['serum',/세럼|serum/],['moisturizer',/크림|로션|lotion|cream|lipid/],['mouthwash',/가글|구강청결|리스테린|mouthwash|listerine/]
  ];
  if(p.cat.name==='생활/건강' && /로얄캐닌|royal-canin/.test(s)) {
    const species=/recovery|리커버리/.test(s)?'both':/cat|feline|고양이|캣|키튼/.test(s)?'cat':'dog';
    const purpose=/유리너리|urinary/.test(s)?'urinary':/레날|renal/.test(s)?'renal':/가스트로|gastro/.test(s)?'digestive':/덴탈|dental/.test(s)?'dental':/세타이어티|웨이트|satiety|weight/.test(s)?'weight':/키튼|마더|스타터|kitten|mother|starter|baby/.test(s)?'growth':/회복|리커버리|recovery/.test(s)?'recovery':'daily';
    return 'pet-'+species+'-'+purpose;
  }
  return rules.find(([,re])=>re.test(s))?.[0] || '';
}

const stop = new Set(['구매','확인','선택','제품','사용','상품','가이드','특징','관리','관련','주의','사항','경우','필요','비교','설명','소개','기준','조건','로얄캐닌','마이노멀','로지텍','스킨수티컬즈','듀오백','올바른침대','스테나','삼성','royal','canin','mynormal','logitech','review','curation','analysis','honest','guide']);
function terms(text) {
  const result=[];
  for(const word of text.toLowerCase().match(/[a-z0-9]+(?:-[a-z0-9]+)*|[가-힣]{2,}/g)||[]) {
    if(stop.has(word)||word.length<2)continue;
    result.push(word);
    if(/^[가-힣]+$/.test(word)&&word.length>3)for(let i=0;i<word.length-1;i++) {const part=word.slice(i,i+2);if(!stop.has(part))result.push(part);}
  }
  return result;
}

function autoRelated(posts) {
  const documentFrequency=new Map();
  const frequencies=posts.map(p=>{
    const f=new Map();
    for(const [text,weight] of [[p.title,4],[p.productName,4],[p.bodyText,1]])for(const t of terms(text))f.set(t,(f.get(t)||0)+weight);
    for(const term of f.keys())documentFrequency.set(term,(documentFrequency.get(term)||0)+1);
    return f;
  });
  const vectors=frequencies.map(f=>{
    const v=new Map();let length=0;
    for(const [t,n] of f){const weight=(1+Math.log(n))*Math.log(1+posts.length/(documentFrequency.get(t)||1));v.set(t,weight);length+=weight*weight;}
    const scale=Math.sqrt(length)||1;for(const [t,n]of v)v.set(t,n/scale);return v;
  });
  const types=posts.map(productType);
  const result=new Map();
  posts.forEach((p,i)=>{
    if(p.protected || !types[i]){result.set(p.slug,[]);return;}
    const ranked=[];
    posts.forEach((q,j)=>{
      if(i===j||q.protected||p.cat.name!==q.cat.name||types[i]!==types[j])return;
      let similarity=0;for(const [term,weight]of vectors[i])similarity+=weight*(vectors[j].get(term)||0);
      // Require evidence from title/product/body, beyond a matching product class.
      if(similarity>=0.18)ranked.push({slug:q.slug,similarity});
    });
    ranked.sort((a,b)=>b.similarity-a.similarity||a.slug.localeCompare(b.slug));
    result.set(p.slug,ranked.slice(0,2).map(r=>r.slug));
  });
  return result;
}

function deriveMetadata(posts, { history={version:1,posts:{}}, now=new Date().toISOString(), seed=false }={}) {
  if(history.version!==1||!history.posts||typeof history.posts!=='object')throw new Error('변경 기록 파일 형식이 올바르지 않습니다.');
  const entries={};
  for(const p of posts) {
    const previous=history.posts[p.slug];
    p.coreHash=digest(p.core);
    const changed=!!previous && previous.coreHash!==p.coreHash;
    const stale=new Set(previous?.staleColumns || []);
    const sheet={};
    for(const key of optionalColumns) {
      sheet[key]=p.presentColumns.has(key)?(p.input[key]||''):(previous?.sheet?.[key]||'');
      if(previous && sheet[key]!==previous.sheet?.[key])stale.delete(key);
      else if(changed && derivedColumns.includes(key) && (key!=='제품명'||previous.title!==p.title))stale.add(key);
    }
    const usable=key=>!stale.has(key)?sheet[key]:'';
    p.productName=usable('제품명')||p.title;
    const suppliedDescription=p.parseOptionalDescription(usable('메타설명'));
    p.desc=suppliedDescription||automaticDescription(p);
    p.descriptionMode=suppliedDescription?'provided':'automatic';
    p.excerpt=clip(p.desc,110);
    p.publishedAt=p.parseOptionalDate(sheet.작성일,'작성일')||previous?.metadata?.publishedAt||'';
    p.modifiedAt=p.parseOptionalDate(usable('수정일'),'수정일')||(!changed&&!stale.has('수정일')?previous?.metadata?.modifiedAt:'')||'';
    if(p.publishedAt&&p.modifiedAt&&+new Date(p.modifiedAt)<+new Date(p.publishedAt)){p.warn('수정일이 작성일보다 빨라 수정일을 생략합니다.');p.modifiedAt='';}
    // No exact authoring/edit timestamp is inferred from build time or file mtimes.
    // Observation timestamps belong only to the change journal, never SEO dates.
    p.intent=usable('검색의도')||'';
    p.sources=p.parseOptionalSources(sheet.출처);
    p.relatedInput=usable('관련글');
    const events=(previous?.events||[]).slice();
    if(!seed && (!previous||changed))events.push({type:previous?'content-change-observed':'first-observed',observedAt:now,...(previous?{beforeHash:previous.coreHash}:{}),afterHash:p.coreHash});
    entries[p.slug]={coreHash:p.coreHash,title:p.title,sheet,staleColumns:[...stale],events,firstObservedAt:previous?.firstObservedAt||(!seed?now:''),metadata:{}};
  }
  const suggested=autoRelated(posts),slugs=new Set(posts.map(p=>p.slug));
  const changedTargets=new Set(posts.filter(p=>history.posts[p.slug]&&history.posts[p.slug].coreHash!==p.coreHash).map(p=>p.slug));
  const descriptions=new Map();
  for(const p of posts) {
    const explicit=[...new Set(p.relatedInput.split(',').map(s=>s.trim()).filter(Boolean))];
    const targetChanged=explicit.some(s=>changedTargets.has(s)) && history.posts[p.slug]?.sheet?.관련글===entries[p.slug].sheet.관련글;
    if(targetChanged){entries[p.slug].staleColumns=[...new Set([...entries[p.slug].staleColumns,'관련글'])];}
    const valid=explicit.filter(s=>s!==p.slug&&slugs.has(s)&&!targetChanged);
    if(targetChanged)p.warn('연결 대상 원고가 바뀌어 관련 글을 다시 계산했습니다.');
    else if(valid.length!==explicit.length)p.warn('없는 글·자기 자신을 가리키는 관련 글 항목을 제외했습니다.');
    p.related=p.protected?[]:[...new Set([...valid,...(suggested.get(p.slug)||[])])].slice(0,4);
    p.relatedMode=valid.length?'provided-and-automatic':'automatic';
    if(descriptions.has(p.desc)) {
      // An automatic summary must not require a hand-written exception for twins.
      p.desc=clip(p.title,65)+' — '+clip(p.desc,90);
      if(descriptions.has(p.desc))p.desc=clip(p.desc,130)+' ['+p.slug+']';
      p.desc=clip(p.desc,240);p.excerpt=clip(p.desc,110);
    }
    descriptions.set(p.desc,p.slug);
    entries[p.slug].metadata={description:p.desc,productName:p.productName,related:p.related,publishedAt:p.publishedAt,modifiedAt:p.modifiedAt};
    delete p.parseOptionalDate;delete p.parseOptionalSources;delete p.parseOptionalDescription;delete p.warn;
  }
  Object.defineProperty(posts,'history',{value:{version:1,posts:entries},enumerable:false});
  return posts;
}

module.exports={deriveMetadata,automaticDescription,autoRelated};

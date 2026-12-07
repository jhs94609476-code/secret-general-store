const crypto = require('node:crypto');
const sanitizeHtml = require('sanitize-html');
const { parseCSV } = require('./csv');
const { deriveMetadata } = require('./metadata');

const normalizeSlug = value => String(value || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
const stripTags = value => sanitizeHtml(String(value), { allowedTags: [], allowedAttributes: {} })
  .replace(/&#(x[0-9a-f]+|\d+);/gi,(_,code)=>{const n=code[0].toLowerCase()==='x'?parseInt(code.slice(1),16):Number(code);return n>=0&&n<=0x10ffff?String.fromCodePoint(n):'';})
  .replace(/&(nbsp|quot|apos|lt|gt|amp);/g,(_,name)=>({nbsp:' ',quot:'"',apos:"'",lt:'<',gt:'>',amp:'&'})[name]).replace(/\s+/g, ' ').trim();
const digest = value => crypto.createHash('sha256').update(value).digest('hex');

function httpUrl(value, label) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error(`${label}: HTTP(S) URL이 필요합니다.`);
  return value;
}

function parseDate(value, label) {
  if (!value) return '';
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) throw new Error(`${label}: ISO 날짜가 필요합니다.`);
  const date = new Date(value);
  if (!Number.isFinite(+date) || new Date(value.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)!==value.slice(0,10)) throw new Error(`${label}: 유효하지 않은 날짜입니다.`);
  if (date > new Date(Date.now() + 86400000)) throw new Error(`${label}: 미래 날짜를 사용할 수 없습니다.`);
  return value;
}

function cleanBody(body) {
  // Preserve the placement instruction separately from user-supplied markup.
  const marker = 'SGS_SHOPPING_MARKER_7B9D';
  if (body.includes(marker)) throw new Error('본문에 예약된 문자열이 포함되어 있습니다.');
  return sanitizeHtml(body.replace(/<!--\s*SHOPPING_BOX_MIDDLE\s*-->/g, marker), {
    allowedTags: ['p','h2','h3','h4','ul','ol','li','strong','em','b','i','br','blockquote','a','img','figure','figcaption','table','thead','tbody','tr','th','td','span','div','section','code','pre','sup','sub'],
    allowedAttributes: { a:['href','title','target','rel'], img:['src','alt','title','width','height','loading','decoding','referrerpolicy'], '*':['class','id'], th:['scope','colspan','rowspan'], td:['colspan','rowspan'] },
    allowedSchemes: ['http','https'], allowProtocolRelative: false,
    transformTags: {
      a: (tag, attrs) => {
        const next = { ...attrs };
        // Affiliate declarations belong only on shopping links; editorial citations are ordinary references.
        if (/^https?:/i.test(next.href || '')) { next.target = '_blank'; next.rel = 'noopener noreferrer'; }
        else { delete next.target; delete next.rel; }
        return { tagName: tag, attribs: next };
      }
    }
  }).replaceAll(marker, '<!-- SHOPPING_BOX_MIDDLE -->');
}

function parsePosts(csv, categories, identity = null, options = {}) {
  const rows = parseCSV(csv);
  if (rows.length < 2) throw new Error('CSV에 게시글이 없습니다.');
  const head = rows[0].map(h => h.trim());
  const named=head.filter(Boolean);
  if (new Set(named).size !== named.length) throw new Error('CSV 헤더가 중복되었습니다.');
  const required = ['슬러그','카테고리','제목','원고(본문)','썸네일','쇼핑링크'];
  for (const key of required) if (!head.includes(key)) throw new Error(`CSV 컬럼 누락: ${key}`);
  const byCategory = new Map(categories.map(c => [c.name.replace(/\s/g, ''), c]));
  const seen = new Set();
  const posts = rows.slice(1).map((row, i) => {
    if (row.length > head.length && row.slice(head.length).some(v=>v.trim())) throw new Error(`${i+2}행: 헤더 밖에 값이 있습니다.`);
    if(head.some((name,j)=>!name&&(row[j]||'').trim()))throw new Error(`${i+2}행: 이름 없는 열에 값이 있습니다.`);
    const data = Object.fromEntries(head.filter(Boolean).map(h => [h, (row[head.indexOf(h)]||'').trim()]));
    for(const key of required)if(!data[key])throw new Error(`${i+2}행: ${key} 값이 필요합니다.`);
    const slug = normalizeSlug(data.슬러그);
    if (!slug || !data.제목 || !data['원고(본문)']) throw new Error(`${i+2}행: 슬러그·제목·본문이 필요합니다.`);
    if (seen.has(slug)) throw new Error(`${i+2}행: 중복 슬러그 ${slug}`);
    seen.add(slug);
    const cat = byCategory.get(data.카테고리.replace(/\s/g, ''));
    if (!cat) throw new Error(`${i+2}행: 알 수 없는 카테고리`);
    const body = cleanBody(data['원고(본문)']);
    const bodyText=stripTags(body);
    if(!bodyText)throw new Error(`${i+2}행 ${slug}: 안전하게 표시할 본문이 없습니다.`);
    const warn=message=>(options.onWarning||console.warn)(`[metadata] ${slug}: ${message}`);
    return { slug, cat, title:data.제목, body, rawBody:row[head.indexOf('원고(본문)')], image:httpUrl(data.썸네일, `${slug} 썸네일`), link:httpUrl(data.쇼핑링크, `${slug} 쇼핑링크`),
      core:required.map(key=>data[key].replace(/\r\n/g,'\n')),input:data,presentColumns:new Set(named),bodyText,
      paragraphs:[...body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m=>stripTags(m[1])),
      protected:!!identity?.posts.find(p=>p.slug===slug)?.protected,
      minutes:Math.max(1,Math.round(bodyText.length/500)),warn,
      parseOptionalDescription:value=>{if(!value)return '';if(value.length>240||/<[^>]+>/.test(value)){warn('메타 설명 형식을 확인할 수 없어 본문에서 자동 생성합니다.');return '';}return value;},
      parseOptionalDate:(value,label)=>{try{return parseDate(value,`${slug} ${label}`);}catch(error){warn(`${label} 형식을 확인할 수 없어 해당 입력을 사용하지 않습니다.`);return '';}},
      parseOptionalSources:value=>{
        if(!value)return [];
        try{const list=JSON.parse(value);if(!Array.isArray(list))throw new Error('not array');return list.filter(s=>{try{if(!s||typeof s.title!=='string'||!s.title.trim())throw new Error('title');httpUrl(s.url,'출처');if(s.checkedAt)parseDate(s.checkedAt,'출처 확인일');return true;}catch{warn('형식을 확인할 수 없는 출처 항목을 제외했습니다.');return false;}});}
        catch{warn('출처 형식을 확인할 수 없어 출처 메타데이터를 생략합니다.');return [];}
      }
    };
  });
  if(identity) {
    if(posts.length < identity.posts.length) throw new Error('기존 게시글 수가 감소했습니다. 삭제는 별도 승인이 필요합니다.');
    for(const old of identity.posts) {
      const p=posts.find(p=>p.slug===old.slug);
      if(!p || p.link!==old.affiliateLink || p.image!==old.image || p.cat.name!==old.category) throw new Error(`${old.slug}: 보존 대상 URL·링크·이미지·카테고리가 바뀌었습니다.`);
      if(old.protected && (p.title!==old.title || digest(p.rawBody.replace(/\r\n/g,'\n'))!==old.bodySha256)) throw new Error(`${old.slug}: 보호된 원고가 변경되었습니다.`);
    }
  }
  return deriveMetadata(posts,options);
}
module.exports = { parsePosts, cleanBody, normalizeSlug, parseDate, stripTags };

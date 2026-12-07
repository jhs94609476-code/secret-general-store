const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function validateOutput(root, posts, siteUrl) {
  const files=['index.html',...['posts','category'].flatMap(dir=>fs.readdirSync(path.join(root,dir)).filter(n=>n.endsWith('.html')).map(n=>dir+'/'+n))];
  const sitemap=fs.readFileSync(path.join(root,'sitemap.xml'),'utf8');
  const urls=[...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(m=>m[1].replace(/&amp;/g,'&'));
  if(urls.length!==files.length||new Set(urls).size!==urls.length)throw new Error('사이트맵 URL 수 또는 중복 오류');
  const descriptions=new Set();
  let links=0;
  for(const file of files){
    const html=fs.readFileSync(path.join(root,file),'utf8');
    const expected=siteUrl+'/'+(file==='index.html'?'':file);
    if(!urls.includes(expected))throw new Error(`사이트맵 누락: ${file}`);
    const canonical=[...html.matchAll(/<link\b[^>]*rel="canonical"[^>]*href="([^"]+)"/g)];
    if(canonical.length!==1||canonical[0][1]!==expected)throw new Error(`canonical 오류: ${file}`);
    if(/\{\{[^}]+\}\}/.test(html))throw new Error(`미치환 변수: ${file}`);
    for(const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)){
      if(m[1].includes('application/ld+json'))JSON.parse(m[2]);else if(!/\bsrc=/.test(m[1]))new vm.Script(m[2]);
    }
    const markup=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'').replace(/<style\b[^>]*>[\s\S]*?<\/style>/g,'');
    if(/href="#"/.test(markup))throw new Error(`미완성 링크: ${file}`);
    for(const m of markup.matchAll(/\b(?:href|src)="([^"]*)"/g)){
      const value=m[1].replace(/&amp;/g,'&');if(!value||/^(?:data:|mailto:|tel:)/.test(value))continue;
      const u=new URL(value,expected);if(u.origin!==new URL(siteUrl).origin)continue;
      const relative=decodeURIComponent(u.pathname).replace(/^\//,'')||'index.html';
      const target=path.resolve(root,relative);
      if(!target.startsWith(path.resolve(root)+path.sep)||!fs.existsSync(target))throw new Error(`내부 링크 오류: ${file} → ${value}`);
      links++;
    }
    if(file.startsWith('posts/')){
      const slug=path.basename(file,'.html');const p=posts.find(p=>p.slug===slug);
      const description=(html.match(/<meta name="description" content="([^"]*)"/)||[])[1];
      if(!description||descriptions.has(description))throw new Error(`중복·빈 설명: ${file}`);
      descriptions.add(description);
      if(!html.includes(p.link.replace(/&/g,'&amp;')))throw new Error(`제휴 링크 누락: ${file}`);
      const count=[...html.matchAll(/<h1\b/g)].length;if(count!==1)throw new Error(`H1 오류: ${file}`);
    }
  }
  if(fs.readdirSync(path.join(root,'posts')).filter(f=>f.endsWith('.html')).length!==posts.length)throw new Error('게시글 개수 불일치');
  JSON.parse(fs.readFileSync(path.join(root,'assets/search-index.json'),'utf8'));
  return {posts:posts.length,pages:files.length,internalReferences:links,uniqueDescriptions:descriptions.size};
}
module.exports={validateOutput};

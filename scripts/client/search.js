(function () {
  'use strict';
  var script = document.currentScript;
  var root = new URL('../', script.src);
  var inputs = Array.from(document.querySelectorAll('[data-site-search]'));
  var dataPromise;
  var box = document.createElement('div');
  box.id = 'site-search-results';
  box.className = 'site-search-results';
  box.setAttribute('role', 'listbox');
  box.hidden = true;
  document.body.appendChild(box);
  var current = null, selected = -1, revision = 0;

  function hide() {
    revision++;
    box.hidden = true;
    inputs.forEach(function (input) { input.setAttribute('aria-expanded','false'); input.removeAttribute('aria-activedescendant'); });
  }
  function position(input) {
    var r=input.getBoundingClientRect();
    var width=Math.min(Math.max(r.width,300),window.innerWidth-24);
    box.style.width=width+'px';
    box.style.left=Math.max(12,Math.min(r.left,window.innerWidth-width-12))+'px';
    box.style.top=(r.bottom+6)+'px';
    box.style.maxHeight=Math.max(100,Math.min(360,window.innerHeight-r.bottom-18))+'px';
  }
  function load() {
    if (!dataPromise) dataPromise=fetch(new URL('assets/search-index.json',root)).then(function(r){if(!r.ok)throw new Error('search');return r.json();}).catch(function(error){dataPromise=null;throw error;});
    return dataPromise;
  }
  function message(text) {
    var p=document.createElement('p');p.className='site-search-message';p.setAttribute('role','status');p.textContent=text;box.replaceChildren(p);
  }
  async function render(input) {
    var q=input.value.trim().toLowerCase();
    if(!q){hide();return;}
    var version=++revision;current=input;selected=-1;input.removeAttribute('aria-activedescendant');
    position(input);box.hidden=false;input.setAttribute('aria-expanded','true');message('검색 중…');
    try {
      var data=await load();if(version!==revision)return;
      var words=q.split(/\s+/);
      var results=data.filter(function(p){return words.every(function(w){return p.k.includes(w);});}).slice(0,8);
      if(!results.length){message('검색 결과가 없습니다. 다른 제품명이나 용도로 검색해 보세요.');return;}
      box.replaceChildren();
      results.forEach(function(p,i){
        var a=document.createElement('a');a.id='search-option-'+i;a.href=new URL(p.u,root).href;a.setAttribute('role','option');a.setAttribute('aria-selected','false');
        var c=document.createElement('span');c.className='site-search-category';c.textContent=p.c;
        var t=document.createElement('span');t.textContent=p.t;a.append(c,t);box.appendChild(a);
      });
    } catch(error) { if(version===revision)message('검색 자료를 불러오지 못했습니다. 잠시 후 다시 입력해 주세요.'); }
  }
  inputs.forEach(function(input){
    input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-controls',box.id);input.setAttribute('aria-expanded','false');
    input.addEventListener('input',function(){render(input);});
    input.addEventListener('focus',function(){render(input);});
    input.addEventListener('keydown',function(event){
      var links=Array.from(box.querySelectorAll('a'));
      if(event.key==='Escape'){hide();return;}
      if(box.hidden || !links.length)return;
      if(event.key==='ArrowDown'||event.key==='ArrowUp'){
        event.preventDefault();selected=(selected+(event.key==='ArrowDown'?1:-1)+links.length)%links.length;
        links.forEach(function(a,i){a.setAttribute('aria-selected',String(i===selected));});
        input.setAttribute('aria-activedescendant',links[selected].id);links[selected].scrollIntoView({block:'nearest'});
      } else if(event.key==='Enter'){event.preventDefault();links[Math.max(0,selected)].click();}
    });
  });
  document.addEventListener('click',function(e){if(!box.contains(e.target)&&!inputs.includes(e.target))hide();});
  document.addEventListener('focusin',function(e){if(!box.contains(e.target)&&!inputs.includes(e.target))hide();});
  window.addEventListener('resize',function(){if(current&&!box.hidden)position(current);});
  window.addEventListener('scroll',function(){if(current&&!box.hidden)position(current);},{passive:true});
})();

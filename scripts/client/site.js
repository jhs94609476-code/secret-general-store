(function(){
  'use strict';
  var copy=document.getElementById('copy-link-btn');
  if(copy)copy.addEventListener('click',async function(){
    try{
      if(!navigator.clipboard)throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(window.location.href);
      var label=copy.querySelector('span:last-child');var old=label.textContent;label.textContent='복사 완료';
      setTimeout(function(){label.textContent=old;},2000);
    }catch(error){window.prompt('자동 복사가 되지 않았습니다. 아래 링크를 직접 복사해 주세요.',window.location.href);}
  });
  var share=document.getElementById('share-btn');
  if(share)share.addEventListener('click',async function(){
    if(!navigator.share){if(copy)copy.click();return;}
    try{await navigator.share({title:document.title,url:window.location.href});}
    catch(error){if(error.name!=='AbortError'&&copy)copy.click();}
  });
})();

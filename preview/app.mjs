import {createPersonalLexicon,lexiconMaxBytes} from './lexicon.mjs';
import { deleteRepeatDelay, joystickHoldRate, defaults, keyboardGeometry, cursorFeedbackPosition, joystick, joystickLevel, joystickRadii, joystickRho, toolbarItems, settingsFrom, replaceRange, erase, moveCursor, voiceResult, validateSnippets, addSnippet, validateLearning, learnWord, learnSelection, rankLearned, snippetLimit, phraseItemLimit, phraseLengthLimit, phraseGroupLimit, flattenPhrases, migratePhraseGroups } from './core.mjs';
import { createVoiceOrb } from './voice-orb.mjs';
import { loadPinyin, pinyinCandidates, nineCandidates, setPhraseOptions, phraseCandidates, associationCandidates, pinyinConsumed, hasPinyinMatch, isSyllable, selectionCode, learnedCandidates, learnedAssociations, clipboardMatches, ninePinyinOptions } from './pinyin.mjs';
import { loadEnglish,loadPersonalEnglish,englishCandidates,hasEnglishWord,t9EnglishCandidates } from './english.mjs';
import { loadClipboardSplitter } from './split.mjs';
import { createMemeSearch } from './meme-search.mjs';
import { imageFit } from './image-fit.mjs';

const $ = id => document.getElementById(id);
const hostEditor=$('editor'), keyboard=$('keyboard');
let editor=hostEditor,localInput=null,consumedClick=null,englishCandidateTap=null,enterLabel='换行',privateField=false,noPersonalizedLearning=false,englishPrefix='',fieldPreference=null;
let clipSearch=null;
const clipSearchInput=document.createElement('input');
clipSearchInput.className='clip-search-input';clipSearchInput.type='text';clipSearchInput.inputMode='none';clipSearchInput.autocomplete='off';clipSearchInput.spellcheck=false;clipSearchInput.maxLength=100;
clipSearchInput.setAttribute('aria-label','搜索剪贴板');clipSearchInput.placeholder='搜索剪贴板';
let nativeCursor={position:0,total:0};
const nativeIme = globalThis.VoxFixIme;
const hasNativePinyin=typeof nativeIme?.pinyinCandidates==='function';
const nativePinyinActive=()=>hasNativePinyin&&(!localInput||clipSearch||typeof nativeIme.pinyinChooseLocal==='function')&&state.language==='zh'&&state.layout==='26'&&nativeIme.pinyinReady();
let fullPinyinLoaded=!hasNativePinyin,fullPinyinLoading=null;
function loadFullPinyin(){return fullPinyinLoading??=loadPinyin().then(()=>{fullPinyinLoaded=true;updatePhraseOptions();render();});}
if(nativeIme){document.documentElement.classList.add('native-ime');document.body.append($('phone'));}
const localPanel=document.createElement('div');
if(localPanel){localPanel.id='ime-local-editor';localPanel.hidden=true;$('phone').append(localPanel);}
const snippetForm=$('snippet-form'),snippetDialog=$('snippet-dialog');
let snippetDraft=null;
let clipboardSplit=null,splitRequest=0;
function endClipboardSplit(restoreEditor=false){
  if(gesture?.action==='split-drag')endGesture({pointerId:gesture.id},true);
  splitRequest++;
  const session=clipboardSplit;
  if(session&&nativeIme&&!session.fromEditor)try{nativeIme.splitFinish(session.nativeId);}catch{}
  clipboardSplit=null;
  if(state.page==='clipboard-split')state.page=session?.fromEditor?session.returnPage:'clipboard';
  if(session?.fromEditor){
    if(session.last===null)session.target.setSelectionRange(...session.selection);
    if(restoreEditor&&session.dialogOpen&&!snippetDialog.open)snippetDialog.showModal();
  }
}
async function openClipboardSplit(text,fromEditor=false){
  if(privateField||!fromEditor&&localInput||state.voice||!text.trim())return;
  const target=fromEditor?$('snippet-content'):editor;
  const request=++splitRequest;clipMenu=null;render();
  try{
    const split=await loadClipboardSplitter();
    if(request!==splitRequest)return;
    if(fromEditor){if(target.value!==text||localInput!==target&&!snippetDialog.open)return;}
    else if(state.page!=='clipboard'||state.clipTab!=='clipboard'||!clips.includes(text))return;
    if(!fromEditor&&state.comp){commit(commitTarget());if(state.comp)commit(state.comp.raw);}
    let nativeId;
    if(nativeIme&&!fromEditor){nativeId=JSON.parse(nativeIme.splitBegin()).session;if(!Number.isInteger(nativeId))throw Error('当前输入框暂不支持拆词上屏');}
    clearSelectionLock();state.selectionActions=false;state.comp=null;englishPrefix='';context='';learningChain=[];associatedWords=[];
    clipboardSplit={words:split(text),selected:[],nativeId,fromEditor,target,returnPage:state.page,dialogOpen:snippetDialog.open,selection:[target.selectionStart,target.selectionEnd,target.selectionDirection],start:fromEditor?0:target.selectionStart,original:fromEditor?text:target.value.slice(target.selectionStart,target.selectionEnd),last:null};
    if(fromEditor){target.setSelectionRange(0,text.length);if(snippetDialog.open)snippetDialog.close();}
    scrollPositions.set('clipboard-split',0);state.page='clipboard-split';render();
  }catch(error){toast(error.message||'拆词暂不可用，请重试');}
}
function chooseClipboardWords(selected){
  const session=clipboardSplit;if(!session)return;
  const text=selected.map(i=>session.words[i]).join('');
  try{
    if(nativeIme&&!session.fromEditor){if(!JSON.parse(nativeIme.splitCompose(session.nativeId,text)).updated)throw Error('输入位置已变化，本次拆词已结束');}
    else{
      const target=session.target;
      const previous=session.last??session.original,end=session.start+previous.length;
      const expected=session.last===null?[session.start,end]:[end,end];
      if(target.value.slice(session.start,end)!==previous||target.selectionStart!==expected[0]||target.selectionEnd!==expected[1])throw Error('输入位置已变化，本次拆词已结束');
      const replacement=text||session.original;
      const result=replaceRange(target.value,session.start,end,replacement);
      if(target===editor)applyText(result);else{target.value=result.text;target.setSelectionRange(result.cursor,result.cursor);}
      if(!text)target.setSelectionRange(session.start,session.start+session.original.length);
    }
    session.selected=selected;session.last=text||null;render();
  }catch(error){endClipboardSplit(true);render();toast(error.message);}
}
function moveSplitDrag(g,time=performance.now(),repeat=true){
  if(gesture!==g)return;
  if(clipboardSplit!==g.session){endGesture({pointerId:g.id},true);return;}
  const grid=keyboard.querySelector('.clip-split-grid'),bounds=grid.getBoundingClientRect();
  const elapsed=Math.min(32,time-(g.time??time));g.time=time;
  const edge=g.lastY<bounds.top+24?-1:g.lastY>bounds.bottom-24?1:0;
  grid.scrollTop+=edge*elapsed*.3;
  const chip=document.elementFromPoint(Math.max(bounds.left+1,Math.min(bounds.right-1,g.lastX)),Math.max(bounds.top+18,Math.min(bounds.bottom-18,g.lastY)))?.closest('.clip-split-chip');
  if(chip){
    const end=Number(chip.dataset.value);
    if(end!==g.end){
      g.end=end;
      const lo=Math.min(g.start,end),hi=Math.max(g.start,end),range=Array.from({length:hi-lo+1},(_,i)=>lo+i),base=new Set(g.base);
      chooseClipboardWords(g.removing?g.base.filter(i=>i<lo||i>hi):[...g.base,...range.filter(i=>!base.has(i))]);
    }
  }
  if(repeat&&gesture===g)g.raf=requestAnimationFrame(time=>moveSplitDrag(g,time));
}
async function copyClipboardSplit(){
  const session=clipboardSplit;if(!session)return;
  const text=(session.selected.length?session.selected.map(i=>session.words[i]):session.words).join('');
  if(!text.trim()){toast('没有可复制的文字');return;}
  try{
    if(nativeIme)nativeIme.copy(text);
    else{if(!navigator.clipboard?.writeText)throw Error('系统复制不可用');await navigator.clipboard.writeText(text);}
  }catch{toast('复制失败，请重试或检查剪贴板权限');return;}
  if(setSnippetList(addSnippet(clips,text),'clipboard')){snippetUndo=null;toast('已复制');}
  render();
}
function clipboardSplitPanel(){
  const session=clipboardSplit,all=session.words.length>0&&session.selected.length===session.words.length;
  const selected=new Set(session.selected);
  const backLabel=session.fromEditor?'返回编辑框，保留拆词草稿':'返回剪贴板，保留已选文字';
  return `<div class="clip-split-title"><span>拆词</span>${button(backLabel,'split-return','','clip-split-return',icon('split-back'))}</div><section class="clip-split-card"><div class="clip-split-grid" role="group" aria-label="${session.fromEditor?'拆词词块，点选修改草稿，保存后提交':'拆词词块，点选上屏，再点撤回'}"><div class="clip-split-flow">${session.words.map((word,i)=>button(word.trim()?'词块：'+word:'空白词块','split-word',String(i),'clip-split-chip',esc(word.trim()?word:word.includes('\n')?'↵':'␣'),`aria-pressed="${selected.has(i)}"`)).join('')}</div></div><div class="clip-split-actions">${button('全选','split-all','','clip-split-all','<span class="clip-split-dot" aria-hidden="true">✓</span>全选',`aria-pressed="${all}"`)}${button(session.selected.length?'复制所选词块':'复制原文','split-copy','','clip-split-return',icon('split-cards'))}</div></section><div class="clip-split-space"></div>${footer()}`;
}
function closeLocalEditor(keepDraft=false){if(!localInput&&!clipSearch)return;
  if(localInput===$('snippet-content')){const source=quoteEditor||snippetEdit;if(source){state.language=source.language;state.layout=source.layout;}}
  if(localInput===memeInput)nativeIme?.searchFocus?.(false);if(clipSearch){nativeIme?.searchFocus?.(false);const host=clipSearch.target==='host'?state:clipSearch.inputs.host;Object.assign(state,{language:host.language,layout:host.layout});clipSearch=null;}if(state.voice){if(keepDraft)preserveVoice(state.voice);else cancelVoice();}if(keepDraft&&!quoteEditor&&localInput===$('snippet-content'))snippetDraft={edit:snippetEdit,text:localInput.value};state.comp=null;context='';learningChain=[];associatedWords=[];editor=hostEditor;localInput=null;snippetDialog.append(snippetForm);localPanel.replaceChildren();localPanel.hidden=true;if(quoteEditor){snippetForm.querySelector('button[type=submit]').textContent='保存';snippetForm.querySelector('.note').hidden=false;if(snippetDialog.open)snippetDialog.close();}}
const nativeSettings=nativeIme?document.createElement('dialog'):null;
if(nativeSettings){nativeSettings.className='snippet-dialog settings-dialog';nativeSettings.setAttribute('aria-label','键盘设置');const close=document.createElement('button');close.className='settings-back';close.textContent='‹ 返回键盘';close.onclick=()=>nativeSettings.close();nativeSettings.append(close,$('custom-panel'));document.body.append(nativeSettings);}
// 本地备份恢复：keyboard/layout 属于设置，这里覆盖 localStorage 后，下面的既有读取会自动用上；
// snippets 属于数据，合并放在 clips/phraseGroups 定义之后（见下方 pendingMirror?.snippets 块）。
// 另外 WebView 只在加载时执行一次顶层代码，恢复发生在运行中的话顶层这次永远等不到——
// 所以原生还会在每次键盘弹出（updateClipboard）时检查标记并调 voxfixApplyPendingMirror 推送。
let pendingMirror=null;
if(nativeIme&&typeof nativeIme.takePendingMirror==='function'){try{
  const raw=nativeIme.takePendingMirror();
  if(raw){
    pendingMirror=JSON.parse(raw);
    if(pendingMirror.keyboard)try{localStorage.setItem('voxfix-keyboard-v1',JSON.stringify(pendingMirror.keyboard));}catch{}
    if(pendingMirror.layout)try{localStorage.setItem('voxfix-layout-v1',JSON.stringify(pendingMirror.layout));}catch{}
  }
}catch{pendingMirror=null;}}
// 按 key 防抖 400ms：persist() 在拖动键盘高度/字号时会连续调用，直接落盘会拖慢滑动。
const mirrorTimers={};
const mirrorPref=(key,value)=>{try{clearTimeout(mirrorTimers[key]);mirrorTimers[key]=setTimeout(()=>{try{nativeIme?.mirrorPref?.(key,JSON.stringify(value));}catch{/* 镜像失败不影响本机保存 */}},400);}catch{/* 无定时器环境时放弃镜像，本机 localStorage 仍然正常 */}};
let settings = structuredClone(defaults);
try { const stored = localStorage.getItem('voxfix-layout-v1'); if (stored) {const saved=JSON.parse(stored);settings=settingsFrom(saved);localStorage.setItem('voxfix-layout-v1',JSON.stringify({...saved,...keyboardGeometry,rememberInput:true,toolbar:settings.toolbar}));} } catch { /* Keep malformed or unwritable saved data untouched. */ }
// 按键震动配置以原生 SharedPreferences 为准：外壳「设置 → 按键反馈」和键盘改的是同一处，
// 键盘重启后必须显示原生值，否则两边会各显示一套。
if(nativeIme?.hapticConfig)try{
  const haptic=JSON.parse(nativeIme.hapticConfig());
  if(typeof haptic.enabled==='boolean')settings.hapticEnabled=haptic.enabled;
  if(Number.isInteger(haptic.strength))settings.hapticStrength=haptic.strength;
}catch{}
if(nativeIme&&!settings.toolbar.includes('menu'))settings.toolbar.unshift('menu');
const state = { page: 'letters', returnPage:'letters', symbolReturn:'letters', language: 'zh', shift: 0, symbol: '常用', locked: false, night: false, clipTab: 'clipboard', clipLocked: false, popup: null, comp: null, voice: null, hidden: false, layout: '26', voiceTimer: null, cursorDrag: null, selectionActions: false, clipGroup: 0, clipManage: false, clipSelected: [], clipConfirm: null, clipCandidate: '', clipGroupMenu: null };
let clipTabTap=null;
let latestClipboard='',clipReference='',referenceWanted='',referenceTimer=0,candidateContact=null,candidateRenderPending=false,quoteEditor=null;
let referenceMatches=[],referencePopup=null,referenceCache=null,candidateRestoreScroll=null;
function syncClipboardReference(){
  const eligible=settings.clipboardMatch&&!clipSearch&&!privateField&&!noPersonalizedLearning&&!localInput&&!state.voice&&!state.hidden&&!document.hidden&&state.page==='letters'&&state.language==='zh'&&state.layout==='26'&&state.comp;
  if(!eligible){referencePopup=null;referenceMatches=[];clipReference='';referenceWanted='';clearTimeout(referenceTimer);paintClipboardReference();return;}
  if(referencePopup&&referencePopup.query!==state.comp.raw)referencePopup=null;
  if(candidateContact)return;
  let matches=[];
  if(eligible){
    if(referencePopup)matches=referencePopup.matches;
    else{
      if(!referenceCache||referenceCache.query!==state.comp.raw||referenceCache.clips!==clips||referenceCache.latest!==latestClipboard||referenceCache.full!==fullPinyinLoaded)referenceCache={query:state.comp.raw,clips,latest:latestClipboard,full:fullPinyinLoaded,matches:clipboardMatches(state.comp.raw,clips.includes(latestClipboard)?clips:[latestClipboard,...clips])};
      matches=referenceCache.matches;
    }
  }
  const wanted=JSON.stringify(matches.map(({text,start,end,weak})=>[text,start,end,weak]));
  if(wanted!==referenceWanted){clearTimeout(referenceTimer);referenceWanted=wanted;
    if(!matches.length){referenceMatches=[];clipReference='';paintClipboardReference();}
    else if(clipReference){referenceMatches=matches;clipReference=matches[0].text;}
    else referenceTimer=setTimeout(()=>{if(candidateContact){referenceWanted='';return;}referenceMatches=matches;clipReference=matches[0].text;paintClipboardReference();},150);
  }
  paintClipboardReference();
}
function referenceMarkup(hit,compact=false){
  const start=compact?hit.start:Math.max(0,hit.start-6),end=Math.min(hit.text.length,Math.max(hit.end,start+64));
  return (!compact&&start?'…':'')+esc(hit.text.slice(start,hit.start))+`<mark>${esc(hit.text.slice(hit.start,hit.end))}</mark>`+esc(hit.text.slice(hit.end,end))+(!compact&&end<hit.text.length?'…':'');
}
function paintReferenceCount(count,expanded){
  count.innerHTML=`<span>${referenceMatches.length}</span><span class="clipboard-count-arrow" aria-hidden="true">${expanded?'▴':'▾'}</span>`;
  const entry=count.closest('.clipboard-reference');entry.setAttribute('aria-expanded',String(expanded));entry.setAttribute('aria-label',referenceMatches.length+'条剪贴板匹配。点按'+(expanded?'收起':'展开')+'匹配内容');
}
function closeReferencePopup(){
  referencePopup=null;
  const surface=keyboard.querySelector('.clipboard-surface');
  if(surface){surface.classList.add('closing');setTimeout(()=>surface.remove(),180);}
  keyboard.querySelector('.clipboard-slot')?.classList.remove('reference-open');
  const count=keyboard.querySelector('.clipboard-count');if(count)paintReferenceCount(count,false);
}
function paintReferencePopup(){
  const slot=keyboard.querySelector('.clipboard-slot.has-reference');
  if(!referencePopup||!slot){const surface=keyboard.querySelector('.clipboard-surface:not(.closing)');if(slot)surface?.remove();else if(surface)setTimeout(()=>{if(!surface.closest('.has-reference'))surface.remove();},160);return;}
  keyboard.querySelector('.clipboard-surface.closing')?.remove();
  let list=keyboard.querySelector('.clipboard-results');const created=!list;
  if(!list){
    const surface=document.createElement('div');surface.className='clipboard-surface';
    const tab=document.createElement('div');tab.className='clipboard-surface-tab';tab.setAttribute('aria-hidden','true');surface.append(tab);
    list=document.createElement('div');list.className='clipboard-results';list.setAttribute('role','region');list.setAttribute('aria-label',referencePopup.matches.length+'条剪贴板匹配，上下滑动，点按引用，长按编辑');
    list.innerHTML=referencePopup.matches.map((hit,i)=>button('第'+(i+1)+'条，'+hit.text+'。点按引用，长按编辑','clipboard-result',hit.text,'clipboard-result',`<span class="clipboard-result-index" aria-hidden="true">${i+1}</span><span class="clipboard-result-text">${referenceMarkup(hit)}</span>`)).join('');
    const session=referencePopup;surface.append(list);slot.append(surface);list.addEventListener('scroll',()=>{if(referencePopup===session&&list.isConnected)session.scroll=list.scrollTop;});
    if(!session.shown){surface.classList.add('opening');requestAnimationFrame(()=>{if(surface.isConnected)surface.classList.remove('opening');});session.shown=true;}
  }
  const anchor=slot.getBoundingClientRect(),bar=slot.closest('.candidate-bar').getBoundingClientRect();
  const row=slot.parentElement.querySelector('.candidate-visible').getBoundingClientRect(),keys=keyboard.querySelector('.key-rows'),last=keys?.lastElementChild?.getBoundingClientRect();
  list.style.width=Math.min(210,anchor.right-row.left)+'px';list.style.right='0';list.style.top=(bar.bottom-anchor.top-1)+'px';
  const tab=list.parentElement.firstElementChild;Object.assign(tab.style,{left:'0',top:'4px',width:anchor.width+'px',height:(bar.bottom-anchor.top-3)+'px'});
  list.style.maxHeight=Math.max(96,Math.min(144,(last?.top??bar.bottom+148)-bar.bottom-4))+'px';
  if(created)list.scrollTop=referencePopup.scroll;
}
function paintClipboardReference(){
  const slot=keyboard.querySelector('.clipboard-slot');if(!slot)return;
  const active=Boolean(clipReference),preview=slot.querySelector('.clipboard-reference');
  if(active){preview.dataset.value=clipReference;preview.querySelector('.clipboard-preview').textContent=referenceMatches[0]?.text.slice(referenceMatches[0].start,referenceMatches[0].start+2)||'';}
  preview.disabled=!active;preview.setAttribute('aria-hidden',String(!active));slot.inert=!active;slot.setAttribute('aria-hidden',String(!active));slot.classList.toggle('has-reference',active);
  slot.classList.toggle('reference-open',active&&Boolean(referencePopup));
  paintReferenceCount(slot.querySelector('.clipboard-count'),Boolean(referencePopup));
  paintReferencePopup();
}
function insertClipboardReference(text){
  if(privateField||!text)return;
  if(nativeIme&&(!localInput||quoteEditor)){
    if(typeof nativeIme.commitAccepted==='function'&&!JSON.parse(nativeIme.commitAccepted(text)).committed){toast('未能引用，请重试');return;}
    if(typeof nativeIme.commitAccepted!=='function')nativeIme.commit(text);
    if(quoteEditor){closeLocalEditor();quoteEditor=null;}
    state.comp=null;applyText({text:'',cursor:0});
  }else{if(quoteEditor){const prior=quoteEditor;closeLocalEditor();quoteEditor=null;state.comp=prior.comp;}const start=state.comp?.start??editor.selectionStart,end=state.comp?start+state.comp.raw.length:editor.selectionEnd;applyText(replaceRange(editor.value,start,end,text));}
  referencePopup=null;referenceMatches=[];state.comp=null;state.clipCandidate='';englishPrefix='';context='';learningChain=[];associatedWords=[];clipReference='';referenceWanted='';clearTimeout(referenceTimer);render();
}
function openClipboardEditor(text){
  if(localInput||quoteEditor||privateField)return;
  splitRequest++;
  quoteEditor={comp:state.comp,context,associatedWords,referencePopup,referenceMatches,clipReference,referenceWanted,candidateScroll:keyboard.querySelector('.candidate-visible')?.scrollLeft||0,language:state.language,layout:state.layout,query:state.comp?.raw||'',hit:referenceMatches.find(hit=>hit.text===text)};referencePopup=null;state.comp=null;context='';learningChain=[];associatedWords=[];
  $('snippet-title').textContent='编辑本次引用';$('snippet-content').value=text;$('snippet-error').textContent='';snippetForm.querySelector('.note').hidden=true;snippetForm.querySelector('button[type=submit]').textContent='保存';
  localInput=$('snippet-content');editor=localInput;
  if(nativeIme)localPanel.append(snippetForm);else snippetDialog.showModal();
  render();localInput.focus({preventScroll:true});const start=quoteEditor.hit?.start||0;localInput.setSelectionRange(start,start);paintReferenceHighlight(true);
}
function paintReferenceHighlight(locate=false){
  const input=$('snippet-content'),field=input.parentElement;
  let layer=field.querySelector('.snippet-highlight');
  if(!quoteEditor||localInput!==input){layer?.remove();return;}
  const hit=clipboardMatches(quoteEditor.query,[input.value],{manual:true})[0];
  if(!hit?.ranges.length){layer?.remove();return;}
  if(!layer){layer=document.createElement('div');layer.className='snippet-highlight';layer.setAttribute('aria-hidden','true');field.insertBefore(layer,input);}
  const style=getComputedStyle(input);
  for(const property of ['font','lineHeight','letterSpacing','padding','borderWidth','borderStyle','boxSizing','wordBreak','overflowWrap','textAlign','textIndent','tabSize'])layer.style[property]=style[property];
  Object.assign(layer.style,{left:input.offsetLeft+'px',top:input.offsetTop+'px',width:(input.clientWidth+parseFloat(style.borderLeftWidth)+parseFloat(style.borderRightWidth))+'px',height:input.offsetHeight+'px',borderColor:'transparent'});
  const ranges=hit.ranges.slice().sort((a,b)=>a[0]-b[0]),merged=[];
  for(const [start,end] of ranges){const last=merged.at(-1);if(last&&start<=last[1])last[1]=Math.max(last[1],end);else merged.push([start,end]);}
  let at=0,html='';for(const [start,end] of merged){html+=esc(input.value.slice(at,start))+`<mark>${esc(input.value.slice(start,end))}</mark>`;at=end;}
  layer.innerHTML=html+esc(input.value.slice(at))+'\u200b';layer.scrollTop=input.scrollTop;layer.scrollLeft=input.scrollLeft;
  if(locate){const mark=layer.querySelector('mark');input.scrollTop+=mark.getBoundingClientRect().top-input.getBoundingClientRect().top-input.clientHeight/3;layer.scrollTop=input.scrollTop;}
}
function finishClipboardEditor(apply){
  if(apply){if(state.comp){commit(commitTarget());if(state.comp)commit(state.comp.raw);}if(editor.value.trim())insertClipboardReference(editor.value);return;}
  const prior=quoteEditor;closeLocalEditor();quoteEditor=null;state.comp=prior.comp;state.language=prior.language;state.layout=prior.layout;context=prior.context;associatedWords=prior.associatedWords;referencePopup=prior.referencePopup;referenceMatches=prior.referenceMatches;clipReference=prior.clipReference;referenceWanted=prior.referenceWanted;candidateRestoreScroll=prior.candidateScroll;render();
}
try{const saved=JSON.parse(localStorage.getItem('voxfix-keyboard-v1'));if(saved){if(['9','26'].includes(saved.layout))state.layout=saved.layout;if(['zh','en'].includes(saved.language))state.language=saved.language;if(typeof saved.night==='boolean')state.night=saved.night;}}catch{}
function saveKeyboard(){const source=localInput===$('snippet-content')?(quoteEditor||snippetEdit):null;const preference=clipSearch?(clipSearch.target==='host'?state:clipSearch.inputs.host):source||fieldPreference||state;try{const value={layout:preference.layout,language:preference.language,night:state.night};localStorage.setItem('voxfix-keyboard-v1',JSON.stringify(value));mirrorPref('keyboard',value);return true;}catch{return false;}}
let clips = ['有没有免费的', 'https://example.com/演示链接', 'obsidian'];
// 常用语按官方结构分组存放：每个分组有自己的名称和条目。
let phraseGroups = [{name:'常用语',items:['常用语示例','example@example.com','稍后回复你']}];
let nativeClipSignature='';
if(nativeIme){clips=[];phraseGroups=[{name:'常用语',items:[]}];}
try{const saved=JSON.parse(localStorage.getItem('voxfix-snippets-v1'));if(saved){clips=validateSnippets(saved.clips);phraseGroups=migratePhraseGroups(saved.phrases);if(/^[a-f0-9]{64}$/.test(saved.clipSignature||''))nativeClipSignature=saved.clipSignature;}}catch{/* Keep malformed stored data untouched. */}
// 「电脑」来源标记：由电脑推送导入的文本条目集合。平行于 clips 存放（voxfix-pc-clips-v1），
// 不改 snippets 结构；同内容在手机上再次复制不摘牌（标记记录内容来源）。
let pcClips=[];
try{const saved=JSON.parse(localStorage.getItem('voxfix-pc-clips-v1'));if(Array.isArray(saved))pcClips=saved.filter(item=>typeof item==='string');}catch{/* 损坏数据视为无标记 */}
const savePcClips=()=>{try{localStorage.setItem('voxfix-pc-clips-v1',JSON.stringify(pcClips.slice(-200)));}catch{/* 空间不足时标记不入盘，渲染回退为无标签 */}};
// 备份恢复：clips 与常用语按并集合并——本机已有的排前面，备份里的补在后面，
// 不做覆盖，避免「恢复旧备份反而吃掉新复制的条目」。合并规则抽成 applyPendingSnippets：
// 顶层启动合并与原生每次键盘弹出推送（voxfixApplyPendingMirror）走同一条规则。
function applyPendingSnippets(src){try{
  const incoming=validateSnippets((src.clips||[]).filter(text=>typeof text==='string'));
  clips=validateSnippets([...incoming,...clips]);
  for(const group of migratePhraseGroups(src.phrases)){
    const target=phraseGroups.find(item=>item.name===group.name);
    if(target)target.items=[...new Set([...group.items,...target.items])];
    else phraseGroups.push({name:group.name,items:[...group.items]});
  }
  if(Array.isArray(src.pcClips))pcClips=[...new Set([...src.pcClips,...pcClips])].slice(-200);
  saveSnippets();savePcClips();
}catch{/* 数据损坏就跳过，绝不打断键盘 */}}
if(pendingMirror?.snippets)applyPendingSnippets(pendingMirror.snippets);
// 恢复设置在运行中的键盘上也要能生效：原生在键盘每次弹出时把待应用镜像推过来，
// 之前这里只合并 snippets，layout（工具栏顺序/键盘几何/外观）与 keyboard（9/26 键、语言、夜间）
// 被整段忽略——卸载重装后「词库回来了、工具栏顺序没回来」就是这么产生的。
function applyPendingKeyboard(src){try{
  if(!src)return;
  if(['9','26'].includes(src.layout))state.layout=src.layout;
  if(['zh','en'].includes(src.language))state.language=src.language;
  if(typeof src.night==='boolean')state.night=src.night;
  try{localStorage.setItem('voxfix-keyboard-v1',JSON.stringify({layout:state.layout,language:state.language,night:state.night}));}catch{}
}catch{}}
function applyPendingLayout(src){
  try{
    const next=settingsFrom(src);
    if(nativeIme&&!next.toolbar.includes('menu'))next.toolbar.unshift('menu');
    settings=next;
    try{localStorage.setItem('voxfix-layout-v1',JSON.stringify({...src,...keyboardGeometry,rememberInput:true,toolbar:next.toolbar}));}catch{}
  }catch{/* 布局损坏就保留当前设置，不能把键盘打空 */}
}
globalThis.voxfixApplyPendingMirror=(raw)=>{try{
  const parsed=JSON.parse(raw);
  if(parsed.snippets)applyPendingSnippets(parsed.snippets);
  if(parsed.keyboard)applyPendingKeyboard(parsed.keyboard);
  if(parsed.layout)applyPendingLayout(parsed.layout);
  render();
}catch{/* 坏数据直接忽略 */}};
// 每次键盘创建后镜像一次当前状态：用户可能从没动过设置，不主动写的话备份里
// 会缺 keyboard/layout，恢复后外观就回默认了。延迟到首帧之后再落盘，不占启动时间。
if(nativeIme)setTimeout(()=>{
  try{mirrorPref('snippets',{clips,phrases:phraseGroups,pcClips});}catch{}
  try{mirrorPref('keyboard',{layout:state.layout,language:state.language,night:state.night});}catch{}
  try{mirrorPref('layout',settings);}catch{}
},800);
function currentGroup(){return phraseGroups[Math.min(state.clipGroup,phraseGroups.length-1)]||phraseGroups[0];}
function currentList(){return state.clipTab==='images'?[]:state.clipTab==='clipboard'?clips:currentGroup().items;}
function allPhrases(){return flattenPhrases(phraseGroups);}
// 常用语新增：官方是"到上限就提示失败"（与剪贴板丢最旧的策略不同）。
function addPhraseItem(group,text){
  if(group.items.includes(text))return false;
  if(group.items.length>=phraseItemLimit)throw Error('当前分组内常用语已达上限（'+phraseItemLimit+' 条）');
  if(text.length>phraseLengthLimit)throw Error('单条常用语最多 '+phraseLengthLimit+' 字');
  group.items.unshift(text);
  return true;
}
let snippetEdit=null,snippetUndo=null,groupUndo=null;
let clipMenu=null,clipHold=null,clipSuppressUntil=0,learningChain=[];
let clipDrag=null,clipFling=0;
const personalLexicon=createPersonalLexicon(nativeIme,error=>toast('个人词库保存失败：'+error.message));
personalLexicon.initialized.then(()=>{refreshAssociations();render();}).catch(error=>toast('个人词库加载失败，已有记录保留：'+error.message));
let gesture = null, candidateSuppressUntil=0, toastTimer, nativeComposition = false;
// 底部滑轨每一格对应的像素：越小越"无极"（每滑一小段就动一个字），同时大于触摸抖动阈值。
const cursorStep = 11, cursorHoldDelay = 350;
let cursorFeedback={clientX:0,visible:false,selecting:false};
// ── 起点锁定 ────────────────────────────────────────────────────────────────
// 长按任一条滑轨都在两种状态之间切换「一次」：
//   未锁定：拖动 = 移动光标，长按 = 把当前光标标定为固定起点并呼出右侧编辑框；
//   已锁定：拖动 = 只调整选区终点（起点不动），长按 = 把选区收成活动终点处的光标并解除锁定。
// 键盘底部主轨与编辑框内小轨共用这套手势，区别只有尺寸和位置。
// 锁定只活在本次输入会话里：换输入框、结束输入或正文让旧起点失效时静默清理。
let selectedCount=0,localSelection=null,lockedSelection=null,selectionLocked=false,selectionEditingCache=null;
const selectionRowStep=28;
function releaseSelectionLock(){selectionLocked=false;lockedSelection=null;localSelection=null;selectedCount=0;}
function clearSelectionLock(){releaseSelectionLock();state.selectionActions=false;}
// 面板可见 ≠ 已锁定：收起面板不动锁定，重新触碰滑轨时状态与收起前一致。
function lockedNow(){
  if(!selectionLocked)return false;
  if(nativeIme&&!localInput)return true;
  if(lockedSelection&&lockedSelection.editor===editor&&lockedSelection.text===editor.value)return true;
  releaseSelectionLock();state.selectionActions=false;return false;
}
function resetDragDelta(g){g.dragX=0;g.dragY=0;g.totalX=0;g.totalY=0;g.localX=0;g.localY=0;g.turnX=0;g.turnY=0;g.direction=null;}
function markSelectionOrigin(){
  selectionLocked=true;state.selectionActions=true;selectedCount=0;
  if(nativeIme&&!localInput){nativeIme.gestureLock?.();return;}
  const head=localSelection?.editor===editor&&localSelection.text===editor.value?localSelection.head:editor.selectionDirection==='backward'?editor.selectionStart:editor.selectionEnd;
  lockedSelection={editor,text:editor.value,anchor:head};localSelection={editor,text:editor.value,anchor:head,head};
  editor.setSelectionRange(head,head);
}
// 二维拖动要按字符索引落点，先量一遍每个字符的坐标。
function primeSelectionGeometry(g,head){
  g.points=selectionPoints();
}
// 锁定起点：把「当前光标」钉成固定起点（有选区时取活动的那一端）。
function lockSelection(g){
  if(selectionLocked)return;
  selectionLocked=true;resetDragDelta(g);g.selecting=true;
  state.cursorDrag.selecting=true;state.selectionActions=true;cursorFeedback.selecting=true;
  if(nativeIme&&!localInput){selectedCount=0;nativeIme.gestureEnd?.();nativeIme.gestureLock?.();nativeIme.gestureStart?.(true);return;}
  const start=editor.selectionStart,end=editor.selectionEnd;
  const head=editor.selectionDirection==='backward'?start:end;
  lockedSelection={editor,text:editor.value,anchor:head};
  localSelection={editor,text:editor.value,anchor:head,head};
  editor.setSelectionRange(head,head);selectedCount=0;
  primeSelectionGeometry(g,head);
}
// 已锁定：手势一开始就进入「调终点」模式，长按不再重标起点。
function beginSelectionAdjust(g){
  resetDragDelta(g);g.selecting=true;
  state.cursorDrag.selecting=true;cursorFeedback.selecting=true;
  if(nativeIme&&!localInput){nativeIme.gestureStart?.(true);return;}
  const start=editor.selectionStart,end=editor.selectionEnd;
  const valid=localSelection?.editor===editor&&localSelection.text===editor.value&&Math.min(localSelection.anchor,localSelection.head)===start&&Math.max(localSelection.anchor,localSelection.head)===end;
  const head=valid?localSelection.head:editor.selectionDirection==='backward'?start:end;
  if(!valid)localSelection={editor,text:editor.value,anchor:lockedSelection?.editor===editor&&lockedSelection.text===editor.value?lockedSelection.anchor:start,head};
  editor.setSelectionRange(Math.min(localSelection.anchor,head),Math.max(localSelection.anchor,head),head<localSelection.anchor?'backward':'forward');
  primeSelectionGeometry(g,head);
  selectedCount=characterCount(editor.value.slice(Math.min(localSelection.anchor,head),Math.max(localSelection.anchor,head)));
}
// 解除锁定：把选区收成「活动终点」处的光标。反向拖选后 head 才是手指那一端，
// 不能用较大的索引 —— 那会跳到起点那一侧。
function unlockSelection(g){
  const native=nativeIme&&!localInput;
  let head=-1;
  if(native)nativeIme.gestureUnlock?.();
  else{
    head=localSelection&&localSelection.editor===editor&&localSelection.text===editor.value?localSelection.head:(editor.selectionDirection==='backward'?editor.selectionStart:editor.selectionEnd);
    if(head>=0)editor.setSelectionRange(head,head);
  }
  releaseSelectionLock();
  // 同一次长按后续的拖动不再移动任何东西，抬手后滑轨恢复自由移动。
  if(g){g.selecting=false;g.ceased=true;haltJoystick(g);}
  if(state.cursorDrag)state.cursorDrag.selecting=false;
  cursorFeedback.selecting=false;
}
function characterCount(text){return [...new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(text)].length;}
function selectionPoints(){
  const style=getComputedStyle(editor),mirror=document.createElement('div');
  for(const property of ['font','lineHeight','letterSpacing','padding','borderWidth','boxSizing','wordBreak','overflowWrap','textIndent'])mirror.style[property]=style[property];
  Object.assign(mirror.style,{position:'absolute',left:'-100000px',top:'0',width:editor.clientWidth+'px',whiteSpace:editor.tagName==='TEXTAREA'?'pre-wrap':'pre',overflowWrap:'break-word',border:'0',visibility:'hidden'});
  const segments=[...new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(editor.value)];
  for(const {segment,index} of segments){const span=document.createElement('span');span.textContent=segment;span.dataset.index=index;mirror.append(span);}
  const end=document.createElement('span');end.textContent='\u200b';end.dataset.index=editor.value.length;mirror.append(end);document.body.append(mirror);
  const rect=mirror.getBoundingClientRect(),points=[...mirror.children].map(span=>{const r=span.getBoundingClientRect();return {index:Number(span.dataset.index),x:r.left-rect.left,y:r.top-rect.top+r.height/2,height:r.height};});
  mirror.remove();return points;
}
function moveSelection(x,y){
  const g=gesture;if(!g)return;
  const dx=x-(g.dragX||0),dy=y-(g.dragY||0);g.dragX=x;g.dragY=y;
  if(nativeIme&&!localInput){
    if(typeof nativeIme.gestureMove2D==='function')nativeIme.gestureMove2D(dx,dy);
    else {const steps=Math.trunc(x/cursorStep);if(steps!==g.fallbackSteps){g.fallbackSteps=steps;nativeIme.gestureMove?.(steps);}}
    return;
  }
  if(g.selecting&&(!localSelection||localSelection.editor!==editor||localSelection.text!==editor.value))return;
  g.localX=(g.localX||0)+dx;g.localY=(g.localY||0)+dy;
  const columns=Math.trunc(g.localX/cursorStep),lines=Math.trunc(g.localY/selectionRowStep);
  if(!columns&&!lines)return;
  g.localX-=columns*cursorStep;g.localY-=lines*selectionRowStep;
  const currentHead=g.selecting?localSelection.head:g.head;
  const base=g.points.find(p=>p.index===currentHead)||g.points.at(-1),rows=[...new Set(g.points.map(p=>p.y))];
  const targetRow=Math.max(0,Math.min(rows.length-1,rows.indexOf(base.y)+lines));
  const row=g.points.filter(p=>p.y===rows[targetRow]);
  const nearest=row.reduce((a,b)=>Math.abs(a.x-base.x)<=Math.abs(b.x-base.x)?a:b);
  const index=moveCursor(editor.value,lines?nearest.index:currentHead,columns);
  const point=g.points.find(p=>p.index===index)||g.points.at(-1);
  if(!g.selecting){editor.setSelectionRange(point.index,point.index);g.head=point.index;return;}
  localSelection.head=point.index;
  const {anchor,head}=localSelection;editor.setSelectionRange(Math.min(anchor,head),Math.max(anchor,head),head<anchor?'backward':'forward');
  const height=editor.clientHeight;editor.scrollTop=Math.max(0,Math.min(editor.scrollTop,point.y-12));if(point.y>editor.scrollTop+height-12)editor.scrollTop=point.y-height+24;
  selectedCount=characterCount(editor.value.slice(Math.min(anchor,head),Math.max(anchor,head)));syncSelectionFeedback();
}
function syncSelectionFeedback(){
  const count=keyboard.querySelector('.selection-count');if(count)count.textContent=selectedCount<0?'已选文字':`已选 ${selectedCount} 字`;
  for(const button of keyboard.querySelectorAll('.selection-editor [data-action="copy-text"],.selection-editor [data-action="cut-text"]'))button.disabled=selectedCount===0;
}
// 持续移动沿最近确认的八方向输出，上下按行限速。
function jogCursor(g){
  if(g.joy.raf)return;
  const frame=ts=>{
    g.joy.raf=0;
    if(gesture!==g||!g.joy.rate)return;
    g.joy.started??=ts;g.joy.rate=joystickHoldRate(ts-g.joy.started);
    const dt=Math.min(.05,(ts-(g.joy.ts||ts))/1000);g.joy.ts=ts;
    const [sx,sy]=g.direction||[0,0];
    g.totalX=(g.totalX||0)+sx*g.joy.rate*cursorStep*dt;
    g.totalY=(g.totalY||0)+sy*Math.min(4,g.joy.rate/6)*selectionRowStep*dt;
    moveSelection(g.totalX,g.totalY);
    g.joy.raf=requestAnimationFrame(frame);
  };
  g.joy.raf=requestAnimationFrame(frame);
}
const directions=[[-1,-1,'↖','上一行开头'],[0,-1,'↑','上一行'],[1,-1,'↗','上一行末尾'],[-1,0,'←','左移一个字'],[1,0,'→','右移一个字'],[-1,1,'↙','下一行开头'],[0,1,'↓','下一行'],[1,1,'↘','下一行末尾']];
function dragDirection(g,dx,dy){
  if(!dx&&!dy)return g.direction||[0,0];
  const angle=Math.atan2(dy,dx),old=g.direction;
  if(old&&Math.abs(Math.atan2(Math.sin(angle-Math.atan2(old[1],old[0])),Math.cos(angle-Math.atan2(old[1],old[0]))))<Math.PI/6)return old;
  const snapped=Math.round(angle/(Math.PI/4))*Math.PI/4;
  return [Math.round(Math.cos(snapped)),Math.round(Math.sin(snapped))];
}
function dragSelection(g,dx,dy){
  // 主轨只有 footer 那么高，纵向行程短、又夹在工具栏与字母键之间，极易被误判成横向而"跨段"跳行；
  // 上下跨行/跨段只在编辑框的八方向盘里做，主轨一律丢弃纵向分量，只输出左右。
  if(!g.mini)dy=0;
  const pad=padDirection(g,g.lastX,g.lastY);
  let direction=pad?.some(Boolean)?pad:dragDirection(g,dx,dy);
  if(!g.padCenter&&g.direction&&(direction[0]!==g.direction[0]||direction[1]!==g.direction[1])){
    g.turnX=(g.turnX||0)+dx;g.turnY=(g.turnY||0)+dy;
    direction=Math.hypot(g.turnX,g.turnY)<8?g.direction:dragDirection(g,g.turnX,g.turnY);
  }else {g.turnX=0;g.turnY=0;}
  if(g.direction&&(direction[0]!==g.direction[0]||direction[1]!==g.direction[1])){
    // 清旧轴余量，保留推距；真实转向后仍可持续推移，轻微手抖不换向。
    g.localX=0;g.localY=0;g.turnX=0;g.turnY=0;g.joy.started=null;
    if(!direction[0])g.totalX=g.dragX||0;
    if(!direction[1])g.totalY=g.dragY||0;
    if(nativeIme&&!localInput)nativeIme.gestureClearSteps?.();
    else if(g.points){const head=g.selecting?localSelection.head:g.head;primeSelectionGeometry(g,head);g.totalX=0;g.totalY=0;g.dragX=0;g.dragY=0;}
  }
  g.direction=direction;
  if(g.blockedDirection){
    if(direction[0]===g.blockedDirection[0]&&direction[1]===g.blockedDirection[1]){joystickSync(g,g.lastX,g.lastY);return;}
    g.blockedDirection=null;
  }
  g.totalX=(g.totalX||0)+(direction[0]?dx:0);
  g.totalY=(g.totalY||0)+(direction[1]?dy:0);
  moveSelection(g.totalX,g.totalY);joystickSync(g,g.lastX,g.lastY);
}
function padDirection(g,x,y){
  const c=g.padCenter;if(!c)return null;
  return [x<c.left?-1:x>c.right?1:0,y<c.top?-1:y>c.bottom?1:0];
}
function selectionStep(sx,sy){
  learningChain=[];
  const locked=lockedNow();
  if(nativeIme&&!localInput){nativeIme.selectionStep?.(sx,sy,locked);return;}
  const start=editor.selectionStart,end=editor.selectionEnd;
  const head=locked&&localSelection?localSelection.head:editor.selectionDirection==='backward'?start:end;
  let next=head;
  if(!sy)next=moveCursor(editor.value,head,sx);
  else{
    const points=selectionPoints(),base=points.find(p=>p.index===head)||points.at(-1);
    const rows=[...new Set(points.map(p=>p.y))],row=rows.indexOf(base.y),targetRow=row+sy;
    if(targetRow<0||targetRow>=rows.length)return;
    const targets=points.filter(p=>p.y===rows[targetRow]);
    next=sx<0?targets[0].index:sx>0?targets.at(-1).index:targets.reduce((a,b)=>Math.abs(a.x-base.x)<=Math.abs(b.x-base.x)?a:b).index;
  }
  if(locked){localSelection={editor,text:editor.value,anchor:lockedSelection.anchor,head:next};editor.setSelectionRange(Math.min(localSelection.anchor,next),Math.max(localSelection.anchor,next),next<localSelection.anchor?'backward':'forward');}
  else editor.setSelectionRange(next,next);
  selectedCount=characterCount(editor.value.slice(editor.selectionStart,editor.selectionEnd));syncSelectionFeedback();
}
// 推距决定是否续移，最近的八方向决定往哪移；回到按下点停止续移。
function joystickSync(g,x,y){
  const joy=g.joy;
  joy.dx=x-joy.originX;joy.dy=y-joy.originY;
  const pad=padDirection(g,x,y),center=pad?!pad.some(Boolean):Math.hypot(x-g.x,y-g.y)<cursorStep;
  if(center)g.blockedDirection=null;
  joy.level=pad?(center?0:1):joystickLevel(joystickRho(joy.dx,joy.dy,joy),joy.level);
  const rate=center||g.blockedDirection?0:joystick.rates[joy.level];
  if(Boolean(rate)!==Boolean(joy.rate)){joy.rate=rate?joystickHoldRate(0):0;joy.ts=0;joy.started=null;}
  jogCursor(g);
}
// 长按锁定时标定推距；转向只清旧轴余量，保留按下点以持续推移。
function rejoy(g,x,y){
  const kb=keyboard.getBoundingClientRect();
  g.joy={...g.joy,...joystickRadii(Math.min(x-kb.left,kb.right-x),y-kb.top,kb.bottom-y),originX:x,originY:y,dx:0,dy:0,level:0,rate:0,ts:0};
}
// 停掉正在跑的摇杆速率（原生的「选区被阻止」和重置钩子都要用）。
function haltJoystick(g=gesture){
  if(!g?.joy)return;
  g.joy.rate=0;g.joy.level=0;g.joy.started=null;
  if(g.joy.raf){cancelAnimationFrame(g.joy.raf);g.joy.raf=0;}
}
// 表情长按连发、候选词长按、工具栏长按排序共用的按住计时状态。
let itemHold = null, toolbarHold = null, toolbarDrag = null, groupHold = null;
let context='',associatedWords=[],candidateMode='words',candidateGridWords=[],candidateGridShown=0;
function refreshAssociations(){associatedWords=settings.smartAssociation?[...new Set([...(settings.rememberInput&&!privateField?learnedAssociations(context,personalLexicon.associations(context)):[]),...associationCandidates(context,240)])].slice(0,240):[];}
function rememberContext(text){context=(context+text).match(/[\u3400-\u9fff]+$/)?.[0]?.slice(-16)||'';refreshAssociations();}
function recordChoice(raw,word,preedit=''){
  if(clipSearch&&localInput){learningChain=[];return;}
  if(quoteEditor||!settings.rememberInput||privateField||noPersonalizedLearning||state.language!=='zh'||!/^[\u3400-\u9fff]{1,60}$/.test(word)||!raw||raw.length>60){learningChain=[];return;}
  try{
    let changes;
    if(state.layout==='9'&&!state.comp?.pinyin){changes=learnWord([],'9:'+raw,word,selectionCode(raw,word,preedit,personalLexicon.lookup(raw)));learningChain=[];}
    else({records:changes,chain:learningChain}=learnSelection([],learningChain,raw.toLowerCase(),word,selectionCode(raw,word,preedit,personalLexicon.lookup(raw)),Date.now()));
    personalLexicon.learn(changes);
  }catch(error){learningChain=[];toast('选词记忆未保存：'+error.message);}
}
const scrollPositions=new Map(),nightShade=document.createElement('div');
nightShade.id='night-shade';nightShade.className='night-shade';nightShade.hidden=true;$('phone').append(nightShade);
const icons = {
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  'split-back':'<path d="m9 4-5 5 5 5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  'split-cards':'<rect x="4" y="8" width="12" height="13" rx="2"/><path d="M8 8V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-2"/>',
  menu: '<rect x="3" y="3" width="6" height="6" rx="1.5"/><rect x="14" y="3" width="6" height="6" rx="1.5"/><rect x="3" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/>',
  layouts: '<path d="M3 18h18"/><path d="M3 3h3v3H3zM8 3h3v3H8zM13 3h3v3h-3zM18 3h3v3h-3zM3 8h3v3H3zM8 8h3v3H8zM13 8h3v3h-3zM18 8h3v3h-3zM3 13h3v3H3zM8 13h3v3H8zM13 13h3v3h-3zM18 13h3v3h-3z" fill="currentColor" stroke="none"/>',
  night: '<path d="M19 14A8 8 0 0 1 10 3a9 9 0 1 0 9 11Z"/>',
  clipboard: '<circle cx="6" cy="18" r="3"/><circle cx="18" cy="18" r="3"/><path d="m5 3 14 12M19 3 5 15"/>',
  copy: '<rect x="8" y="7" width="12" height="14" rx="2"/><path d="M15 7V3H3v14h5m3-6h6m-6 4h6"/>',
  emoji: '<circle cx="12" cy="12" r="9"/><path d="M8 15q4 4 8 0M8 9h.1M16 9h.1"/>',
  hide: '<path d="m5 9 7 7 7-7"/>', back: '<path d="M20 12H4m5-5-5 5 5 5"/>',
  delete: '<path d="m8 5-6 7 6 7h13V5Z"/><path d="m11 9 6 6m0-6-6 6"/>',
  // 选字编辑面板左侧四个操作钮：虚线选框、两张纸页、剪刀、带纸页的剪贴板。
  // 线宽由面板 CSS 统一给（stroke-width），这里只描述几何。
  'select-text': '<rect x="3.6" y="4.2" width="16.8" height="15.6" rx="2.6" stroke-dasharray="3.4 2.7"/><path d="M8 9.2h8M8 12h8M8 14.8h8"/>',
  'copy-pages': '<rect x="3.8" y="8.4" width="11.8" height="12.8" rx="2"/><path d="M7.9 8.4V5.2a2 2 0 0 1 2-2h7.9a2 2 0 0 1 2 2v10.6a2 2 0 0 1-2 2h-2.1"/>',
  cut: '<circle cx="6.2" cy="6.4" r="2.9"/><circle cx="6.2" cy="17.6" r="2.9"/><path d="M19.6 4.2 8.4 15.3M14.7 14.2l4.9 5.6M8.4 8.7 12 12.3"/>',
  'paste-sheet': '<path d="M9.2 4.4H7.4a2.2 2.2 0 0 0-2.2 2.2v12.2a2.2 2.2 0 0 0 2.2 2.2h9.2a2.2 2.2 0 0 0 2.2-2.2V6.6a2.2 2.2 0 0 0-2.2-2.2h-1.8"/><rect x="8.6" y="2.4" width="6.8" height="3.8" rx="1.4"/><path d="M9.2 11.4h5.6M9.2 15h3.6"/>',
  enter: '<path d="M20 6v8H4m5-5-5 5 5 5"/>', space: '<path d="M3 14v4h18v-4"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-3 0h6"/>',
  'mic-filled': '<rect x="9" y="2" width="6" height="12" rx="3" fill="currentColor" stroke="none"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-3 0h6"/>',
  keyboard: '<rect x="2" y="2" width="20" height="20" rx="3"/><path d="M6 6h3v3H6zM11 6h3v3h-3zM16 6h3v3h-3zM6 11h3v3H6zM11 11h3v3h-3zM16 11h3v3h-3zM6 16h13v3H6z" fill="currentColor" stroke="none"/>',
  lock: '<rect x="5" y="10" width="14" height="12" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4"/>',
  trash: '<path d="M4 6h16M9 6V3h6v3m-9 0 1 15h10l1-15M10 10v7m4-7v7"/>',
  add: '<path d="M12 4v16M4 12h16"/>', settings: '<circle cx="12" cy="12" r="3"/><path d="m10 2-1 3-3 1-3-1-1 4 2 2v3l-2 2 2 4 3-1 3 1 1 3 4-1 1-3 3-1 3 1 1-4-2-2v-3l2-2-2-4-3 1-3-1-1-3Z"/>',
  send: '<path d="M12 20V5m-5 5 5-5 5 5"/>', voice: '<path d="M4 9v6m4-10v14m4-17v20m4-17v14m4-10v6"/>',
  shift: '<path d="m12 3-9 9h6v8h6v-8h6Z" fill="currentColor" stroke="none"/>', caps: '<path d="m12 2-9 9h6v6h6v-6h6ZM9 20h6" fill="currentColor"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
  forward: '<path d="m9 5 7 7-7 7"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  more: '<circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none"/>',
  check: '<path d="m5 13 5 5 9-11"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-1l2 3M4 15l2 3a7 7 0 0 0 12-1"/>',
};
function icon(name, cls = '') { return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.menu}</svg>`; }
function esc(value) { return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function button(label, action, value = '', cls = '', body = '', extra = '') {
  return `<button type="button" class="${cls}" data-action="${action}" data-value="${esc(value)}" aria-label="${esc(label)}"${extra}>${body || esc(label)}</button>`;
}
function key(label, action = 'insert', value = label, cls = '', hint = '') {
  return button(label, action, value, `key ${cls}`, (hint ? `<span class="hint">${esc(hint)}</span>` : '') + esc(label));
}
function func(label, action, symbol = '', cls = '') { return button(label, action, '', `key function ${cls}`, symbol ? icon(symbol) : esc(label)); }
function enterKey(cls=''){const label=clipSearch&&localInput?'搜索':localInput?'换行':enterLabel;return func(label,'enter',label==='换行'?'enter':'',cls);}
function spaceKey() { return button('空格，长按语音输入', 'space', '', 'key space', icon('mic', 'microphone') + icon('space')); }
function languageKey() { return button('切换中英文', 'language', '', 'key function', state.language === 'zh' ? '中<span class="lang-small">/英</span>' : '<span class="lang-small">中/</span>英'); }
// 面板页头：固定三件套 —— 左圆形返回、中部（胶囊分段／已选计数）、右一两个圆形图标钮。
function ctl(action, label, symbol, cls = '') { return `<button type="button" class="ctl${cls ? ' ' + cls : ''}" data-action="${action}" aria-label="${esc(label)}">${icon(symbol)}</button>`; }
function clipHeader() {
  const list = currentList();
  if (state.clipManage && state.clipTab === 'clipboard') {
    const remove = `<button type="button" class="ctl danger" data-action="clip-manage-delete" aria-label="删除所选"${state.clipSelected.length ? '' : ' disabled'}>${icon('trash')}</button>`;
    return `<div class="panel-title">${ctl('clip-manage', '完成', 'check')}<span class="title-note">已选 ${state.clipSelected.length} 条</span>${state.clipSelected.length < list.length ? button('全选', 'clip-select-all', '', 'text-action') : ''}${remove}</div>`;
  }
  const clipTab = `<button type="button" class="${state.clipTab === 'clipboard' ? 'selected' : ''}${state.clipLocked ? ' clip-locked' : ''}" data-action="clip-tab" data-value="clipboard" aria-label="文本，${state.clipLocked ? '已锁定，双击解锁' : '双击锁定'}" aria-pressed="${state.clipLocked}">文本${state.clipLocked ? icon('lock', 'clip-lock') : ''}</button>`;
  const tabs = `<div class="tabs-pill">${clipTab}${button('图片','clip-tab','images',state.clipTab==='images'?'selected':'')}${button('常用', 'clip-tab', 'phrases', state.clipTab === 'phrases' ? 'selected' : '')}</div>`;
  if(state.clipTab==='images')return imageHeader(tabs);
  const add=state.clipTab==='phrases'?button('添加常用语','snippet-add','','ctl',icon('add')):'';
  const more=button(state.clipTab==='phrases'?'清空当前分组的常用语':'更多管理操作','clip-manage-menu','','ctl'+(clipMenu?.index===-1?' clip-more-open':''),icon(state.clipTab==='phrases'?'trash':'more'),`aria-haspopup="menu" aria-expanded="${clipMenu?.index===-1}" aria-controls="clip-management-menu"`);
  return `<div class="panel-title clip-header"><div class="clip-header-leading">${ctl('return', '返回键盘', 'hide')}${add?more:''}</div>${tabs}<div class="clip-header-actions">${button('展开搜索','clip-search-toggle','','ctl clip-search-toggle',icon('search','clip-search-glass')+icon('close','clip-search-close'),'aria-expanded="false"')}${add||more}</div><div class="clip-search-surface"><span class="clip-search-input-slot"></span></div></div>`;
}
function openClipSearch(){
  if(localInput||state.voice||state.clipManage)return;
  const header=keyboard.querySelector('.clip-header');if(!header)return;
  clipSearch={keys:true,header,query:null,target:'search',inputs:{host:{comp:state.comp,prefix:englishPrefix,language:state.language,layout:state.layout},search:{comp:null,prefix:'',language:state.language,layout:'26'}}};
  localInput=clipSearchInput;editor=localInput;clipSearchInput.value='';state.comp=null;englishPrefix='';context='';learningChain=[];associatedWords=[];
  clearSelectionLock();state.selectionActions=false;clipMenu=null;state.clipGroupMenu=null;state.clipConfirm=null;state.layout='26';state.page='letters';
  const list=document.createElement('div');list.className='clip-list clip-search-results';list.setAttribute('aria-label','搜索结果，上下滑动，点按全文上屏');
  const resume=document.createElement('button');resume.type='button';resume.className='clip-search-resume';resume.dataset.action='clip-search-keys';resume.textContent='继续输入';
  localPanel.replaceChildren(header,list,resume);nativeIme?.searchFocus?.(true);render();clipSearchInput.focus({preventScroll:true});
  if(!fullPinyinLoaded)loadFullPinyin().catch(()=>feedback('拼音检索词库未能加载，仍可搜索文字。'));
}
function closeClipSearch(restore=true){
  const session=clipSearch;if(!session)return;
  const host=session.target==='host'?{comp:state.comp,prefix:englishPrefix}:session.inputs.host;
  const header=session.header;closeLocalEditor();state.page='clipboard';state.comp=restore?host.comp:null;englishPrefix=restore?host.prefix:'';
  render();const next=keyboard.querySelector('.clip-header');if(next){next.replaceWith(header);updateClipSearchHeader(header,false);}
}
function setClipSearchTarget(target,selectionChanged=false){
  if(!clipSearch)return;
  if(target===clipSearch.target){
    if(target==='host'&&selectionChanged){state.comp=null;englishPrefix='';context='';learningChain=[];associatedWords=[];if(nativeIme)hostEditor.value='';render();}
    return;
  }
  if(state.voice)preserveVoice(state.voice);
  clipSearch.inputs[clipSearch.target]={comp:state.comp,prefix:englishPrefix,language:state.language,layout:state.layout};
  clipSearch.target=target;
  const saved=clipSearch.inputs[target];
  Object.assign(state,{comp:selectionChanged?null:saved.comp,language:saved.language,layout:saved.layout});
  englishPrefix=selectionChanged?'':saved.prefix;context='';learningChain=[];associatedWords=[];clearSelectionLock();state.selectionActions=false;
  localInput=target==='search'?clipSearchInput:null;editor=localInput||hostEditor;
  if(target==='host'&&selectionChanged&&nativeIme)hostEditor.value='';
  if(target==='search')clipSearch.keys=true;
  if(state.page==='candidates')state.page='letters';
  nativeIme?.searchFocus?.(target==='search');render();
  if(target==='search')clipSearchInput.focus({preventScroll:true});else if(nativeIme)clipSearchInput.blur();else hostEditor.focus({preventScroll:true});
}
function updateClipSearchHeader(header,open){
  const slot=header.querySelector('.clip-search-input-slot');if(!slot)return;if(slot.firstElementChild!==clipSearchInput)slot.replaceChildren(clipSearchInput);
  const label=state.clipTab==='clipboard'?'剪贴板':'常用语';clipSearchInput.placeholder='搜索'+label;clipSearchInput.setAttribute('aria-label','搜索'+label);clipSearchInput.disabled=!open;
  header.querySelector('.tabs-pill').inert=open;
  const toggle=header.querySelector('.clip-search-toggle');toggle.setAttribute('aria-expanded',String(open));toggle.setAttribute('aria-label',open?'关闭搜索':'展开搜索');
  clipSearchInput.readOnly=Boolean(clipSearch&&clipSearch.target==='host');
  if(header.classList.contains('search-open')!==open)header.getBoundingClientRect();
  header.classList.toggle('search-open',open);
}
function paintClipSearch(){
  if(!clipSearch)return;
  updateClipSearchHeader(clipSearch.header,true);
  const texts=state.clipTab==='clipboard'?(clips.includes(latestClipboard)?clips:[latestClipboard,...clips]):currentList();
  const query=clipSearchInput.value,list=localPanel.querySelector('.clip-search-results'),top=query===clipSearch.query?list.scrollTop:0;
  const hits=clipboardMatches(query,texts,{manual:true});clipSearch.query=query;
  list.innerHTML=hits.length?hits.map(hit=>{
    const ranges=hit.ranges.slice().sort((a,b)=>a[0]-b[0]),merged=[];
    for(const range of ranges){const last=merged.at(-1);if(last&&range[0]<=last[1])last[1]=Math.max(last[1],range[1]);else merged.push([...range]);}
    let at=0,body='';for(const [start,end] of merged){body+=esc(hit.text.slice(at,start))+`<mark>${esc(hit.text.slice(start,end))}</mark>`;at=end;}body+=esc(hit.text.slice(at));
    return button(hit.text,'clip-search-paste',hit.text,'clip-search-result',body);
  }).join(''):'<div class="empty-state">没有找到，试试更短的关键词</div>';
  list.scrollTop=top;
}
function pasteClipSearch(text){
  if(!clipSearch||!text||!currentList().includes(text)&&latestClipboard!==text)return;
  const keepSearch=state.clipTab==='clipboard'&&state.clipLocked;
  const host=clipSearch.inputs.host,comp=clipSearch.target==='host'?state.comp:host.comp;
  if(nativeIme){
    if(typeof nativeIme.commitAccepted==='function'){if(!JSON.parse(nativeIme.commitAccepted(text)).committed){toast('未能上屏，请重试');return;}}
    else nativeIme.commit(text);
    hostEditor.value='';hostEditor.setSelectionRange(0,0);
  }else{
    const result=replaceRange(hostEditor.value,comp?.start??hostEditor.selectionStart,comp?comp.start+comp.raw.length:hostEditor.selectionEnd,text);hostEditor.value=result.text;hostEditor.setSelectionRange(result.cursor,result.cursor);
  }
  host.comp=null;host.prefix='';
  clearSelectionLock();
  if(clipSearch.target==='host'){state.comp=null;englishPrefix='';context='';associatedWords=[];}
  if(keepSearch){if(clipSearch.target==='host')render();return;}
  closeClipSearch(false);
  state.page=state.returnPage;
  render();
}
// 管理与确认保留底部 sheet；单条内容菜单贴近被长按的条目。
function sheet(title, rows) {
  return `<div class="clip-menu-backdrop" data-action="clip-close"><div class="clip-menu-sheet"><div class="clip-menu-title">${esc(title)}</div>${rows.map(([action, label, cls]) => button(label, action, '', 'row' + (cls ? ' ' + cls : ''))).join('')}${button('取消', 'clip-close', '', 'clip-menu-cancel')}</div></div>`;
}
function footer() {
  const total=nativeIme&&!localInput?nativeCursor.total:editor.value.length,cursor=nativeIme&&!localInput?nativeCursor.position:editor.selectionEnd;
  const drag=state.cursorDrag,locked=lockedNow(),zoneClass='cursor-zone'+(drag?drag.selecting?' selecting':' dragging':'')+(locked?' locked':'');
  const label=locked?'起点锁定，左右拖动调整终点，长按解除锁定':'底部中间空白可左右拖动光标、点按两侧精调一个字，长按后拖动框选文字';
  const voice=state.voice,dismiss=canDismissVoiceAssociations(),paused=Boolean(voice?.typingPaused||dismiss||voicePanelPaused()),voiceClass='voice-toggle'+(voice?.tap&&voice.phase==='loading'&&!paused?' arming':'')+(voice?.tap&&voice.micReady&&voice.phase==='listening'&&!paused?' active':'')+(voice?.tap&&voice.phase==='recognizing'?' recognizing':'')+(paused?' typing-paused':'')+(dismiss?' dismiss-associations':'');
  const micGlyph=voice?.tap&&['loading','listening','recognizing'].includes(voice.phase)?'mic-filled':'mic';
  const right=clipSearch?button('收起键盘查看结果','clip-search-keys','','',icon('hide')):localInput||voice&&!voice.tap?'<span class="empty"></span>':button(dismiss?'收起联想，继续语音':voice?.phase==='recognizing'?'识别中':voice?'结束语音并上屏':'开始语音输入','voice-toggle','',voiceClass,`<span class="voice-mic-disc"><span class="voice-mic-glyph">${icon(micGlyph)}</span><span class="voice-close-glyph">${icon('close')}</span></span>`);
  return `<div class="keyboard-footer">${settings.footerSwitcher ? button('底部输入法菜单', 'switcher', '', '', icon('keyboard')) : '<span class="empty"></span>'}<div class="${zoneClass}" data-action="cursor-gesture" role="slider" tabindex="0" aria-label="${label}" aria-valuemin="0" aria-valuenow="${cursor}"><span class="cursor-hint"></span><span class="cursor-focus"></span><span class="cursor-contact"></span></div>${right}</div>${joyGuide()}`;
}
function canDismissVoiceAssociations(){return Boolean(state.voice?.tap&&state.voice.phase!=='recognizing'&&!localInput&&!clipSearch&&!state.comp&&!englishPrefix&&state.language==='zh'&&!privateField&&associatedWords.length);}
function voicePanelPaused(){return Boolean(state.voice?.tap&&!localInput&&['numbers','symbols'].includes(state.page));}
function selectionEditor(){
  if(!state.selectionActions||(state.voice&&!state.voice.tap)||state.hidden)return '';
  // 面板只由外部点击关闭：左边选中字数、右边空白处放删除钮，中间不留空位。
  // 左侧四个操作钮仍是原来的按钮与命中区，只把文字换成图标（中文名保留在 aria-label）。
  const locked=lockedNow(),mode=locked?'起点锁定 · 拖动调整终点':'移动光标 · 长按锁定起点';
  const zero=selectedCount===0?' disabled':'';
  const pad=directions.map(([x,y,arrow,label])=>`<button class="selection-direction" data-action="cursor-gesture" data-track="mini" data-direction="${x},${y}" aria-label="${label}" style="grid-column:${x+2};grid-row:${y+2}">${arrow}</button>`).join('');
  return `<div class="selection-editor-backdrop" data-action="selection-close"></div><section class="selection-editor" aria-label="选字编辑框"><div class="selection-editor-header"><span class="selection-count">${selectedCount<0?'选字':`已选 ${selectedCount} 字`}</span>${button('删除','delete','','selection-delete',icon('delete'))}</div><div class="selection-editor-body"><div class="selection-editor-clipboard">${button('全选','select-all','','selection-all',icon('select-text'))}${button('复制','copy-text','','selection-copy',icon('copy-pages'),zero)}${button('剪切','cut-text','','',icon('cut'),zero)}${button('粘贴',nativeIme&&!localInput?'paste-text':'paste-last','','',icon('paste-sheet'))}</div><div class="cursor-zone selection-mini-track${locked?' locked':''}" data-action="cursor-gesture" data-track="mini" role="group" aria-label="${esc(mode)}">${pad}<button class="selection-center" data-action="cursor-gesture" data-track="mini" aria-label="长按锁定或解除起点"><span></span></button></div></div></section>`;
}
function feedbackZone(){return keyboard.querySelector(cursorFeedback.mini?'.selection-mini-track':'.keyboard-footer .cursor-zone');}
// 编辑框呼出动效（概念③「层叠卡片」，只动 opacity/transform，不改布局与几何）：
// A=键盘已在场（滑轨长按呼出）：sheet 从键盘上沿升起（56px，damping≈1.0 无过冲的克制弹簧），键盘内容同帧轻微压暗「退后」；
// B=键盘「刚到达」（原生桥报选区起点 / 网页取消隐藏）：键盘先升（9%），编辑框错峰 70ms 从更低处更快追上（超车），落定后同样退后。
// prefers-reduced-motion 与自动化环境（navigator.webdriver）下直接落定，回归断言不受动画影响。
let kbArrivedAt=0; // 最近一次「键盘到达」时刻；400ms 内编辑框出现即视为同屏共现（B）。
let keyboardEntrance=null;
function playEditorEntrance(mode){
  const editor=keyboard.querySelector('.selection-editor');if(!editor)return;
  if(matchMedia('(prefers-reduced-motion: reduce)').matches||navigator.webdriver)return;
  if(mode==='B')keyboardEntrance=keyboard.animate([{transform:'translateY(9%)',opacity:.55},{transform:'none',opacity:1}],{duration:380,easing:'cubic-bezier(.22,1,.36,1)'});
  editor.style.transformOrigin='50% 100%';
  editor.animate([{opacity:0,transform:`translateY(${mode==='B'?112:56}px) scale(.94)`},{opacity:1,transform:'none'}],{duration:mode==='B'?320:340,delay:mode==='B'?70:0,easing:'cubic-bezier(.22,1,.36,1)',fill:'backwards'});
  keyboard.querySelector('.selection-editor-backdrop')?.animate([{opacity:0},{opacity:1}],{duration:260,fill:'backwards'});
}
// 摇杆辅助线：门槛环画出「推到这里才开始加速」，原点标出「长按激活的中心」，
// 连线给出当前推力方向。没有它根本看不出该往哪拖、拖多远。
function joyGuide() {
  return '<div class="joy-guide" hidden><i class="joy-band"></i><i class="joy-ray"></i><i class="joy-origin"></i></div>';
}
function syncJoyGuide() {
  const guide=keyboard.querySelector('.joy-guide');if(!guide)return;
  const joy=gesture?.joy;
  if(!joy||!cursorFeedback.visible||gesture?.mini){guide.hidden=true;return;}
  guide.hidden=false;
  const kb=keyboard.getBoundingClientRect();
  const ox=joy.originX-kb.left,oy=joy.originY-kb.top;
  // 环画在「最后一档的门槛」上，不是 ρ=1 的边界——那才是实际开始加速的位置。
  const gate=joystick.gates[joystick.gates.length-1];
  const halfW=Math.max(2,joy.a*gate),up=Math.max(2,joy.bUp*gate),down=Math.max(2,joy.bDown*gate);
  const height=up+down;
  const band=guide.querySelector('.joy-band');
  band.style.cssText=`left:${ox-halfW}px;top:${oy-up}px;width:${halfW*2}px;height:${height}px;border-radius:50% / ${(up/height*100).toFixed(2)}% ${(up/height*100).toFixed(2)}% ${(down/height*100).toFixed(2)}% ${(down/height*100).toFixed(2)}%`;
  const origin=guide.querySelector('.joy-origin');
  origin.style.cssText=`left:${ox-4}px;top:${oy-4}px`;
  const dx=cursorFeedback.clientX-kb.left-ox,dy=cursorFeedback.clientY-kb.top-oy;
  const ray=guide.querySelector('.joy-ray');
  ray.style.cssText=`left:${ox}px;top:${oy}px;width:${Math.hypot(dx,dy).toFixed(1)}px;transform:rotate(${(Math.atan2(dy,dx)*180/Math.PI).toFixed(1)}deg)`;
  guide.classList.toggle('fast',joy.level>0);
}
function setHintOpacity(zone,value){
  const hint=zone.querySelector('.cursor-hint');if(!hint)return;
  // 锁定态的短线亮度由 CSS 决定（.locked），别用内联值把它压回拖动时的透明度。
  if(zone.classList.contains('locked'))hint.style.removeProperty('opacity');
  else hint.style.opacity=String(value);
}
function syncCursorFeedback() {
  cancelAnimationFrame(cursorFeedbackRaf);cursorFeedbackRaf=0;
  syncJoyGuide();
  const zone=feedbackZone();if(!zone||!cursorFeedback.visible)return;
  if(gesture?.padCenter){
    const c=gesture.padCenter,dx=gesture.lastX-(c.left+c.right)/2,dy=gesture.lastY-(c.top+c.bottom)/2;
    const scale=Math.min(1,Math.max(0,Math.min(c.width,c.height)/2-8)/Math.max(1,Math.hypot(dx,dy)));
    zone.querySelector('.selection-center span').style.transform=`translate(${dx*scale}px,${dy*scale}px)`;
    return;
  }
  const bounds=zone.getBoundingClientRect(),x=cursorFeedbackPosition(bounds.width,cursorFeedback.clientX-bounds.left);
  zone.classList.toggle('selecting',cursorFeedback.selecting);zone.classList.toggle('dragging',!cursorFeedback.selecting);
  const line=zone.querySelector('.cursor-contact'),focus=zone.querySelector('.cursor-focus');
  if(!line||!focus)return;
  // Reused nodes retain the previous fade's fill; a new drag must take opacity back.
  for(const node of [line,focus])for(const animation of node.getAnimations())animation.cancel();
  line.style.transform=`translateX(${x-18}px) scaleX(${cursorFeedback.selecting?1.12:1})`;focus.style.transform=`translateX(${x-28}px)`;
  line.style.opacity='.88';focus.style.opacity=gesture?.joy?.level>0?'.7':'0';setHintOpacity(zone,0);
}
let cursorFeedbackRaf=0;
function requestCursorFeedback(){if(!cursorFeedbackRaf)cursorFeedbackRaf=requestAnimationFrame(()=>{cursorFeedbackRaf=0;syncCursorFeedback();syncSelectionFeedback();});}
function fadeCursorFeedback() {
  syncCursorFeedback();cursorFeedback.visible=false;
  const zone=feedbackZone();if(!zone)return;
  // 增量渲染下面板节点是留着的，摇杆小圆点的内联位移必须显式归零（以前靠整块重建顺手清掉）。
  for(const dot of keyboard.querySelectorAll('.selection-mini-track .selection-center span'))dot.style.transform='';
  const duration=matchMedia('(prefers-reduced-motion: reduce)').matches?0:125;
  for(const node of zone.querySelectorAll('.cursor-contact,.cursor-focus'))node.animate([{opacity:node.style.opacity||0},{opacity:0}],{duration,easing:'cubic-bezier(.23,1,.32,1)',fill:'forwards'});
  zone.classList.remove('dragging','selecting');setHintOpacity(zone,.23);
}
// 「来自剪贴板」：官方在候选栏展示刚复制的内容。标签（验证码时换成防转发提示）悬在键盘上沿之上、
// 不占键盘高度：真机是原生 popup 窗口（clipHint 桥接，与官方 window 一致），网页原型用同样位置的浮层。
function clipCandidateLabel(){
  return /^\d{4,6}$/.test(state.clipCandidate.trim())?'请勿转发验证码，避免财产损失':'来自剪贴板';
}
function clipCandidateBar(){
  const text=state.clipCandidate;
  if(!text)return '';
  return `<div class="clip-preview"><span class="clip-preview-source">${esc(clipCandidateLabel())}</span><div class="candidate-bar clip-candidate">${button(text,'clip-candidate-insert',text,'clip-preview-text',esc(text))}${button('关闭剪贴板预览','clip-candidate-dismiss','','clip-preview-close','<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/></svg>')}</div></div>`;
}
function toolbarItemButton(key){
  // 工具栏排序不再有“模式”：长按即抬起拖动，所以按钮本身不区分状态，也不带 × 号。
  if(String(key).startsWith('custom:')){
    const row=settings.customToolbar.find(item=>item.id===key);
    if(!row)return '';
    return button(row.label,'toolbar-custom',row.id,'toolbar-custom-btn',`<span class="tb-label">${esc(row.label)}</span>`);
  }
  const entry=toolbarItems.find(([name])=>name===key);
  if(!entry)return '';
  return button(entry[1],key,'','toolbar-key',icon(key));
}
function toolbar() {
  if (state.comp) return `<div class="candidate-bar">${candidateStrip(currentCandidates())}${button('更多候选', 'more-candidates', '', 'candidate-expand', icon(state.page==='candidates'?'hide':'forward'))}</div>`;
  if(clipSearch&&localInput)return '';
  if(state.language==='zh'&&associatedWords.length&&(!privateField||localInput))return `<div class="candidate-bar">${candidateStrip(associatedWords,'association-candidate')}${button('更多候选','more-candidates','','candidate-expand',icon(state.page==='candidates'?'hide':'forward'))}</div>`;
  if(englishPrefix&&!privateField&&state.language==='en')return `<div class="candidate-bar">${candidateStrip(englishCandidates(englishPrefix),'english-candidate')}</div>`;
  if(clipSearch)return '';
  const clipBar=state.clipCandidate&&settings.clipboardCandidate?clipCandidateBar():'';
  const bar=`<div class="toolbar">${settings.toolbar.map(toolbarItemButton).join('')}</div>`;
  return clipBar||bar;
}
// 候选框（拼音候选 / 联想候选 / 英文候选 / 展开的候选面板）在的时候原生语音不识别：
// 用户选完第一个候选后输入框里已经没有 composing，但候选框还挂着联想词，只能按框在不在判定。
let candidatesVisibleCache=null;
function candidatesVisibleNow(){
  if(state.hidden)return false;
  if(state.page==='candidates')return true;
  if(state.comp)return true;
  if(clipSearch&&localInput)return false;
  if(state.language==='zh'&&associatedWords.length&&(!privateField||localInput))return true;
  if(englishPrefix&&!privateField&&state.language==='en')return true;
  return false;
}
function reportCandidatesVisible(){
  if(!nativeIme?.candidatesVisible)return;
  const value=candidatesVisibleNow();
  if(value===candidatesVisibleCache)return;
  candidatesVisibleCache=value;
  nativeIme.candidatesVisible(value);
}
function candidateStrip(words,action='candidate') {
  const referenceSlot=action==='candidate'&&!clipSearch&&state.language==='zh'&&state.layout==='26'&&!localInput&&settings.clipboardMatch;
  const rows=words.map(word=>button('候选：'+word,action,word,'candidate-hold',esc(word),action==='english-candidate'?` data-prefix="${esc(englishPrefix)}"`:''));
  const reference=referenceSlot?`<div class="clipboard-slot" inert aria-hidden="true">${button('展开剪贴板匹配','clipboard-reference','','clipboard-reference','<span class="clipboard-preview"></span><span class="clipboard-count" aria-hidden="true"></span>','disabled aria-hidden="true" aria-expanded="false"')}</div>`:'';
  return `<div class="candidate-visible${state.language==='zh'&&state.layout==='26'?' natural-candidates':''}" tabindex="0" aria-label="候选字，左右滑动浏览" data-query="${esc(state.comp?.raw||words.join(','))}">${rows.join('')}</div>${reference}`;

}
// 九键的输入码是数字，无候选时不能把数字当文字上屏；26 键保留「上屏原始拼音」的语义。
function commitTarget(){return currentCandidates()[0]||(state.layout==='9'?'':state.comp?.raw||'');}
function currentCandidates() {
  if(!state.comp)return associatedWords;
  if(state.language==='en')return state.layout==='9'?t9EnglishCandidates(state.comp.raw):englishCandidates(state.comp.raw);
  const useNative=nativePinyinActive(),limit=state.page==='candidates'?2000:240;
  let words=useNative?JSON.parse(nativeIme.pinyinCandidates(state.comp.raw,limit)).words||[]:(state.layout==='9'&&!state.comp.pinyin?nineCandidates:pinyinCandidates)(state.comp.raw,limit);
  if(useNative)words=[...new Set([...phraseCandidates(state.comp.raw),...words])];
  // 选词记忆只属于中文：英文（含九键 T9 数字码）混进 p:/9: 记录会把中文词塞进英文候选。
  if(settings.rememberInput&&!privateField&&state.language==='zh'){
    const learning=personalLexicon.lookup(state.comp.raw);
    const recalled=learnedCandidates(state.comp.raw,learning,limit),key=(state.layout==='9'?'9:':'p:')+state.comp.raw.toLowerCase();
    words=[...new Set([...recalled,...words])];
    words=rankLearned(words,learning.filter(row=>row.key===key||recalled.includes(row.word)),key);
  }
  if(context&&!useNative)words=[...words.filter(word=>associatedWords.includes(word)),...words.filter(word=>!associatedWords.includes(word))];
  if(state.layout==='26'&&(!privateField||localInput)&&hasEnglishWord(state.comp.raw)){
    const english=englishCandidates(state.comp.raw);
    words=hasPinyinMatch(state.comp.raw)?[...new Set([...words,...english])]:english;
  }
  return words.length?words:[state.comp.raw];
}
// 展开候选面板：按讯飞小米版 K60 真机实测的三栏结构还原
// （左侧相近拼音列 / 中间 4 列候选网格 / 右侧操作列），不再在面板里重复顶部候选栏。
const NEIGHBOR_KEYS={q:'was',w:'qeasd',e:'wrsdf',r:'etdfg',t:'ryfgh',y:'tughj',u:'yihjk',i:'uojkl',o:'ipkl',p:'ol',a:'qwszx',s:'awedzxc',d:'serfxcv',f:'drtgcvb',g:'ftyhvbn',h:'gyujbnm',j:'huiknm',k:'jiulm',l:'kop',z:'asx',x:'zsdc',c:'xsdfv',v:'cdfgb',b:'vfghn',n:'bghjm',m:'nhjk'};
const PINYIN_FINALS=['iang','iong','uang','ueng','uai','uan','iao','ian','ing','ong','ang','eng','ai','ei','ui','ao','ou','iu','ie','ue','ve','er','an','en','in','un','ia','ua','uo','a','o','e','i','u','v'];
function pinyinFinal(syllable){for(const final of PINYIN_FINALS)if(syllable.endsWith(final))return final;return '';}
function firstSyllable(raw){const clean=(raw||'').split("'")[0].toLowerCase();for(let size=Math.min(6,clean.length);size>=1;size--){const part=clean.slice(0,size);if(isSyllable(part))return part;}return '';}
// 官方左列实测：ni→bi/ji/mi、hao→bao/gao，即首个音节的声母换成键盘相邻键后的合法拼音，末尾补自身。
function nearbyPinyin(raw){
  const first=firstSyllable(raw);
  if(!first)return [];
  const final=pinyinFinal(first),head=first.slice(0,first.length-final.length);
  if(head.length!==1||!final)return [];
  const picks=[];
  for(const letter of NEIGHBOR_KEYS[head]||''){const candidate=letter+final;if(isSyllable(candidate)&&!picks.includes(candidate))picks.push(candidate);}
  picks.sort();
  if(raw.length>first.length){
    // shortcut: 仅复用实测的 n/u 尾音和邻键变体，获得完整易混拼音表后替换。
    const variants=['n','u'].map(tail=>first+tail).filter(isSyllable);
    return [...new Set([...variants,...picks])].slice(0,4);
  }
  return [...picks.slice(0,3),first];
}
function candidatePanel(){
  // 九键左侧联动：数字串 → 可行拼音组合（ni hao / mi gan…），点击后把输入码换成该拼音再选字。
  const nineMode=state.layout==='9'&&state.comp&&!state.comp.pinyin;
  const ninePicks=nineMode?ninePinyinOptions(state.comp.raw,4):[];
  const picks=nearbyPinyin(state.comp?.raw||''),words=currentCandidates();
  const characters=words.filter(word=>/^[\u3400-\u9fff]$/u.test(word)),chars=candidateMode==='characters';
  const mode=button(chars?'切换词候选':'切换字候选','candidate-mode','','panel-key key function',`<span class="candidate-mode-label"><span${chars?'':' class="selected"'}>词</span><span class="mode-divider">/</span><span${chars?' class="selected"':''}>字</span></span>`).replace('<button ',`<button aria-pressed="${chars}"${!state.comp||!characters.length?' disabled':''} `);
  candidateGridWords=chars?characters:words;candidateGridShown=Math.min(96,candidateGridWords.length);
  return `<div class="candidate-panel"><div class="candidate-card"><div class="panel-pinyin" aria-label="相近拼音">${nineMode?ninePicks.map(item=>button(item.label,'candidate-pinyin',item.code,'pinyin-item',esc(item.label))).join(''):picks.map(syllable=>button(syllable,'candidate-pinyin',syllable,'pinyin-item',esc(syllable))).join('')}</div><div class="candidate-grid">${candidateCells(candidateGridWords.slice(0,candidateGridShown))}</div></div><div class="panel-actions">${mode}${button('删除','delete','','panel-key key function',icon('delete'))}${button('上一页','candidate-page','up','panel-key key function',icon('hide','flip'))}${button('下一页','candidate-page','down','panel-key key function',icon('hide'))}${button('返回键盘','more-candidates','','panel-key key function','返回')}</div></div>${footer()}`;
}
function candidateCells(words){return words.map(word=>button('候选：'+word,state.comp?'candidate':'association-candidate',word,'candidate-hold',`<span class="candidate-word">${esc(word)}</span>`)).join('');}
function appendCandidates(){
  const grid=keyboard.querySelector('.candidate-grid');if(!grid||candidateGridShown>=candidateGridWords.length)return false;
  const start=candidateGridShown;candidateGridShown=Math.min(start+96,candidateGridWords.length);
  grid.insertAdjacentHTML('beforeend',candidateCells(candidateGridWords.slice(start,candidateGridShown)));
  layoutCandidateGrid([...grid.children].slice(start));return true;
}
function layoutCandidateGrid(newItems){
  const grid=keyboard.querySelector('.candidate-grid');if(!grid)return;
  const width=grid.clientWidth,items=newItems||[...grid.children];
  const widths=items.map(item=>item.firstElementChild.getBoundingClientRect().width+16);
  items.forEach((item,index)=>{item.style.gridColumn=`span ${Math.min(4,Math.ceil(widths[index]/(width/4)))}`;item.classList.toggle('wrap-word',widths[index]>width);});
}
function updateCandidatePages(){
  const grid=keyboard.querySelector('.candidate-grid');if(!grid)return;
  keyboard.querySelector('[data-action="candidate-page"][data-value="up"]').disabled=grid.scrollTop<=1;
  keyboard.querySelector('[data-action="candidate-page"][data-value="down"]').disabled=candidateGridShown>=candidateGridWords.length&&grid.scrollTop+grid.clientHeight>=grid.scrollHeight-1;
}
const upperHints = ['1','2','3','4','5','6','7','8','9','0'];
const middleHints = ['~','!','@','/','%','“','”','*','?'];
const bottomHints = ['(',')','-','_',':',';','`'];
function letters() {
  const upper = state.language === 'zh' || state.shift > 0;
  const row = (letters, hints) => [...letters].map((letter, i) => key(upper ? letter : letter.toLowerCase(), 'letter', upper ? letter : letter.toLowerCase(), '', hints[i])).join('');
  const left = state.language === 'zh' ? func('分词', 'split', '', 'side') : `<button type="button" data-action="shift" data-value="" aria-label="英文大小写" aria-pressed="${Boolean(state.shift)}" class="key function side shift-key">${icon(state.shift?'caps':'shift')}</button>`;
  const comma=state.language==='en' && settings.comma==='，'?',':settings.comma;
  const period=state.language==='en' && settings.period==='。'?'.':settings.period;
  const middle=state.language==='en'?['-','!','@','#','%',"'",'&','"','?']:middleHints;
  const bottom=state.language==='en'?['(',')','-','_',':',';','/']:bottomHints;
  return `${toolbar()}<div class="key-rows"><div class="key-row">${row('QWERTYUIOP',upperHints)}</div><div class="key-row row-middle">${row('ASDFGHJKL',middle)}</div><div class="key-row row-third">${left}${row('ZXCVBNM',bottom)}${func('删除', 'delete', 'delete', 'side')}</div><div class="key-row">${func('符','symbols')}${func('123','numbers')}${key(comma)}${spaceKey()}${key(period)}${languageKey()}${enterKey('side')}</div></div>${footer()}`;
}
function nine() {
  const groups=['分词','ABC','DEF','GHI','JKL','MNO','PQRS','TUV','WXYZ'];
  const cells=groups.map((label,i)=>button(label,i===0?'nine-split':'nine',String(i+1),'key t9-letter',`<span class="hint">${i+1}</span><span>${esc(label)}</span>`));
  const clear=button('清除拼音','clear-pinyin','','key function',esc('清除')).replace('<button ',state.comp?'<button ':'<button disabled ');
  return `${toolbar()}<div class="t9-grid"><div class="t9-symbols">${['，','。','？','！','@','…','～','、','：','；'].map(s=>button(s,'insert',s)).join('')}</div>${cells[0]}${cells[1]}${cells[2]}${func('删除','delete','delete')}${cells[3]}${cells[4]}${cells[5]}${clear}${cells[6]}${cells[7]}${cells[8]}${key('0','insert','0','function')}${func('符','symbols')}${func('123','numbers')}${spaceKey()}${languageKey()}${enterKey()}</div>${footer()}`;
}
function numbers() {
  return `${toolbar()}<div class="number-body"><div class="number-column"><div class="number-strip">${['.','/','+','-','%','：','@','¥','='].map(s=>button(s,'insert',s)).join('')}</div><div class="key-row">${func('符','symbols')}</div></div><div class="number-main">${[[1,2,3],[4,5,6],[7,8,9]].map(row=>`<div class="key-row">${row.map(n=>key(n)).join('')}</div>`).join('')}<div class="key-row">${func('返回','letters')}${key('0')}${button('空格','space','','key function',icon('space'))}</div></div><div class="number-column"><div class="key-row">${func('删除','delete','delete')}</div><div class="key-row">${key('*','insert','*','function')}</div><div class="key-row">${key('#','insert','#','function')}</div><div class="key-row">${enterKey()}</div></div></div>${footer()}`;
}
const symbols = {
  '常用': ['、','-','.','+',':','!','#','=','_','()','/','*','（）','~','×','%','°','……','<>'],
  '中文': ['，','。','？','！','：','；','……','～','“”','“','”','、','（）','（','）','——','‘’','‘','’','·','@','＆','＊','＃','《》','《','》','￥','〈〉','〈','〉','＄','［］','［','］','￡','｛｝','｛','｝','￠','【】','【','】','％','〖〗','〖','〗','／','〔〕','〔','〕','＼','『』','『','』','＾','「」','「','」','｜','﹁','﹂','—','｀','．'],
  '英文': ['@qq.com','《','》','&','¥','@',',','“”','?',',',';','$','^',':-)','^0^','www.','.com'],
  '网址': ['.',':','/','@','-','_','www.','wap.','.com','.cn','.com.cn','.net','baidu.com','google.com.hk','taobao.com','mop.com','sina.com.cn','bbs.','news.','.org','.edu.cn','blog.','http://','https://','ftp://','3g.','tieba.com','sohu.com','tmall.com','sports.','weibo.com','tianya.cn'],
};
const symbolPairs=new Set(['()','<>','{}','[]','（）','“”','‘’','《》','〈〉','［］','｛｝','【】','〖〗','〔〕','『』','「」','""']);
function symbolPanel() {
  return `<div class="symbol-body"><div class="symbol-nav"><div class="symbol-categories">${Object.keys(symbols).map(name => button(name, 'symbol-category', name, state.symbol === name ? 'selected' : '')).join('')}</div>${state.locked?func('删除','delete','delete'):button('锁定符号页','symbol-lock','','',icon('lock'))}${button('返回','symbol-back')}</div><div class="symbol-grid ${state.symbol==='网址'?'url':''}">${symbols[state.symbol].map(s=>button(s,'symbol',s,s==='baidu.com'&&state.symbol==='网址'?'triple':s.length>5||(state.symbol==='常用'&&s==='<>')?'wide':'')).join('')}</div></div>${footer()}`;
}
// 常用语分组：细窄 chip 一行，长按可重命名或删除；末尾一个圆形＋表示新建分组。
function phraseGroupPills(){
  return `<div class="group-pills" aria-label="常用语分组，长按可重命名或删除">${phraseGroups.map((group,i)=>button(group.name,'clip-group',String(i),'group-pill'+(i===state.clipGroup?' selected':'')+(String(state.clipGroupMenu?.index)===String(i)?' pressed':''))).join('')}${phraseGroups.length<phraseGroupLimit?button('新建分组','clip-group-add','','group-pill group-add',icon('add')):''}</div>`;
}
function groupMenuPanel(){
  const item=state.clipGroupMenu,group=phraseGroups[item.index];
  if(!group)return '';
  return sheet(`${group.name} · ${group.items.length} 条`,[['group-rename','重命名分组'],['group-delete','删除分组','danger']]);
}
function openGroupMenu(index){state.clipGroupMenu={index};clipMenu=null;state.clipConfirm=null;render();keyboard.querySelector('.clip-menu-sheet button')?.focus({preventScroll:true});}
function closeGroupMenu(){state.clipGroupMenu=null;render();}
function groupNameError(name,selfIndex){
  if(!name)throw Error('请填写分组名称');
  if(name.length>8)throw Error('分组名称最多 8 个字');
  if(phraseGroups.some((group,i)=>i!==selfIndex&&group.name===name))throw Error('已有同名分组');
}
function createPhraseGroup(rawName){
  const name=String(rawName||'').trim();
  groupNameError(name,-1);
  if(phraseGroups.length>=phraseGroupLimit)throw Error('分组数目已达上限（'+phraseGroupLimit+' 个）');
  const previous=phraseGroups;
  phraseGroups=[...phraseGroups,{name,items:[]}];
  if(!saveSnippets()){phraseGroups=previous;throw Error('未能保存，分组名称已保留，请重试');}
  state.clipGroup=phraseGroups.length-1;state.clipTab='phrases';render();
  toast('已新建分组「'+name+'」');
  return name;
}
function renamePhraseGroup(index,rawName){
  const name=String(rawName||'').trim();
  groupNameError(name,index);
  const group=phraseGroups[index],previous=group.name;
  group.name=name;
  if(!saveSnippets()){group.name=previous;throw Error('未能保存，分组名称已保留，请重试');}
  render();toast('分组已改名为「'+name+'」');
}
function deletePhraseGroup(index){
  const group=phraseGroups[index];
  if(!group)return;
  if(phraseGroups.length<=1)throw Error('至少要保留一个常用语分组');
  const previous=phraseGroups;
  phraseGroups=phraseGroups.filter((_,i)=>i!==index);
  if(!saveSnippets()){phraseGroups=previous;throw Error('未能保存，分组没有删除，请重试');}
  groupUndo={group,index};
  state.clipGroup=Math.max(0,Math.min(state.clipGroup>index?state.clipGroup-1:state.clipGroup,phraseGroups.length-1));
  state.clipGroupMenu=null;snippetUndo=null;
  render();toast('已删除分组「'+group.name+'」，可在管理菜单里撤销。');
}
function undoGroupDelete(){
  if(!groupUndo)return;
  if(phraseGroups.length>=phraseGroupLimit){toast('分组已达上限，请先腾出位置再撤销');return;}
  if(phraseGroups.some(group=>group.name===groupUndo.group.name)){toast('已有同名分组，请先重命名后再撤销');return;}
  const previous=phraseGroups,index=Math.min(groupUndo.index,phraseGroups.length);
  phraseGroups=[...phraseGroups.slice(0,index),groupUndo.group,...phraseGroups.slice(index)];
  if(!saveSnippets()){phraseGroups=previous;return;}
  state.clipGroup=index;groupUndo=null;toast('已恢复分组');
}
// 新建 / 重命名分组共用键盘内编辑框。
function openPhraseGroupEditor(index=-1){
  if(localInput){toast('请先保存或取消当前编辑');return;}
  if(state.comp)commit(commitTarget());
  const renaming=index>=0,group=renaming?phraseGroups[index]:null;
  if(renaming&&!group)return;
  const input=document.createElement('input');input.type='text';input.placeholder='分组名称';input.setAttribute('aria-label','常用语分组名称');input.setAttribute('maxlength','8');
  if(renaming)input.value=group.name;
  const done=document.createElement('button');done.textContent=renaming?'保存':'新建';
  done.onclick=()=>{try{if(renaming)renamePhraseGroup(index,input.value);else createPhraseGroup(input.value);closeLocalEditor();state.page='clipboard';render();}catch(error){toast(error.message);}};
  const cancel=document.createElement('button');cancel.textContent='返回';cancel.onclick=()=>{closeLocalEditor();state.page='clipboard';render();};
  localInput=input;editor=input;localPanel.replaceChildren(input,done,cancel);localPanel.hidden=false;state.page='letters';render();input.focus();
}
function clipRow(text,i,managing){
  const picked=managing&&state.clipSelected.includes(text);
  const pc=pcClips.includes(text);
  const base=managing?(picked?'clip-text clip-pick picked':'clip-text clip-pick'):'clip-text';
  const cls=pc?`${base} clip-pc`:base;
  const action=managing?'clip-pick':'paste';
  // 「电脑」来源标签：与图片块同款的左上角斜向色带（风格统一，不遮挡正文）
  const tag=pc?'<span class="clip-source-ribbon">电脑</span>':'';
  // 正文包一层 .clip-row-text：默认 inline（外层 button 的省略号照常生效），
  // 超长拖动查看时才切 inline-block 跟手位移；data-value 始终是原始文本，存储与粘贴不受影响。
  const body=managing?`<span class="pick-box" aria-hidden="true">${picked?'✓':''}</span><span class="pick-text">${esc(text)}</span>${tag}`:`<span class="clip-row-text">${esc(text)}</span>${tag}`;
  return button(text,action,text,cls,body).replace(`data-action="${action}"`,`data-action="${action}" data-index="${i}"`);
}
function clipConfirmPanel(){ return sheet(state.clipConfirm.title,[['clip-confirm-ok','确定','danger']]); }
// 新建常用语分组：官方上限 20 个分组。
// 删除若干条剪贴板/常用语记录，并保留一次撤销。
function removeSnippets(predicate){
  const list=currentList(),next=list.filter((text,i)=>!predicate(text,i));
  if(next.length===list.length)return false;
  const undo={tab:state.clipTab,group:currentGroup(),list:[...list],removed:list.filter(text=>!next.includes(text))};
  if(!setSnippetList(next))return false;
  snippetUndo=undo;return true;
}
function undoSnippetDelete(){
  const prior=snippetUndo;if(!prior)return;
  if(prior.tab==='phrases'&&!phraseGroups.includes(prior.group)){toast('原分组已变化，不能撤销到其它分组');return;}
  const list=prior.tab==='clipboard'?clips:prior.group.items,missing=prior.removed.filter(text=>!list.includes(text));
  if(list.length+missing.length>(prior.tab==='clipboard'?snippetLimit:phraseItemLimit)){toast('列表已达上限，请先腾出位置再撤销');return;}
  const restored=[...list];
  for(const text of missing){const next=prior.list.slice(prior.list.indexOf(text)+1).find(item=>list.includes(item));restored.splice(next===undefined?restored.length:restored.indexOf(next),0,text);}
  if(setSnippetList(restored,prior.tab,prior.group))snippetUndo=null;
}
// 保留旧工具栏内容的读取和移除，不再提供新增入口。
function removeCustomToolbar(id){
  const row=settings.customToolbar.find(item=>item.id===id);
  settings.customToolbar=settings.customToolbar.filter(item=>item.id!==id);
  settings.toolbar=settings.toolbar.filter(key=>key!==id);
  persist();render();if(row)toast('已移除「'+row.label+'」');
}
function clipboard() {
  if(state.clipTab==='images')return imageClipboard();
  const list = currentList();
  const managing = state.clipManage && state.clipTab==='clipboard';
  return `${clipHeader()}${state.clipTab==='phrases'?phraseGroupPills():''}<div class="clip-list" aria-label="长按内容或空白处管理">${list.length?list.map((text,i)=>clipRow(text,i,managing)).join(''):`<div class="empty-state">${state.clipTab==='clipboard'?'还没有复制内容':'这个分组还是空的'}</div>`}</div>${footer()}${clipMenu?clipContextMenu():''}${state.clipGroupMenu?groupMenuPanel():''}${state.clipConfirm?clipConfirmPanel():''}`;
}
let screenshotRows=[],screenshotPreview=null,screenshotCrop=null,screenshotDelete=null,screenshotError='';
let screenshotManage=false,screenshotSelected=[],screenshotRemove=null,imageHold=null;
let screenTextFix=null;
// 剪贴板图片预览的两种显示方式：默认整幅（和截图预览一致），长图可切「适应宽度」1:1 滚动。
// 规则与安卓画布共用 imageFit()，避免预览和编辑看到两种画面。
let imageFitMode='contain';
function screenshotCall(method,...args){
  if(!nativeIme?.[method])throw Error('请在手机 VoxFix 输入法中操作图片');
  const result=JSON.parse(nativeIme[method](...args));
  if(result.error)throw Error(result.error);
  return result;
}
function refreshScreenshots(){
  try{screenshotRows=screenshotCall('screenshotList').items||[];screenshotError='';}
  catch(error){screenshotError=error.message;}
}
let screenshotEpoch=0;
function screenshotUrl(id,kind){return `https://voxfix.local/screenshots/${id}/${kind}?v=${screenshotEpoch}`;}
function imageClipboard(){
  const row=screenshotRows.find(item=>item.id===screenshotPreview);
  let body;
  if(row){
    const crop=screenshotCrop;
    const actions=crop
      ?button('取消裁剪','image-cancel','','text-action')+button('另存裁剪','image-crop-save','','text-action image-primary')
      :button('编辑图片','image-edit','','text-action','<span>编辑</span>')+button('复制图片','image-copy','','text-action',icon('copy')+'<span>复制</span>')+button('裁剪图片','image-crop','','text-action',icon('select-text')+'<span>裁剪</span>')+button('插入聊天','image-send','','text-action image-primary',icon('send')+'<span>插入聊天</span>');
    // 显示规则与安卓画布共用 imageFit()：默认整幅（先看全），高宽比明显超出屏幕时
    // 才给「适应宽度」——按宽度 1:1 铺满、纵向滚动，和长截屏预览是同一种形式。
    const viewWidth=Math.max(1,(keyboard.clientWidth||window.innerWidth||360)-16);
    const fit=imageFit(row.width,row.height,viewWidth,Math.max(1,Math.round(viewWidth*0.66)));
    const widthMode=!crop&&fit.canFitWidth&&imageFitMode==='width';
    const canvas=widthMode
      ?`<div class="clip-image-scroll" role="group" aria-label="长图预览，可上下滚动"><img class="clip-image-full" src="${screenshotUrl(row.id,'image')}" alt="长图预览" draggable="false"></div>`
      :`<svg class="clip-image-canvas" viewBox="0 0 ${row.width} ${row.height}" aria-label="图片预览${crop?'，拖动选择裁剪范围':''}"><image href="${screenshotUrl(row.id,'image')}" width="${row.width}" height="${row.height}"/>${crop?`<rect x="${crop[0]}" y="${crop[1]}" width="${crop[2]-crop[0]}" height="${crop[3]-crop[1]}" fill="#4096ff22" stroke="#4096ff" stroke-width="2" vector-effect="non-scaling-stroke"/>`:''}</svg>`;
    // 切换入口浮在图片右上角，不占动作行：那一行必须保持四个按钮一行放下。
    const fitToggle=fit.canFitWidth&&!crop
      ?button(imageFitMode==='width'?'整幅显示':'适应宽度','image-fit','','clip-fit-toggle')
      :'';
    body=`<div class="clip-image-preview">${canvas}${fitToggle}${crop?'<div class="clip-image-hint">拖动选择范围，另存后保留原图</div>':''}<div class="clip-image-actions">${actions}</div></div>`;
  }else body=`<div class="clip-list clip-image-grid" aria-label="图片剪贴板">${screenshotError?`<div class="empty-state">${esc(screenshotError)}</div>`:screenshotRows.length?screenshotRows.map(imageCard).join(''):'<div class="empty-state">还没有图片<br>圆弧截图保存后会出现在这里</div>'}</div>`;
  return clipHeader()+body+footer()+(screenshotDelete?imageDeleteConfirmation():'');
}
globalThis.voxfixOpenImages=()=>{if(localInput||state.voice)return;state.clipTab='images';resetImageSelection();screenshotPreview=null;screenshotCrop=null;refreshScreenshots();showPage('clipboard');};
globalThis.voxfixImageInserted=(message)=>toast(message);
// The native editor reports back here: the record may have new content, so drop every cached URL.
globalThis.voxfixImageSaved=(saved)=>{screenshotEpoch++;try{refreshScreenshots();}catch(error){screenshotError=error.message;}if(saved)toast('已保存图片修改');if(state.page==='clipboard')render();};
// 原生侧打不开编辑器（已有其它截图任务）时回到这里：必须给用户一句人话，否则就是"点了没反应"。
globalThis.voxfixImageEditFailed=(message)=>{toast(message||'无法打开图片编辑，请先关闭其它截图任务');if(state.page==='clipboard')render();};
function imageAction(action,value){
  try{
    const row=screenshotRows.find(item=>item.id===screenshotPreview);
    if(action==='image-edit'&&row){const result=screenshotCall('screenshotEdit',row.id);if(!result.ok)throw Error('无法打开图片编辑');toast('正在打开图片编辑');return;}
    if(action==='image-send'&&row){if(!nativeIme?.screenshotInsert)throw Error('请在手机 VoxFix 输入法中插入图片');nativeIme.screenshotInsert(row.id);return;}
    if(action==='image-open'&&screenshotRows.some(item=>item.id===value)){screenshotPreview=value;screenshotCrop=null;screenshotRemove=null;imageFitMode='contain';}
    if(action==='image-back'){screenshotPreview=null;screenshotCrop=null;resetImageSelection();imageFitMode='contain';}
    if(action==='image-fit'){imageFitMode=imageFitMode==='width'?'contain':'width';}
    if(action==='image-copy'&&row){const result=screenshotCall('screenshotCopy',row.id);if(!result.ok)throw Error('复制失败，请重试');screenshotEpoch++;refreshScreenshots();toast('已复制图片，可在原应用粘贴');}
    if(action==='image-manage'){screenshotManage=!screenshotManage;screenshotSelected=[];screenshotRemove=null;screenshotDelete=null;}
    if(action==='image-toggle'&&screenshotRows.some(item=>item.id===value))screenshotSelected=screenshotSelected.includes(value)?screenshotSelected.filter(id=>id!==value):[...screenshotSelected,value];
    if(action==='image-select-all')screenshotSelected=screenshotSelected.length===screenshotRows.length?[]:screenshotRows.map(item=>item.id);
    if(action==='image-delete'&&value===screenshotRemove)screenshotDelete=[value];
    if(action==='image-delete-selected'&&screenshotSelected.length)screenshotDelete=[...screenshotSelected];
    if(action==='image-cancel'){screenshotDelete=null;screenshotCrop=null;}
    if(action==='image-delete-confirm'&&screenshotDelete){
      const ids=[...screenshotDelete];screenshotDelete=null;
      try{for(const id of ids){screenshotRows=screenshotCall('screenshotDelete',id).items;screenshotSelected=screenshotSelected.filter(selected=>selected!==id);if(screenshotRemove===id)screenshotRemove=null;}}
      finally{refreshScreenshots();screenshotSelected=screenshotSelected.filter(id=>screenshotRows.some(item=>item.id===id));}
      toast(`已删除 ${ids.length} 张图片`);
    }
    if(action==='image-crop'&&row)screenshotCrop=[0,0,row.width,row.height];
    if(action==='image-crop-save'&&row){screenshotRows=screenshotCall('screenshotCrop',row.id,...screenshotCrop).items;screenshotCrop=null;screenshotPreview=null;toast('已另存裁剪，原图已保留');}
  }catch(error){toast(error.message||'图片操作失败，请重试');}
  render();
  if(screenshotDelete)keyboard.querySelector('.image-confirm [data-action="image-cancel"]')?.focus({preventScroll:true});
}
function resetImageSelection(){screenshotManage=false;screenshotSelected=[];screenshotRemove=null;screenshotDelete=null;clearImageHold();}
function imageHeader(tabs){
  if(screenshotManage)return `<div class="panel-title clip-header image-header image-managing"><div class="clip-header-leading">${ctl('image-manage','退出图片选择','close')}</div><span class="title-note" aria-live="polite">已选 ${screenshotSelected.length} 张</span><div class="clip-header-actions">${button(screenshotSelected.length===screenshotRows.length?'取消全选':'全选','image-select-all','','text-action','',screenshotRows.length?'':' disabled')}${button('删除所选图片','image-delete-selected','','ctl danger',icon('trash'),screenshotSelected.length?'':' disabled')}</div></div>`;
  if(screenshotPreview){const row=screenshotRows.find(item=>item.id===screenshotPreview);return `<div class="panel-title clip-header image-header"><div class="clip-header-leading">${ctl('image-back','返回图片列表','back')}</div><div class="image-preview-title">${screenshotCrop?'裁剪图片':'图片预览'}</div><div class="clip-header-actions">${ctl('return','返回键盘','hide')}</div></div>`;}
  return `<div class="panel-title clip-header image-header"><div class="clip-header-leading">${ctl('return','返回键盘','hide')}</div>${tabs}<div class="clip-header-actions">${button('批量选择图片','image-manage','','ctl',icon('select-text'),screenshotRows.length&&!screenshotError?'':' disabled')}</div></div>`;
}
function imageCard(item){
  const selected=screenshotSelected.includes(item.id),remove=screenshotRemove===item.id;
  // 只标来源（电脑导入）。不要再标"可编辑"——每条记录都能点编辑，那个角标没有区分度，
  // 还会把"电脑"这个真正有用的来源信息顶掉。
  const tag=item.source==='pc'?'<span class="clip-source-ribbon">电脑</span>':'';
  return `<div class="clip-image-tile${selected?' picked':''}">${tag}${button(`${screenshotManage?'选择':'查看'}图片`,screenshotManage?'image-toggle':'image-open',item.id,'clip-image-card',`<img src="${screenshotUrl(item.id,'thumb')}" loading="lazy" draggable="false" alt="截图缩略图">${screenshotManage?`<span class="image-pick" aria-hidden="true">${selected?icon('check'):''}</span>`:''}`,screenshotManage?`aria-pressed="${selected}"`:'')}${remove&&!screenshotManage?button('删除这张图片','image-delete',item.id,'image-remove',icon('close')):''}</div>`;
}
function imageDeleteConfirmation(){return `<div class="clip-menu-backdrop image-confirm-backdrop" data-action="image-cancel"><div class="image-confirm" role="dialog" aria-modal="true" aria-label="确认删除图片"><strong>删除这 ${screenshotDelete.length} 张图片？</strong><p>删除后无法恢复</p><div>${button('取消','image-cancel','','text-action')}${button('确定删除','image-delete-confirm','','text-action danger')}</div></div></div>`;}
function clearImageHold(){clearTimeout(imageHold?.timer);imageHold=null;}
keyboard.addEventListener('pointerdown',event=>{
  if(imageHold){clearImageHold();return;}
  const target=event.target.closest('[data-action="image-open"]');
  if(!target||event.button!==0||screenshotManage)return;
  const hold={id:event.pointerId,x:event.clientX,y:event.clientY,value:target.dataset.value};imageHold=hold;
  hold.timer=setTimeout(()=>{if(imageHold!==hold||state.page!=='clipboard'||state.clipTab!=='images')return;hold.fired=true;screenshotRemove=hold.value;consumedClick={id:hold.id,until:Date.now()+700};render();},500);
});
document.addEventListener('pointermove',event=>{if(imageHold&&event.pointerId===imageHold.id&&Math.hypot(event.clientX-imageHold.x,event.clientY-imageHold.y)>10)clearImageHold();});
for(const type of ['pointerup','pointercancel'])document.addEventListener(type,()=>{if(imageHold?.fired)consumedClick={id:imageHold.id,until:Date.now()+500};clearImageHold();});
window.addEventListener('blur',clearImageHold);
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearImageHold();});
keyboard.addEventListener('contextmenu',event=>{const target=event.target.closest('[data-action="image-open"]');if(!target)return;event.preventDefault();screenshotRemove=target.dataset.value;render();});
keyboard.addEventListener('keydown',event=>{
  if(!screenshotDelete)return;
  if(event.key==='Escape'){event.preventDefault();imageAction('image-cancel');}
  if(event.key==='Tab'){event.preventDefault();const buttons=[...keyboard.querySelectorAll('.image-confirm button')];buttons[(buttons.indexOf(document.activeElement)+(event.shiftKey?-1:1)+buttons.length)%buttons.length]?.focus();}
});

keyboard.addEventListener('pointerdown',event=>{
  const svg=event.target.closest('.clip-image-canvas');if(!svg||!screenshotCrop)return;
  const row=screenshotRows.find(item=>item.id===screenshotPreview);if(!row)return;
  event.preventDefault();event.stopPropagation();svg.setPointerCapture(event.pointerId);
  const point=e=>{const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());return [Math.round(Math.max(0,Math.min(row.width,p.x))),Math.round(Math.max(0,Math.min(row.height,p.y)))];};
  const start=point(event),before=[...screenshotCrop];
  const move=e=>{const end=point(e);screenshotCrop=[Math.min(start[0],end[0]),Math.min(start[1],end[1]),Math.max(start[0],end[0]),Math.max(start[1],end[1])];const r=svg.querySelector('rect');['x','y','width','height'].forEach((key,i)=>r.setAttribute(key,[screenshotCrop[0],screenshotCrop[1],screenshotCrop[2]-screenshotCrop[0],screenshotCrop[3]-screenshotCrop[1]][i]));};
  const end=e=>{svg.removeEventListener('pointermove',move);svg.removeEventListener('pointerup',end);svg.removeEventListener('pointercancel',end);if(e.type==='pointercancel'||screenshotCrop[2]-screenshotCrop[0]<2||screenshotCrop[3]-screenshotCrop[1]<2)screenshotCrop=before;render();};
  svg.addEventListener('pointermove',move);svg.addEventListener('pointerup',end);svg.addEventListener('pointercancel',end);
});
function clipContextMenu(){
  const item=clipMenu.index>=0;
  const rows=item
    ?[...(state.clipTab==='clipboard'?[['context-split','拆词']]:[]),['context-edit','编辑'],...(state.clipTab==='clipboard'?[['context-favorite','添加到常用语']]:[]),['context-copy','复制'],['context-delete','删除']]
    :state.clipTab==='clipboard'
      ?[['snippet-add','添加内容'],['system-paste','从系统剪贴板导入'],['clip-manage','批量管理'],['clear-snippets','清空列表','danger']]
      :[['clear-snippets','清空这个分组的常用语','danger']];
  if(snippetUndo&&snippetUndo.tab===state.clipTab&&(state.clipTab==='clipboard'||snippetUndo.group===currentGroup()))rows.push(['undo-snippet','撤销删除']);
  if(groupUndo)rows.push(['group-undo','撤销删除分组']);
  if(!item)return `<div class="clip-menu-backdrop clip-item-backdrop clip-management-backdrop" data-action="clip-close"><div id="clip-management-menu" class="clip-menu-sheet clip-item-menu clip-management-menu" role="menu" aria-label="更多管理操作">${rows.map(([action,label,cls])=>button(label,action,'','row'+(cls?' '+cls:''),'','role="menuitem" tabindex="-1"')).join('')}</div></div>`;
  return `<div class="clip-menu-backdrop clip-item-backdrop" data-action="clip-close"><div class="clip-menu-sheet clip-item-menu" role="group" aria-label="${esc(clipMenu.text)}">${rows.map(([action,label,cls])=>button(label,action,'','row'+(cls?' '+cls:''))).join('')}</div></div>`;
}
function openClipMenu(index=-1){const list=currentList();clipMenu={index,text:index<0?'':list[index]};render();keyboard.querySelector('.clip-menu-sheet button')?.focus({preventScroll:true});}
function closeClipMenu(){const management=clipMenu?.index===-1;clipMenu=null;state.clipConfirm=null;state.clipGroupMenu=null;render();if(management)keyboard.querySelector('[data-action="clip-manage-menu"]')?.focus({preventScroll:true});}
function paintClipManagement(previous){
  let overlay=keyboard.querySelector('.clip-management-backdrop');
  if(overlay&&previous&&overlay.firstElementChild.innerHTML===previous.firstElementChild.innerHTML){overlay.replaceWith(previous);overlay=previous;}
  if(!overlay){
    if(!previous||state.page!=='clipboard')return;
    keyboard.append(previous);previous.classList.add('closing');previous.inert=true;
    if(previous.motion.playbackRate>0){previous.motion.playbackRate=-1;previous.motion.play();}
    return;
  }
  const menu=overlay.firstElementChild,trigger=keyboard.querySelector('[data-action="clip-manage-menu"]')||keyboard.querySelector('.panel-title');
  const bounds=overlay.getBoundingClientRect(),anchor=trigger.getBoundingClientRect();
  menu.style.left=Math.max(8,Math.min(anchor.right-bounds.left-menu.offsetWidth,bounds.width-menu.offsetWidth-8))+'px';
  menu.style.top=Math.max(0,anchor.bottom-bounds.top+6)+'px';
  menu.style.maxHeight=Math.max(50,keyboard.querySelector('.keyboard-footer').getBoundingClientRect().top-bounds.top-parseFloat(menu.style.top)-8)+'px';
  menu.style.transformOrigin=(anchor.left+anchor.width/2-bounds.left-parseFloat(menu.style.left))+'px '+(anchor.top+anchor.height/2-bounds.top-parseFloat(menu.style.top))+'px';
  overlay.classList.remove('closing');overlay.inert=false;
  if(!overlay.motion){
    const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
    overlay.motion=menu.animate([{opacity:0,transform:reduce?'none':'translateY(-6px) scale(.95)'},{opacity:1,transform:'none'}],{duration:180,easing:'cubic-bezier(.23,1,.32,1)',fill:'both'});
    overlay.motion.onfinish=()=>{if(overlay.classList.contains('closing'))overlay.remove();};
  }else if(overlay.motion.playbackRate<0){overlay.motion.playbackRate=1;overlay.motion.play();}
}
function saveSnippets(){try{localStorage.setItem('voxfix-snippets-v1',JSON.stringify({clips,phrases:phraseGroups,clipSignature:/^[a-f0-9]{64}$/.test(nativeClipSignature)?nativeClipSignature:''}));mirrorPref('snippets',{clips,phrases:phraseGroups,pcClips});updatePhraseOptions();return true;}catch{const message='未能保存，请检查可用空间后重试';if(localInput===$('snippet-content'))$('snippet-error').textContent=message;else toast(message);return false;}}
function setSnippetList(list,tab=state.clipTab,group=currentGroup()){const previous=tab==='clipboard'?clips:group.items;if(tab==='clipboard')clips=list;else group.items=list;if(saveSnippets())return true;if(tab==='clipboard')clips=previous;else group.items=previous;return false;}
function openSnippet(index=-1){
  splitRequest++;
  if(localInput){state.page='letters';render();localInput.focus();toast('请先保存或取消当前编辑');return;}
  const original=index<0?'':currentList()[index];
  snippetEdit={...(snippetDraft?.edit||{tab:state.clipTab,index,original,group:state.clipGroup}),language:state.language,layout:state.layout};
  $('snippet-title').textContent=(snippetEdit.index<0?'添加':'编辑')+(snippetEdit.tab==='clipboard'?'剪贴板内容':`常用语 · ${currentGroup().name}`);
  $('snippet-content').value=snippetDraft?.text??original;snippetDraft=null;$('snippet-error').textContent='';
  if(nativeIme){if(state.comp)commit(commitTarget());localInput=$('snippet-content');editor=localInput;localPanel.append(snippetForm);localPanel.hidden=false;state.page='letters';}
  else snippetDialog.showModal();$('snippet-content').focus();
}
const layouts = [['9','9键拼音','拼'],['26','26键拼音','拼'],['en26','26键英文','EN']];
function layoutPanel() {
  return `<div class="panel-title"><span>键盘选择</span>${button('返回键盘','return','','',icon('back'))}</div><div class="layout-grid">${layouts.map(([id,label,glyph])=>button(label,'layout',id,(id==='en26'?state.layout==='26'&&state.language==='en':id==='26'?state.layout==='26'&&state.language==='zh':state.layout===id)?'selected':'',`<span class="layout-icon">${glyph}</span><span>${label}</span>`)).join('')}</div>${footer()}`;
}
function emojiPanel() {
  return `<div class="emoji-body">${memeSearch.render()}</div>${footer()}`;
}
const memeInput=document.createElement('input'),memeHost=document.createElement('div');
memeInput.type='search';memeInput.inputMode='none';memeInput.autocomplete='off';memeInput.spellcheck=false;memeInput.maxLength=80;
memeInput.placeholder='搜索表情包';memeInput.setAttribute('aria-label','搜索表情包');
const memeSearch=createMemeSearch({
  update:()=>{if(localInput===memeInput||state.page==='emoji')render();},
  insert:id=>{if(localInput===memeInput)closeMemeSearch();if(typeof nativeIme?.insertMeme==='function')nativeIme.insertMeme(id);else toast('请在手机 VoxFix 输入法中插入图片');}
});
function openMemeSearch(){
  if(localInput===memeInput)return;
  if(localInput){toast('请先保存或取消当前编辑');return;}
  if(state.comp)commit(commitTarget());
  localInput=memeInput;editor=memeInput;state.comp=null;englishPrefix='';associatedWords=[];
  state.page='letters';localPanel.replaceChildren(memeHost);nativeIme?.searchFocus?.(true);render();memeInput.focus({preventScroll:true});
}
function closeMemeSearch(){
  if(localInput!==memeInput)return;
  if(state.comp)commit(commitTarget());
  const query=memeInput.value;closeLocalEditor();state.page='emoji';memeSearch.search(query);render();
}
function paintMemeSearch(){
  const typing=localInput===memeInput,browsing=state.page==='emoji';
  memeSearch.activate((typing||browsing)&&!state.hidden);
  if(typing){const colors=getComputedStyle(keyboard);for(const name of ['--key-bg','--key-color','--muted','--kb-bg'])memeHost.style.setProperty(name,colors.getPropertyValue(name));if(!state.comp&&!nativeComposition&&!state.voice)memeSearch.schedule(memeInput.value);memeSearch.paint(memeHost);}
  const slot=(typing?memeHost:keyboard).querySelector('.meme-input-slot');
  if(slot&&(typing||browsing)){if(!typing)memeInput.value=memeSearch.query;if(!slot.contains(memeInput))slot.append(memeInput);}
}
memeInput.addEventListener('focus',openMemeSearch);
memeInput.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();closeMemeSearch();}});
localPanel.addEventListener('click',event=>{if(localInput!==memeInput)return;const button=event.target.closest('[data-action^="meme-"]');if(button){event.preventDefault();activate(button.dataset.action,button.dataset.value);}});
globalThis.voxfixMemeInsertion=(message,accepted)=>{if(accepted){state.page='letters';render();}toast(message);};
// 功能菜单里符号/数字/编辑/设置没有专属图标，用方形字标代替，避免四个一模一样的方块。
const menuGlyphs={symbols:'符',numbers:'123',edit:'编',lexicon:'典',custom:'设','screen-text':'截','screen-text-fix':'修'};
// 模块开关：原生侧 Modules.json() 给的是「自身开关」（voice/screentext/scroll/watermark/record/translate），
// 父子依赖在这里算一遍。桥不可用（浏览器试用页）时一律视为开启，不改变原有试用体验。
const moduleParents={scroll:'screentext',watermark:'screentext',record:'screentext',translate:'screentext'};
// screen-text（开启/关闭截图工具）恒可见：模块关掉后它是键盘内唯一的恢复入口；
// 截图设置与自检随 screentext 隐藏。词典/表情/剪贴板/电脑同步已不设模块开关，功能常开。
const menuModule={'screenshot-settings':'screentext'};
let moduleSnapshot;
function modulesSnapshot(){
  if(moduleSnapshot!==undefined)return moduleSnapshot;
  try{const raw=nativeIme?.modules?.();moduleSnapshot=raw?JSON.parse(raw):null;}catch{moduleSnapshot=null;}
  return moduleSnapshot;
}
function moduleOn(key){
  const snapshot=modulesSnapshot(); if(!snapshot)return true;
  let cursor=key;
  while(cursor){ if(snapshot[cursor]===false)return false; cursor=moduleParents[cursor]; }
  return true;
}
function moduleEntryVisible(id){ const key=menuModule[id]; return !key||moduleOn(key); }
globalThis.voxfixScreenTextChanged=()=>{if(state.page==='menu')render();};
// 一键恢复的结果：成功直接刷新菜单文案，失败给出可执行的下一步。
globalThis.voxfixScreenTextRepaired=(code)=>{
  screenTextFix=null;
  if(code==='OK')toast('截图入口已恢复');
  else if(code==='DENIED')toast('缺少写入安全设置权限，请到系统设置手动开启');
  else if(code==='DISABLED'){toast('服务未启用，正在打开系统设置');nativeIme?.screenTextSettings?.();}
  else toast('恢复失败，请到系统设置手动开启');
  render();
};
// 「一键恢复」现在走完整恢复：开模块、写开关、重建窗口或重绑。
globalThis.voxfixScreenTextReset=(code)=>{
  screenTextFix=null;
  if(code==='OK')toast('截图入口已恢复');
  else if(code==='BUSY')toast('正在截图或录屏，结束后再试');
  else if(code==='WINDOW_MISSING')toast('服务已连上，窗口仍未出现：再点一次恢复');
  else if(code==='DENIED')toast('缺少写入安全设置权限，请到系统设置手动开启');
  else if(code==='DISABLED'){toast('服务未启用，正在打开系统设置');nativeIme?.screenTextSettings?.();}
  else toast('恢复失败，请到系统设置手动开启');
  render();
};
// 装机/系统回收会把无障碍服务标成 Crashed 且不再自动重绑，圆弧就静默消失；菜单里给出可见状态与修复入口。
function screenTextHealthLabel(){
  if(!nativeIme?.screenTextHealth)return '截图工具 · 未连接';
  try{
    const h=JSON.parse(nativeIme.screenTextHealth()||'{}');
    if(h.code==='OK')return '截图工具正常';
    if(h.code==='ARC_OFF')return '圆弧已关闭 · 修复';
    if(h.code==='MODULE_OFF')return '屏幕取字已关闭 · 修复';
    if(h.code==='WINDOW_MISSING')return '圆弧未显示 · 修复';
    if(h.code==='BUSY')return '截图或录屏中';
    if(h.code==='DISABLED')return '截图工具未启用 · 修复';
    return '截图工具异常 · 修复';
  }catch{return '截图工具 · 修复';}
}
function screenTextFixSheet(){
  const h=screenTextFix||{};
  // 健康态不再裸 toast：给出状态与下一步（打开设置 / 关闭），不自动跳页。
  if(h.code==='OK')return `<div class="clip-menu-backdrop" data-action="screen-text-fix-close"><div class="clip-menu-sheet" role="dialog" aria-modal="true" aria-label="截图工具自检"><div class="clip-menu-title">截图工具自检</div><div class="clip-fix-note">服务正常：无障碍服务已连接，圆弧入口就绪。</div>${button('打开截图设置','screen-text-settings','','row')}${button('关闭','screen-text-fix-close','','clip-menu-cancel')}</div></div>`;
  const detail=h.code==='DISABLED'?'无障碍服务未启用：到系统设置里打开「VoxFix 截图工具」。'
    :h.code==='ARC_OFF'?'服务正常，但圆弧开关是关的：点「一键恢复」会重新开启并挂上。'
    :h.code==='MODULE_OFF'?'「屏幕取字」模块被关掉了：一键恢复会重新开启它。'
    :h.code==='WINDOW_MISSING'?'服务在，但圆弧窗口没有挂出来：一键恢复会重建窗口。'
    :h.code==='BUSY'?'正在截图或录屏：结束后再恢复，避免打断当前任务。'
    :h.code==='CRASHED'?'服务被系统停掉了（装机、系统回收都会这样）：点「一键恢复」重新绑定。'
    :'状态未知：先点「一键恢复」，仍失败再去系统设置手动开启。';
  return `<div class="clip-menu-backdrop" data-action="screen-text-fix-close"><div class="clip-menu-sheet" role="dialog" aria-modal="true" aria-label="截图工具自检"><div class="clip-menu-title">截图工具自检</div><div class="clip-fix-note">${esc(detail)}</div>${button('一键恢复','screen-text-repair','','row')}${button('去系统设置','screen-text-settings','','row')}${button('取消','screen-text-fix-close','','clip-menu-cancel')}</div></div>`;
}
// 试用页（无原生桥）的统一说明弹层：入口在真机键盘上才可执行，
// 弹层给出原因与「重新检测」，替代原先只弹一行 toast 的无效反馈。
let trialNotice=null,trialNoticeAction=null;
function trialSheet(){
  if(!trialNotice)return '';
  return `<div class="clip-menu-backdrop" data-action="trial-close"><div class="clip-menu-sheet" role="dialog" aria-modal="true" aria-label="试用页说明"><div class="clip-menu-title">${esc(trialNotice.title)}</div><div class="clip-fix-note">${esc(trialNotice.detail)}</div>${button('重新检测','trial-retry','','row')}${button('知道了','trial-close','','clip-menu-cancel')}</div></div>`;
}
function menuPanel() { moduleSnapshot=undefined; return `<div class="panel-title"><span>${nativeIme?'功能菜单':'功能菜单 · 试用页'}</span>${button('返回键盘','return','','',icon('back'))}</div><div class="menu-grid">${[['symbols','符号'],['numbers','数字'],['edit','编辑文字'],['lexicon','词典'],['custom','键盘设置'],['screenshot-settings','截图工具栏设置'],['screen-text',nativeIme?.screenTextEnabled?.()?'关闭截图工具':'开启截图工具'],['screen-text-fix',screenTextHealthLabel()]].filter(([id])=>moduleEntryVisible(id)).map(([id,label])=>button(label,id,'','',`<span class="menu-glyph">${menuGlyphs[id]||icon(id)}</span><span>${label}</span>`)).join('')}</div>${footer()}${screenTextFix?screenTextFixSheet():''}${trialSheet()}`; }
function editPanel() { return `<div class="panel-title"><span>${nativeIme?'编辑文字':'编辑文字 · 补充试用'}</span>${button('返回键盘','return','','',icon('back'))}</div><div class="menu-grid">${[['select-all','全选'],['copy-text','复制'],['cut-text','剪切'],['paste-last','粘贴'],['cursor-left','左移'],['cursor-right','右移'],['delete','删除'],['enter',localInput?'换行':enterLabel]].map(([id,label])=>button(label,id,'',id==='delete'?'key':'',icon(id==='delete'?'delete':'copy')+`<span>${label}</span>`)).join('')}</div>${footer()}`; }
const VOICE_PHASES=['loading','listening','paused','cancel','recognizing'];
const VOICE_TITLES={loading:'正在开启麦克风',listening:'倾听中',paused:'已暂停',cancel:'松手取消',recognizing:'识别中'};
const VOICE_HINTS={loading:'稍等片刻',listening:'松手输入 · 上滑取消',paused:'点继续，接着说',cancel:'下滑继续说',recognizing:'轻点取消'};
const VOICE_ARM=55;               // 上滑到这个距离就进入取消区
let voicePanelFresh=false;        // 本次 render 是否播进场；一次会话只播一次
const voiceReduced=matchMedia('(prefers-reduced-motion: reduce)');
let voiceRenderer=null;
function voiceHint(phase){return VOICE_HINTS[phase]||'';}
function voiceStage(phase) {
  return `<div class="voice-stage ${phase}" aria-hidden="true"><div class="voice-follow"><div class="voice-orb"><span class="voice-red"></span><canvas class="voice-texture" hidden></canvas></div></div></div>`;
}
function voicePanel() {
  const phase=state.voice.phase;
  const entering=voicePanelFresh; voicePanelFresh=false;
  return `<div class="voice-panel ${phase}${entering?' entering':''}" data-action="cancel-recognition" role="status" aria-live="polite"><span class="voice-title">${VOICE_TITLES[phase]||''}</span>${voiceStage(phase)}<span class="voice-hint">${voiceHint(phase)}</span><button type="button" class="voice-cancel" data-action="cancel-recognition">取消识别</button></div><div class="voice-filler"></div>${footer()}`;
}
// 只改类名与文案，不重建 DOM。拖拽 / 声幅期间必须走这条。
function paintVoice() {
  const panel=keyboard.querySelector('.voice-panel'), phase=state.voice?.phase;
  const mic=keyboard.querySelector('.keyboard-footer .voice-toggle');
  const dismiss=canDismissVoiceAssociations(),paused=Boolean(state.voice?.typingPaused||dismiss||voicePanelPaused());
  mic?.classList.toggle('arming',Boolean(state.voice?.tap&&phase==='loading'&&!paused));
  mic?.classList.toggle('active',Boolean(state.voice?.tap&&state.voice.micReady&&phase==='listening'&&!paused));
  mic?.classList.toggle('recognizing',Boolean(state.voice?.tap&&phase==='recognizing'));
  mic?.classList.toggle('typing-paused',paused);
  mic?.classList.toggle('dismiss-associations',dismiss);
  if(mic)mic.setAttribute('aria-label',dismiss?'收起联想，继续语音':phase==='recognizing'?'识别中':state.voice?'结束语音并上屏':'开始语音输入');
  if(mic&&state.voice?.tap){mic.style.setProperty('--mic-scale',(1.02+tapMicLevel*.08).toFixed(3));mic.style.setProperty('--mic-outer-scale',(1.02+tapMicLevel*.1).toFixed(3));mic.style.setProperty('--mic-alpha',(.48+tapMicLevel*.22).toFixed(3));mic.style.setProperty('--mic-outer-alpha',(.28+tapMicLevel*.18).toFixed(3));}
  if(!panel||!phase) return;
  for(const node of [panel,panel.querySelector('.voice-stage')]) if(node) for(const name of VOICE_PHASES) node.classList.toggle(name,name===phase);
  const title=panel.querySelector('.voice-title'), text=VOICE_TITLES[phase]||'';
  if(title&&title.textContent!==text) title.textContent=text;
  const hint=panel.querySelector('.voice-hint');
  if(hint)hint.textContent=voiceHint(phase);
  const stage=panel.querySelector('.voice-stage');
  if(stage)stage.style.visibility=state.voice.micReady===false?'hidden':'';
}
let voiceRaf=null, voiceLast=0;
let tapMicLevel=0,tapMicRelease=null;
let voiceLevel=0, voiceLevelTarget=0, voiceLevelAt=0, voiceFlow=0, voiceElapsed=0;
let ballSize=1, ballVel=0;
let voiceDragT=0, voiceDragShift=0;     // 上滑跟手
function setVoiceLevel(level){
  if(state.voice?.tap){
    if(state.voice.phase!=='listening')return;
    tapMicLevel=voiceReduced.matches?0:Number.isFinite(level)?Math.max(0,Math.min(1,level)):0;
    paintVoice();
    clearTimeout(tapMicRelease);
    const session=state.voice;
    tapMicRelease=setTimeout(()=>{if(state.voice===session){tapMicLevel=0;paintVoice();}},260);
    return;
  }
  voiceLevelTarget=Number.isFinite(level)?Math.max(0,Math.min(1,level)):0;
  voiceLevelAt=performance.now();
}
function voiceFrame(now){
  if(!state.voice){stopVoiceLoop();return;}
  const dt=Math.min(.05,(now-voiceLast)/1000);voiceLast=now;voiceElapsed+=dt;
  const ph=state.voice.phase, listening=ph==='listening'||ph==='cancel';
  // A missed/silent meter callback must release the last loud reading.
  let target=listening&&now-voiceLevelAt<260?voiceLevelTarget:0;
  if(state.voice.demo&&listening)target=Math.pow(Math.max(0,Math.sin(voiceElapsed*3.8)),2)*.65;
  voiceLevel+=(target-voiceLevel)*(1-Math.exp(-dt/(target>voiceLevel ? .055 : .18)));
  const rest=ph==='recognizing' ? .86 : ph==='loading' ? .94 : ph==='paused' ? .96 : 1;
  if(!listening){const release=Math.exp(-dt/.08);voiceDragT*=release;voiceDragShift*=release;}
  const size=rest+voiceLevel*.10;
  // Small fixed steps keep the same spring at 60/120Hz and after a delayed frame.
  for(let remaining=dt;remaining>0;){const step=Math.min(remaining,1/120);ballVel+=((size-ballSize)*100-ballVel*10)*step;ballSize+=ballVel*step;remaining-=step;}
  const s=voiceReduced.matches?1:ballSize*(1-voiceDragT*.24);
  const follow=keyboard.querySelector('.voice-follow');
  if(follow)follow.style.transform=`translateY(${voiceReduced.matches?0:voiceDragShift.toFixed(1)}px) scale(${s.toFixed(4)})`;
  const orb=keyboard.querySelector('.voice-orb');
  if(orb){orb.style.setProperty('--red',voiceDragT.toFixed(3));orb.style.setProperty('--mic',voiceLevel.toFixed(3));}
  if(!voiceReduced.matches&&ph!=='paused')voiceFlow+=dt*(listening ? .38+voiceLevel*1.5 : .22);
  voiceRenderer?.draw(voiceReduced.matches?0:voiceFlow,voiceLevel,voiceDragT,ph==='paused'||ph==='loading'?1:0);
  voiceRaf=requestAnimationFrame(voiceFrame);
}
function startVoiceLoop(){ if(!voiceRaf){ voiceLast=performance.now(); voiceRaf=requestAnimationFrame(voiceFrame); } }
function stopVoiceLoop(){ cancelAnimationFrame(voiceRaf); voiceRaf=null; }
// 新会话从"小气球"开始长；上一次会话的拖拽/红色也要清掉
function beginVoiceBall(){keyboard.querySelector('.voice-ghost')?.remove();ballSize=.96;ballVel=0;voiceLevel=voiceLevelTarget=voiceDragT=voiceDragShift=voiceFlow=voiceElapsed=0;}
// 上滑取消：整颗球近乎 1:1 跟手，同步缩小并交叉淡入红调。越过阈值只切类名，不 render。
// 位移上限随缩小量放宽，保证球顶不会顶出键盘区被 #phone 裁掉。
function syncVoiceDrag(g,clientY) {
  if(!state.voice) return;
  const stage=keyboard.querySelector('.voice-stage');
  if(!stage) return;
  const dy=Math.min(0,clientY-g.y);
  if(dy<-2) stage.classList.add('dragging');
  if(!stage.classList.contains('dragging')) return;
  const t=Math.min(1,Math.abs(dy)/VOICE_ARM);
  voiceDragT=t;
  voiceDragShift=Math.max(-(34+18*t),dy*.9);
  const cancelled=dy<=-VOICE_ARM;
  if(cancelled!==g.cancel){ g.cancel=cancelled; state.voice.phase=cancelled?'cancel':state.voice.micReady===false?'loading':'listening'; paintVoice(); }
}
// 退场：状态立刻清空（不影响任何逻辑与测试），把面板摘下来当"幽灵"原位重放一次内收动画。
function exitVoice() {
  clearTimeout(tapMicRelease);tapMicLevel=0;
  stopVoiceLoop();
  const renderer=voiceRenderer;voiceRenderer=null;
  const live=keyboard.querySelector('.voice-panel');
  const kb=keyboard.getBoundingClientRect();
  const ghost=live?{node:live,rect:live.getBoundingClientRect(),cls:[...live.classList].filter(name=>name!=='voice-panel').join(' ')}:null;
  state.voice=null; render();
  if(!ghost){renderer?.dispose();return;}
  const {node,rect,cls}=ghost;
  node.className=('voice-ghost '+cls+' leaving').trim();
  node.style.cssText=`position:absolute;left:${rect.left-kb.left}px;top:${rect.top-kb.top}px;width:${rect.width}px;height:${rect.height}px;margin:0;z-index:5;pointer-events:none`;
  keyboard.append(node);
  setTimeout(()=>{node.remove();renderer?.dispose();},220);
}
function popup() {
  if (state.popup==='switcher') return `<div class="popup">${button('讯飞输入法小米版','dismiss-popup','','selected','讯飞输入法小米版　✓')}${button('键盘设置','custom')}</div>`;
  if (state.popup?.type==='key') return `<div class="popup key-popup" style="left:${state.popup.x}px;top:${state.popup.y}px">${state.popup.options.map((s,i)=>button(s,'long-insert',s,i===state.popup.choice?'selected':'')).join('')}</div>`;
  return '';
}
function preserveVoiceToggle(previous) {
  const next=keyboard.querySelector('.keyboard-footer .voice-toggle');
  if(!previous||!next||previous===next)return;
  const attributes=[...next.attributes],oldDisc=previous.querySelector('.voice-mic-disc'),newDisc=next.querySelector('.voice-mic-disc');
  if(!oldDisc||!newDisc)return;
  next.replaceWith(previous);
  // Resolve the old colors before retargeting so the shared control can crossfade its states.
  getComputedStyle(oldDisc).backgroundColor;
  for(const attribute of attributes)if(attribute.name!=='class')previous.setAttribute(attribute.name,attribute.value);
  previous.removeAttribute('style');
  const oldGlyph=oldDisc.querySelector('.voice-mic-glyph'),newGlyph=newDisc.querySelector('.voice-mic-glyph');
  if(oldGlyph&&newGlyph&&oldGlyph.innerHTML!==newGlyph.innerHTML)oldGlyph.innerHTML=newGlyph.innerHTML;
  previous.className=next.className;
}
// 键盘内容分两层写：页内容（字母/候选/各种面板）与覆盖层（悬浮 popup、选字编辑框）。
// 编辑框里的删除、复制、方向键每按一次都会走 render()，以前每次都整块重写 .keyboard 的 innerHTML，
// 几十个键节点连同 .kb-recede 的亮度滤镜层要整体重新栅格化，用户看到的就是「背景字母闪一下」。
// 现在页内容没变就一个节点都不动，只按需换覆盖层。
let lastPageSignature=null,pageChildCount=0,lastOverlayHtml=null,lastPageParts=[];
// 底部滑轨的开标签带着锁定/选择/光标位置，删一个字就会变；它由 syncPageDrift 原地抄过去，
// 不参与「页内容变没变」的比较，否则每次删除又会整块重建。
const CURSOR_ZONE_TAG=/<div class="cursor-zone[^>]*>/;
function pageSignature(html){return html.replace(CURSOR_ZONE_TAG,'<div class="cursor-zone">');}
function syncPageDrift(pageHtml){
  const box=document.createElement('template');box.innerHTML=pageHtml;
  const next=box.content.querySelector('.keyboard-footer .cursor-zone');
  const live=keyboard.querySelector(':scope > .keyboard-footer > .cursor-zone');
  if(!next||!live)return;
  live.className=next.className;
  for(const name of ['aria-label','aria-valuenow'])live.setAttribute(name,next.getAttribute(name)||'');
}
function paintKeyboardContent(pageHtml,overlayHtml,previousEditor,previousBackdrop){
  const signature=pageSignature(pageHtml);
  const changed=signature!==lastPageSignature;
  if(changed){
    const box=document.createElement('template');box.innerHTML=pageHtml;
    const fresh=[...box.content.children],live=[...keyboard.children].slice(0,pageChildCount),parts=fresh.map(node=>node.outerHTML);
    if(state.page!=='letters'||localInput||state.voice&&!state.voice.tap){
      keyboard.innerHTML=pageHtml+overlayHtml;
      lastPageSignature=signature;lastOverlayHtml=overlayHtml;lastPageParts=parts;pageChildCount=fresh.length;
      const nextEditor=keyboard.querySelector(':scope > .selection-editor');
      if(previousEditor&&nextEditor){previousEditor.innerHTML=nextEditor.innerHTML;nextEditor.replaceWith(previousEditor);if(previousBackdrop)keyboard.querySelector(':scope > .selection-editor-backdrop')?.replaceWith(previousBackdrop);}
      return true;
    }
    // Compare generated markup, not live pressed/scroll/animation state; unchanged keys stay mounted.
    for(let i=0;i<fresh.length;i++){
      if(live[i]&&parts[i]===lastPageParts[i])continue;
      if(live[i])live[i].replaceWith(fresh[i]);else keyboard.insertBefore(fresh[i],keyboard.children[i]||null);
    }
    for(const node of live.slice(fresh.length))node.remove();
    lastPageSignature=signature;lastPageParts=parts;pageChildCount=fresh.length;
  }
  syncPageDrift(pageHtml);
  if(overlayHtml===lastOverlayHtml)return changed;
  lastOverlayHtml=overlayHtml;
  const box=document.createElement('template');box.innerHTML=overlayHtml;
  const fresh=[...box.content.children];
  // 退场幽灵与正在收起的浮层不归覆盖层管，这里不碰它们。
  const stale=[...keyboard.children].slice(pageChildCount).filter(node=>!node.classList.contains('voice-ghost')&&!node.classList.contains('closing'));
  // 同一个编辑框/遮罩节点继续沿用，只换内部 HTML：入场动画不重放、面板位置也不跳。
  for(const selector of ['.selection-editor','.selection-editor-backdrop']){
    const oldNode=stale.find(node=>node.matches(selector)),newNode=fresh.find(node=>node.matches(selector));
    if(oldNode&&newNode){
      const oldTrack=oldNode.querySelector('.selection-mini-track'),newTrack=newNode.querySelector('.selection-mini-track');
      if(oldTrack&&newTrack){oldTrack.className=newTrack.className;oldTrack.setAttribute('aria-label',newTrack.getAttribute('aria-label'));}
      newNode.replaceWith(oldNode);
    }
  }
  for(const node of stale)if(node.isConnected)node.remove();
  keyboard.append(...fresh);
  return changed;
}
function pageLabel() {
  if(state.page==='clipboard-split')return '剪贴板拆词';
  if(state.voice) return `${state.voice.tap?'点按语音':'长按空格语音'} · ${state.voice.phase==='loading'?'开启麦克风':state.voice.phase==='paused'?'已暂停':state.voice.phase==='recognizing'?'识别中':state.voice.phase==='cancel'?'上滑取消':'倾听中'}${state.voice.demo?'（演示）':''}`;
  return {letters:state.layout==='9'?'9键中文':state.language==='zh'?'26键中文':'26键英文',candidates:'全部候选',numbers:'数字键盘',symbols:`${state.symbol}符号`,clipboard:state.clipTab==='clipboard'?'剪贴板':'常用语',layouts:'键盘选择',emoji:'表情',menu:'功能菜单 · 补充试用',edit:'编辑文字 · 补充试用'}[state.page] || '键盘';
}
function render() {
  if(candidateContact&&!quoteEditor&&!privateField&&!document.hidden){candidateRenderPending=true;return;}
  for(const node of keyboard.querySelectorAll('[data-scroll-key]'))scrollPositions.set(node.dataset.scrollKey,node.scrollTop);
  const previousVoiceToggle=keyboard.querySelector('.keyboard-footer .voice-toggle');
  const previousCandidates=keyboard.querySelector('.candidate-visible'),previousReference=keyboard.querySelector('.clipboard-slot');
  const restoredScroll=candidateRestoreScroll;candidateRestoreScroll=null;
  const candidateScroll=restoredScroll??previousCandidates?.scrollLeft??0;
  // 呼出动效前置采样：「键盘是否刚从收起态回来」「上一帧有没有编辑框」（innerHTML 重建前抓，别放后面）。
  const wasHidden=keyboard.hidden;
  const previousEditor=keyboard.querySelector(':scope > .selection-editor');
  const previousBackdrop=keyboard.querySelector(':scope > .selection-editor-backdrop');
  const previousManagement=keyboard.querySelector('.clip-management-backdrop');
  const managementFocus=previousManagement?.contains(document.activeElement)?document.activeElement:null;
  const hadEditor=!!previousEditor;
  if(wasHidden&&!state.hidden)kbArrivedAt=performance.now();
  // 语音期间不把可见编辑框置为只读：只读的 textarea/input 不再绘制插入光标（实测确认）。
  // 输入守卫已由 keydown / pointerdown 分支（state.voice 直接返回）负责。
  $('send').disabled=Boolean(state.voice);
  snippetForm.querySelector('button[type=submit]').disabled=Boolean(state.voice)||Boolean(quoteEditor&&!editor.value.trim());
  $('snippet-split').disabled=Boolean(state.voice)||!$('snippet-content').value.trim();
  const localEditing=Boolean(clipSearch)||localInput&&state.page!=='clipboard-split';
  const searchIdle=clipSearch&&state.page==='letters'&&!state.comp&&!(clipSearch.target==='host'&&(associatedWords.length||englishPrefix));
  keyboard.className=`keyboard${state.night?' night':''}${localEditing?' local-edit':''}${state.page==='clipboard-split'?' clip-split-page':''}${clipSearch?' clip-search-mode':''}${state.voice?.tap?' tap-voice':''}`;
  const landscape=document.documentElement.classList.contains('landscape-ime');
  const baseHeight=landscape?258:settings.height;
  const maxHeight=landscape?(nativeIme.maxKeyboardHeight?.()||347):550;
  const requestedLocalHeight=clipSearch?(clipSearch.keys?176+(searchIdle?45:0):baseHeight):localEditing?(localInput===memeInput?Math.max(80,Math.min(199,maxHeight-baseHeight)):localInput===$('snippet-content')?128:44):0;
  const localHeight=landscape?Math.min(requestedLocalHeight,clipSearch&&!clipSearch.keys?baseHeight:maxHeight-baseHeight):requestedLocalHeight;
  const keyboardHeight=clipSearch?(clipSearch.keys?baseHeight+(landscape?localHeight:176):baseHeight):baseHeight+localHeight;
  localPanel.hidden=!localEditing;
  localPanel?.classList.toggle('snippet-edit',localInput===$('snippet-content'));
  localPanel.classList.toggle('clip-search-panel',Boolean(clipSearch));
  localPanel.classList.toggle('meme-edit-panel',localInput===memeInput);
  localPanel.classList.toggle('night',state.night);
  localPanel.classList.toggle('search-keys-hidden',Boolean(clipSearch&&!clipSearch.keys));
  localPanel.classList.toggle('search-host-target',Boolean(clipSearch&&clipSearch.target==='host'));
  $('phone').style.setProperty('--local-editor-height',localHeight+'px');
  $('phone').style.setProperty('--clip-search-total',keyboardHeight+'px');
  for(const [key,value] of Object.entries({'--keyboard-height':keyboardHeight+'px','--key-font':settings.fontSize+'px','--key-gap':settings.gap+'px','--key-radius':settings.radius+'px','--kb-bg':settings.background})) keyboard.style.setProperty(key,value);
  keyboard.hidden=state.hidden; $('reopen').hidden=!state.hidden;
  const pages={letters:()=>state.layout==='9'?nine():letters(),candidates:candidatePanel,numbers,symbols:symbolPanel,clipboard,'clipboard-split':clipboardSplitPanel,layouts:layoutPanel,emoji:emojiPanel,menu:menuPanel,edit:editPanel};
  // 退场幽灵要在重绘后活下来（它只活 260ms），否则一次多余的 render 就会把动画吞掉。
  const voiceGhost=keyboard.querySelector(':scope > .voice-ghost');
  if(state.voice&&!state.voice.tap&&keyboard.querySelector(':scope > .voice-panel'))paintVoice();
  else{
    voiceRenderer?.dispose();voiceRenderer=null;
    const pageHtml=clipSearch&&!clipSearch.keys?'':state.voice&&!state.voice.tap?voicePanel():(pages[state.page]||letters)();
    const rebuilt=paintKeyboardContent(pageHtml,popup()+selectionEditor(),previousEditor,previousBackdrop);
    if(rebuilt)preserveVoiceToggle(previousVoiceToggle);
    if(state.voice){paintVoice();if(!state.voice.tap)voiceRenderer=createVoiceOrb(keyboard.querySelector('.voice-texture'));}
    if(voiceGhost)keyboard.append(voiceGhost);
  }
  if(clipSearch)paintClipSearch();else{const header=keyboard.querySelector('.clip-header');if(header)updateClipSearchHeader(header,false);}
  paintMemeSearch();
  // 编辑框呼出动效挂点：面板新出现才播（面板在场期间的普通重绘不重播）；退后态由 .kb-recede 表达，
  // 收起时同一过渡对称还原。只切 filter/transform/opacity，键位几何与面板开合无关的断言仍然成立。
  const editorVisible=!!keyboard.querySelector(':scope > .selection-editor');
  if(!editorVisible){keyboardEntrance?.cancel();keyboardEntrance=null;}
  keyboard.classList.toggle('kb-recede',editorVisible);
  if(editorVisible&&!hadEditor){
    const mode=kbArrivedAt&&performance.now()-kbArrivedAt<400?'B':'A';
    kbArrivedAt=0;
    playEditorEntrance(mode);
  }
  if(gesture?.target.classList.contains('key')){
    const held=[...keyboard.querySelectorAll('.key')].find(key=>key.dataset.action===gesture.action&&key.dataset.value===(gesture.value||''));
    if(held){held.classList.add('pressed');gesture.target=held;}
  }
  // 面板内的连删每删一次都会重绘：新按钮节点上补回按压态，手指按住的视觉不会中途消失。
  else if(gesture?.panelDelete){
    const held=keyboard.querySelector('.selection-delete');
    if(held&&held!==gesture.target){held.classList.add('pressed');gesture.target=held;}
  }
  const candidates=keyboard.querySelector('.candidate-visible');
  if(candidates && (restoredScroll!==null||previousCandidates?.dataset.query===candidates.dataset.query))candidates.scrollLeft=candidateScroll;
  if(previousReference&&!privateField&&!noPersonalizedLearning&&keyboard.querySelector('.clipboard-slot'))keyboard.querySelector('.clipboard-slot').replaceWith(previousReference);
  syncClipboardReference();
  layoutCandidateGrid();
  keyboard.classList.toggle('text-selecting',Boolean(state.cursorDrag?.selecting));syncSelectionFeedback();
  for(const [selector,id] of [['.number-strip','numbers'],['.symbol-grid','symbols:'+state.symbol],['.clip-list','clipboard:'+state.clipTab],['.t9-symbols','nine'],['.candidate-grid','candidates:'+candidateMode+':'+(state.comp?.raw||associatedWords.join(','))],['.emoji-body','emoji']]){
    const node=keyboard.querySelector(selector);if(node){node.dataset.scrollKey=id;const top=scrollPositions.get(id)||0;if(selector==='.candidate-grid')while(top+node.clientHeight>node.scrollHeight&&appendCandidates()){}node.scrollTop=top;}
  }
  updateCandidatePages();
  const splitGrid=keyboard.querySelector('.clip-split-grid');
  if(splitGrid){splitGrid.dataset.scrollKey='clipboard-split';splitGrid.scrollTop=scrollPositions.get('clipboard-split')||0;}
  const itemMenu=keyboard.querySelector('.clip-item-menu:not(.clip-management-menu)');
  if(itemMenu){
    const row=[...keyboard.querySelectorAll('.clip-text')].find(node=>node.dataset.value===clipMenu.text);
    const kb=keyboard.getBoundingClientRect(),anchor=row?.getBoundingClientRect(),menu=itemMenu.getBoundingClientRect();
    itemMenu.style.left=Math.max(8,Math.min((anchor?.left??kb.left)-kb.left+15,kb.width-menu.width-8))+'px';
    itemMenu.style.top=Math.max(8,Math.min((anchor?.top??kb.top)-kb.top+8,kb.height-menu.height-8))+'px';
  }
  paintClipManagement(previousManagement);
  if(managementFocus?.isConnected&&!managementFocus.closest('.closing'))managementFocus.focus({preventScroll:true});
  $('page-label').textContent=state.hidden?'键盘已收起':pageLabel();
  $('send').innerHTML=icon(editor.value?'send':'voice');
  // 「来自剪贴板」标签悬在键盘上沿之外（真机由原生 popup 画），键盘高度与「有没有预览」完全无关：
  // 这里绝不能再拿 clip-preview 的实测高度反推增量——45.14 这种亚像素值经 Math.ceil 后会让整块键盘
  // 在有预览／没预览之间抖 1 CSS px，正是用户抱怨的「顶出来」。高度仍由上面的基础路径统一决定。
  const clipPreview=keyboard.querySelector('.clip-preview');
  if(nativeIme)nativeIme.clipHint?.(clipPreview?clipCandidateLabel():'');
  if(nativeIme)nativeIme.resize(Math.ceil(keyboardHeight));
  paintReferenceHighlight();
  syncCursorFeedback();
  nightShade.hidden=!state.night||state.hidden;
  nightShade.style.height=($('phone').getBoundingClientRect().bottom-keyboard.getBoundingClientRect().top)+'px';
  nativeSettings?.classList.toggle('night',state.night);
  document.querySelectorAll('#quick-pages button').forEach(b=>b.setAttribute('aria-pressed', b.dataset.value===state.page));
  reportCandidatesVisible();
  const editing=!state.hidden&&!localInput&&(state.selectionActions||gesture?.action==='cursor-gesture'||voicePanelPaused());
  if(editing!==selectionEditingCache){selectionEditingCache=editing;nativeIme?.selectionEditing?.(editing);}
}
function feedback(message) { $('feedback').textContent=message; }
function toast(message) { clearTimeout(toastTimer); $('toast').textContent=message; $('toast').hidden=false; toastTimer=setTimeout(()=>$('toast').hidden=true,2600); feedback(message); }
function persist() { updatePhraseOptions();try { localStorage.setItem('voxfix-layout-v1',JSON.stringify(settings));mirrorPref('layout',settings); } catch { feedback('当前浏览器不能保存设置，可以导出文件留存。'); } }
function applyText(result, end=result.cursor) { editor.value=result.text; editor.setSelectionRange(result.cursor,end); editor.scrollTop=editor.scrollHeight;paintReferenceHighlight(); $('send').innerHTML=icon(editor.value?'send':'voice'); if(nativeIme&&!localInput&&state.comp)nativeIme.compose(state.comp.raw); }
function insert(value) { state.clipCandidate='';englishPrefix='';if(nativeIme&&state.comp){commit(commitTarget());if(state.comp)commit(state.comp.raw);}learningChain=[];state.comp=null;rememberContext(value);if(nativeIme&&!localInput){nativeIme.commit(value);applyText({text:'',cursor:0});return;} applyText(replaceRange(editor.value,editor.selectionStart,editor.selectionEnd,value)); }
function commit(word) {
  if(!state.comp)return;
  if(state.language==='en'&&state.layout==='9'){
    const previous=state.comp;
    if(nativeIme&&!localInput){nativeIme.commit(word);applyText({text:'',cursor:0});}
    else applyText(replaceRange(editor.value,previous.start,previous.start+previous.raw.length,word));
    state.comp=null;englishPrefix='';context='';learningChain=[];
    if(state.page==='candidates')state.page='letters';
    return;
  }
  const nativeRows=nativePinyinActive()?JSON.parse(nativeIme.pinyinCandidates(state.comp.raw,state.page==='candidates'?2000:240)):null;
  if(localInput&&nativeRows&&typeof nativeIme.pinyinChooseLocal==='function'&&word!==state.comp.raw&&word&&(nativeRows.words||[]).includes(word)){
    const selected=JSON.parse(nativeIme.pinyinChooseLocal(state.comp.raw,word));
    if(!selected.committed){toast('未能选词，请重试');return;}
    const previous=state.comp,remaining=selected.remaining||'';
    recordChoice(previous.raw.slice(0,previous.raw.length-remaining.length),word,nativeRows.preedit);
    if(!clipSearch)rememberContext(word);
    applyText(replaceRange(editor.value,previous.start,previous.start+previous.raw.length,word+remaining));
    state.comp=remaining?{start:previous.start+word.length,raw:remaining}:null;
    if(state.page==='candidates')state.page='letters';return;
  }
  if(nativeRows&&!localInput&&word!==state.comp.raw&&word&&(nativeRows.words||[]).includes(word)&&/[\u3400-\u9fff]/.test(word)){
    const selected=JSON.parse(nativeIme.pinyinChoose(state.comp.raw,word,settings.rememberInput&&!privateField&&!noPersonalizedLearning));
    if(!selected.committed){feedback('当前选词未提交，请重新选择。');return;}
    recordChoice(state.comp.raw.slice(0,state.comp.raw.length-selected.remaining.length),word,nativeRows.preedit);
    rememberContext(word);state.comp=selected.remaining?{start:0,raw:selected.remaining}:null;
    applyText({text:selected.remaining,cursor:selected.remaining.length});
    if(state.page==='candidates')state.page='letters';return;
  }
  if((!nativeIme||localInput)&&editor.value.slice(state.comp.start,state.comp.start+state.comp.raw.length)!==state.comp.raw){state.comp=null;render();return;}
  const previous=state.comp,consumed=state.language==='zh'&&(state.layout!=='9'||previous.pinyin)?pinyinConsumed(previous.raw,word):previous.raw.length,remaining=previous.raw.slice(consumed);
  // 拼音联动时输入码已换成拼音串，librime 的 composing 与 JS 候选不同名，
  // 不再用「librime 是否接受该词」做前置校验，避免误报未提交。
  const checked=nativeIme&&!localInput&&!previous.pinyin&&typeof nativeIme.commitAccepted==='function';
  if(checked&&!JSON.parse(nativeIme.commitAccepted(word)).committed){feedback('文字未提交，请重试。');return;}
  recordChoice(previous.raw.slice(0,consumed),word,nativeRows?.preedit);
  rememberContext(word);
  if(nativeIme&&!localInput){state.comp=remaining?{start:0,raw:remaining,pinyin:previous.pinyin}:null;if(!checked)nativeIme.commit(word);applyText({text:remaining,cursor:remaining.length});}
  else{applyText(replaceRange(editor.value,previous.start,previous.start+previous.raw.length,word+remaining));state.comp=remaining?{start:previous.start+word.length,raw:remaining,pinyin:previous.pinyin}:null;}
  if(state.page==='candidates')state.page='letters';
}
// shift 供实体键盘传入：软键用 state.shift，电脑键盘用这一击自己的 Shift 状态。
function inputLetter(value,shift=state.shift) {
    state.clipCandidate='';
    // 九键英文：按键是 2-9 的数字码，交给 T9 词库预测；旧实现直接 insert 数字，
    // 打一句英文会变成一串数字，和 26 键英文完全不是一回事。
    if(state.layout==='9'&&state.language==='en'){
      if(!/^[2-9]$/.test(String(value)))return;
      const start=editor.selectionStart;
      if(!state.comp||start!==state.comp.start+state.comp.raw.length||start!==editor.selectionEnd)state.comp={start,raw:''};
      state.comp.raw+=String(value);
      applyText(replaceRange(editor.value,start,editor.selectionEnd,String(value)));
      return;
    }
    if(nativeIme&&!localInput&&state.language==='en'){const prior=englishPrefix,char=shift?value.toUpperCase():value.toLowerCase();insert(char);englishPrefix=privateField?'':(prior+char).slice(-60);return;}
    const start=editor.selectionStart;
    if(state.comp?.pinyin)state.comp={start,raw:''};
    if(!state.comp || start!==state.comp.start+state.comp.raw.length || start!==editor.selectionEnd) state.comp={start,raw:''};
    const letter=state.language==='zh'?value.toLowerCase():value;
    const result=replaceRange(editor.value,start,editor.selectionEnd,letter);
    state.comp.raw+=letter; applyText(result);
}
// 只有「没有拼音组合、只剩联想候选」时，删除键才先收起联想并回到快捷工具栏，不碰输入框正文。
// 拼音组合（含九键/本地输入）和英文候选都不在此列：删除仍是正常退格，只删最后一个字符/字母。
function associationBarVisible(){
  return !state.comp && state.language==='zh' && associatedWords.length>0 && (!privateField || localInput);
}
function dismissAssociationBar(){
  context='';learningChain=[];associatedWords=[];
  if(state.page==='candidates')state.page='letters';
  if(editor===$('editor')&&$('send'))$('send').innerHTML=icon(editor.value?'send':'voice');
  render();
}
// keepPanel：面板内的删除入口用。删除仍然完全走主键盘那一套（选区优先、否则删光标前一字、连删同一节奏），
// 只是「删除」属于选字流程里的动作，删除后起点锁定照旧失效（原生 delete 也会清 anchor），但面板留着。
// 返回 false 表示这一次删除已经收掉候选/拼音组合的边界：同一次按住连删到此为止，不越过边界去删已上屏正文。
function deleteText(keepPanel=false) {
  if(associationBarVisible()){dismissAssociationBar();return false;}
  // 展开的候选面板在没有拼音、没有联想时只是一个候选列表页：删除只退回键盘工具栏。
  if(!state.comp && state.page==='candidates'){
    context='';learningChain=[];associatedWords=[];state.page='letters';render();return false;
  }
  learningChain=[];
  const hadSelectionActions=state.selectionActions;
  if(keepPanel&&hadSelectionActions)releaseSelectionLock();else clearSelectionLock();
  // 先记录删除前候选栏是否可见：清空文本后必须把联想/英文候选一起刷掉，否则会留下“文字删完了候选还在”。
  const hadCandidateBar=Boolean(englishPrefix)||(state.language==='zh'&&associatedWords.length>0)||state.page==='candidates';
  const hadComposition=Boolean(state.comp);
  context='';learningChain=[];associatedWords=[];
  if(nativeIme&&!localInput&&!state.comp){
    // 连删期间不再每个 tick 重建整键盘：只有候选栏内容确实会变化时才刷新。
    nativeIme.delete();englishPrefix=englishPrefix.slice(0,-1);
    if(hadCandidateBar||englishPrefix||hadSelectionActions)render();
    return true;
  }
  const result=erase(editor.value,editor.selectionStart,editor.selectionEnd);
  if(state.comp && editor.selectionStart===state.comp.start+state.comp.raw.length) { state.comp.raw=state.comp.raw.slice(0,-1); if(!state.comp.raw) state.comp=null; } else state.comp=null;
  applyText(result); render();
  if(nativeIme&&!localInput&&!state.comp)nativeIme.compose('');
  if(!state.comp && !associatedWords.length && state.page==='candidates'){state.page='letters';render();}
  return !(hadComposition&&!state.comp);
}
function showPage(page) { endClipboardSplit();if(state.voice&&!(state.voice.tap&&!localInput&&['numbers','symbols'].includes(page))) cancelVoice();clipMenu=null;state.clipGroupMenu=null;state.clipConfirm=null;clearTimeout(clipHold?.timer);clipHold=null;clipDrag=null;if(clipFling){cancelAnimationFrame(clipFling);clipFling=0;}if(['letters','numbers','symbols'].includes(state.page))state.returnPage=state.page;if(page==='symbols'){const origin=['letters','numbers'].includes(state.page)?state.page:state.returnPage;if(origin!=='symbols')state.symbolReturn=origin;}state.popup=null;state.page=page;state.hidden=false;render(); }
function showTab(name) { if(nativeIme&&name==='custom'){$('custom-panel').hidden=false;nativeSettings.showModal();return;} $('try-panel').hidden=name!=='try'; $('custom-panel').hidden=name!=='custom'; document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-selected',b.dataset.tab===name)); }
function startVoice(tap=false) {
  if(state.voice)return;
  moduleSnapshot=undefined;
  if(!moduleOn('voice')){toast('语音输入已在模块管理中关闭');return;}
  learningChain=[];
  englishPrefix='';
  if(nativeIme){
    if(!nativeIme.voiceReady()){toast('语音正在准备，请稍后再试。');return;}
    // 语音启动前先把当前拼音按第一候选收掉，并清空联想/英文/剪贴板候选：
    // 候选框在的时候原生会按「正在打字」把语音静音，导致长按空格看似在听、实际不出字；
    // 语音上屏后也不该再挂着一排旧候选。
    if(state.comp){const word=currentCandidates()[0]||state.comp.raw;commit(word);if(state.comp)commit(state.comp.raw);}
    state.comp=null;englishPrefix='';context='';learningChain=[];associatedWords=[];state.clipCandidate='';
    referencePopup=null;referenceMatches=[];clipReference='';referenceWanted='';clearTimeout(referenceTimer);
    if(state.page==='candidates')state.page='letters';
    state.popup=null;
    state.voice={phase:'loading',micReady:false,tap,local:localInput,snapshot:localInput?{text:editor.value,start:editor.selectionStart,end:editor.selectionEnd}:null};
    if(!tap){beginVoiceBall();voicePanelFresh=true;}
    reportCandidatesVisible();
    if(localInput)nativeIme.startLocalVoice();else nativeIme.startVoice();
    render();if(!tap)startVoiceLoop();return;
  }
  // 网页端不再连接电脑语音服务：真实识别只在手机原生侧，本页固定走交互演示。
  state.comp=null; state.popup=null;
  const snapshot={text:editor.value,start:editor.selectionStart,end:editor.selectionEnd};
  if(!tap)beginVoiceBall();state.voice={phase:'listening',snapshot,demo:true,tap,micReady:true};if(!tap)voicePanelFresh=true;render();if(!tap)startVoiceLoop();
  feedback('语音交互演示：不录音，松手后输入示例文字。真实识别与标点在手机上运行。');
  const session=state.voice, units=[...new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(settings.voiceText)].map(s=>s.segment);
  let count=0;
  state.voiceTimer=setInterval(()=>{ if(state.voice!==session) return; if(session.phase==='listening') { count=Math.min(units.length,count+1); applyText(voiceResult(snapshot,units.slice(0,count).join(''))); } },550);
}
function cancelVoice() { if(!state.voice) return; if(nativeIme){nativeIme.cancelVoice();if(state.voice.local===editor)applyText(voiceResult(state.voice.snapshot,'',true),state.voice.snapshot.end);exitVoice();return;} clearInterval(state.voiceTimer);state.voice.controller?.cancel(); applyText(voiceResult(state.voice.snapshot,'',true),state.voice.snapshot.end); exitVoice(); }
function preserveVoice(session) {
  if(nativeIme){nativeIme.stopVoice();exitVoice();return;}
  clearInterval(state.voiceTimer);session.controller?.cancel();
  if(session.text)applyText(voiceResult(session.snapshot,session.text));
  else applyText(voiceResult(session.snapshot,'',true),session.snapshot.end);
  exitVoice();
}
function finishVoice(cancelled) {
  if(!state.voice) return;
  if(nativeIme){if(cancelled){cancelVoice();return;}nativeIme.stopVoice();state.voice.phase='recognizing';render();return;}
  clearInterval(state.voiceTimer);
  if(cancelled) { cancelVoice(); return; }
  const session=state.voice; session.phase='recognizing'; render();
  setTimeout(()=>{ if(state.voice!==session) return; applyText(voiceResult(session.snapshot,settings.voiceText)); exitVoice(); feedback('语音演示结束；本页未使用真实语音识别。'); },900);
}
function activate(action,value='',prefix=englishPrefix) {
  if(action.startsWith('image-')){imageAction(action,value);return;}
  if(action==='voice-toggle'){if(canDismissVoiceAssociations()){context='';learningChain=[];associatedWords=[];if(state.page==='candidates')state.page='letters';render();return;}if(state.voice){if(state.voice.phase!=='recognizing')finishVoice(false);}else startVoice(true);return;}
  if(action==='meme-done'||localInput===memeInput&&['enter','return','emoji'].includes(action)){closeMemeSearch();return;}
  if(localInput===memeInput&&['clipboard','menu','layouts','hide'].includes(action))closeMemeSearch();
  if(action==='meme-clear'){memeInput.value='';if(localInput===memeInput){state.comp=null;englishPrefix='';context='';associatedWords=[];applyText({text:'',cursor:0});}memeSearch.search('');render();return;}
  if(action.startsWith('meme-')){memeSearch.action(action,value);return;}
  if(action==='clip-search-toggle'){if(clipSearch)closeClipSearch();else openClipSearch();return;}
  if(action==='clip-search-paste'){pasteClipSearch(value);return;}
  if(action==='clip-search-keys'&&clipSearch){clipSearch.keys=!clipSearch.keys;if(clipSearch.keys)state.page='letters';render();if(clipSearch.keys&&localInput)clipSearchInput.focus({preventScroll:true});return;}
  if(clipSearch&&localInput&&action==='enter'){if(state.comp)commit(commitTarget());clipSearch.keys=false;state.page='letters';render();return;}
  if(clipSearch&&action==='return'){closeClipSearch();return;}
  if(clipSearch&&['clip-manage-menu','snippet-add','clipboard'].includes(action))closeClipSearch();
  if(action==='context-split'){const text=clipMenu?.text;if(text&&clips.includes(text))openClipboardSplit(text);return;}
  if(action==='split-word'){
    const i=Number(value),session=clipboardSplit;if(!session||!Number.isInteger(i)||i<0||i>=session.words.length)return;
    chooseClipboardWords(session.selected.includes(i)?session.selected.filter(index=>index!==i):[...session.selected,i]);return;
  }
  if(action==='split-all'){if(clipboardSplit)chooseClipboardWords(clipboardSplit.selected.length===clipboardSplit.words.length?[]:clipboardSplit.words.map((_,i)=>i));return;}
  if(action==='split-copy'){copyClipboardSplit();return;}
  if(action==='split-return'){endClipboardSplit(true);render();return;}
  if(clipboardSplit)endClipboardSplit();else if(action!=='context-split')splitRequest++;
  if(!['letter','nine','candidate','split','nine-split','space','more-candidates','candidate-mode','candidate-page','shift'].includes(action))learningChain=[];
  if(action!=='clip-tab'||value!=='clipboard')clipTabTap=null;
  // 关闭面板只收起面板：正文、光标、选区与起点锁定都按原样保留。
  if(action==='selection-close'){state.selectionActions=false;render();return;}
  // 面板内的删除（读屏/外接键盘触发的 click 也走这里）：面板开着时主键盘被遮罩挡住，
  // 所以这里的 delete 只可能来自面板按钮；与主键盘删除键同一套逻辑，删除后面板留着。
  if(action==='delete'&&state.selectionActions){deleteText(true);return;}
  // 除「保留现有选区」的几个操作外，其它按键都会改正文 —— 旧起点随之失效，锁定一并清掉。
  if(!['select-all','copy-text','cut-text','paste-text','paste-last','selection-step'].includes(action))clearSelectionLock();
  else if(['cut-text','paste-text','paste-last'].includes(action))clearSelectionLock();
  if(action==='selection-step'){selectionStep(...value.split(',').map(Number));return;}
  if(hasNativePinyin&&!fullPinyinLoaded&&action==='layout'&&value==='9')loadFullPinyin().catch(()=>feedback('拼音词库未能加载。'));
  if(nativeIme){
    if(action==='hide'){nativeIme.hide();return;}
    if(action==='switcher'){nativeIme.switcher();return;}
    if(action==='clipboard')nativeIme.refreshClipboard();
    if(action==='system-paste'){clipMenu=null;render();nativeIme.importClipboard();return;}
    if(action==='enter'&&!localInput){englishPrefix='';if(state.comp)commit(commitTarget());else nativeIme.enter();render();return;}
    if(['language','twentysix','layout'].includes(action)&&state.comp)commit(commitTarget());
    // 光标/选区被这些动作改过之后，英文前缀已经不对应当前位置；候选必须收起，
    // 否则点旧候选可能按旧前缀去替换别处的文字。
    if(!localInput&&['select-all','copy-text','cut-text','paste-text','cursor-left','cursor-right'].includes(action)){if(state.comp)commit(commitTarget());englishPrefix='';nativeIme.edit(action);render();return;}
  }
  switch(action) {
    case 'english-candidate': nativeIme.completeEnglish(prefix,value);englishPrefix='';break;
    case 'letter': inputLetter(value); break;
    case 'insert': case 'long-insert': insert(value); state.popup=null; break;
    case 'candidate': commit(value); break;
    case 'association-candidate': insert(value);break;
    case 'more-candidates': candidateMode='words';state.page=state.page==='candidates'?'letters':'candidates';break;
    case 'candidate-mode': candidateMode=candidateMode==='words'?'characters':'words';break;
    case 'candidate-pinyin': {
      if(!state.comp)break;
      if(state.layout==='9'&&!state.comp.pinyin&&!/[a-z]/.test(state.comp.raw)){
        const raw=value;if(!raw)break;
        if(nativeIme&&!localInput){state.comp={start:state.comp.start,raw,pinyin:true};nativeIme.compose(raw);applyText({text:raw,cursor:raw.length});}
        else{applyText(replaceRange(editor.value,state.comp.start,state.comp.start+state.comp.raw.length,raw));state.comp={...state.comp,raw,pinyin:true};}
        break;
      }
      const head=firstSyllable(state.comp.raw);
      if(!head||head===value)break;
      const raw=value+state.comp.raw.slice(head.length);
      if(nativeIme&&!localInput){state.comp.raw=raw;nativeIme.compose(raw);applyText({text:raw,cursor:raw.length});}
      else{applyText(replaceRange(editor.value,state.comp.start,state.comp.start+state.comp.raw.length,raw));state.comp.raw=raw;}
      break;
    }
    case 'candidate-page': {
      const grid=keyboard.querySelector('.candidate-grid');
      if(grid){const step=Math.max(1,Math.round(grid.clientHeight/57.1))*57.1;if(value==='down'&&grid.scrollTop+grid.clientHeight+step>=grid.scrollHeight)appendCandidates();grid.scrollTop+=(value==='up'?-1:1)*step;updateCandidatePages();}
      return;
    }
    case 'delete': deleteText(); return;
    case 'space': if(state.comp){commit(currentCandidates()[0]);if(state.language==='en')insert(' ');}else insert(' ');break;
    case 'enter': if(state.comp) commit(state.comp.raw); else insert('\n'); break;
    case 'language': state.comp=null;englishPrefix='';context='';learningChain=[];associatedWords=[];state.language=state.language==='zh'?'en':'zh'; state.layout=state.layout==='9'?'9':'26'; break;
    case 'shift': state.shift=state.shift?0:1; break;
    case 'split': if(state.comp&&!state.comp.raw.endsWith("'"))inputLetter("'"); break;
    case 'nine': inputLetter(value);break;
    case 'nine-split': if(state.comp&&!state.comp.raw.endsWith("'"))inputLetter("'");break;
    case 'clear-pinyin': if(state.comp)commit('');break;
    case 'twentysix': state.layout='26';state.comp=null;state.page='letters';break;
    case 'letters': state.page='letters'; break;
    case 'numbers': case 'symbols': case 'layouts': case 'emoji': case 'menu': case 'edit': showPage(action); return;
    case 'clipboard': state.clipTab='clipboard'; showPage('clipboard'); return;
    case 'night': state.night=!state.night; break;
    case 'hide': state.hidden=true; break;
    case 'return': state.popup=null; state.page=state.returnPage; break;
    case 'dismiss-popup': state.popup=null;break;
    case 'symbol-back': state.page=state.symbolReturn; state.locked=false; break;
    case 'symbol-category': state.symbol=value; break;
    case 'symbol-lock': state.locked=!state.locked; break;
    case 'symbol': insert(value); if(symbolPairs.has(value)){if(nativeIme&&!localInput)nativeIme.moveCursor(-1);else editor.setSelectionRange(editor.selectionEnd-1,editor.selectionEnd-1);} if(!state.locked) state.page=state.symbolReturn; break;
    case 'clip-tab': {
      // 首次点击会重建按钮，按两次点击计时兼容触屏，不能依赖 DOM dblclick。
      if(value==='clipboard'){
        const now=performance.now();
        if(clipTabTap!==null&&now-clipTabTap<=350){state.clipLocked=!state.clipLocked;clipTabTap=null;}
        else clipTabTap=now;
      }
      if(!['clipboard','images','phrases'].includes(value))return;
      state.clipTab=value;clipMenu=null;state.clipConfirm=null;state.clipGroupMenu=null;state.clipManage=false;state.clipSelected=[];
      if(value==='images'){screenshotPreview=null;screenshotCrop=null;resetImageSelection();refreshScreenshots();}break;
    }
    case 'paste': insert(value); clipMenu=null; if(!state.clipManage&&!(state.clipTab==='clipboard'&&state.clipLocked))state.page=state.returnPage; break;
    case 'clip-candidate-insert': state.clipCandidate='';insert(value);break;
    case 'clipboard-results': case 'clipboard-reference': if(referencePopup)closeReferencePopup();else if(referenceMatches.length){referencePopup={query:state.comp?.raw,matches:referenceMatches,scroll:0,candidateScroll:keyboard.querySelector('.candidate-visible')?.scrollLeft||0};paintClipboardReference();}return;
    case 'clipboard-result': if(!clips.includes(value)&&latestClipboard!==value){closeReferencePopup();syncClipboardReference();toast('这条内容已移除，请重新选择');return;}insertClipboardReference(value);return;
    case 'clip-candidate-dismiss': state.clipCandidate='';break;
    case 'toolbar-custom': { const row=settings.customToolbar.find(item=>item.id===value); if(row)insert(row.text); break; }
    case 'clip-pick': state.clipSelected=state.clipSelected.includes(value)?state.clipSelected.filter(item=>item!==value):[...state.clipSelected,value]; break;
    case 'clip-select-all': state.clipSelected=[...currentList()];break;
    case 'clip-manage': state.clipManage=!state.clipManage;state.clipSelected=[];state.clipConfirm=null;clipMenu=null;break;
    case 'clip-manage-menu': if(clipMenu?.index===-1)closeClipMenu();else openClipMenu();return;
    case 'clip-manage-delete': if(!state.clipSelected.length){toast('先勾选要删除的内容。');return;} state.clipConfirm={action:'clip-manage-delete',title:`删除所选 ${state.clipSelected.length} 条记录？`};break;
    case 'clip-group': state.clipGroup=Math.max(0,Math.min(phraseGroups.length-1,Number(value)||0));clipMenu=null;state.clipGroupMenu=null;break;
    case 'clip-group-add': clipMenu=null;if(localInput){toast('请先保存或取消当前编辑');render();return;} if(nativeIme){openPhraseGroupEditor();return;} { let name='';try{name=window.prompt('新建常用语分组名称（最多 8 个字）')||'';}catch{} if(name)try{createPhraseGroup(name);}catch(error){toast(error.message);} } return;
    case 'group-menu-close': closeGroupMenu();return;
    case 'group-rename': { const index=state.clipGroupMenu?.index;state.clipGroupMenu=null;if(index===undefined)break; if(nativeIme){openPhraseGroupEditor(index);return;} { let name='';try{name=window.prompt('重命名分组（最多 8 个字）',phraseGroups[index]?.name||'')||'';}catch{} if(name)try{renamePhraseGroup(index,name);}catch(error){toast(error.message);} } break; }
    case 'group-delete': { const index=state.clipGroupMenu?.index;state.clipGroupMenu=null;const group=phraseGroups[index];if(!group)break;
      if(phraseGroups.length<=1){toast('至少要保留一个常用语分组');break;}
      state.clipConfirm={action:'group-delete',value:String(index),title:`删除分组「${group.name}」及其中 ${group.items.length} 条常用语？`};break; }
    case 'group-undo': clipMenu=null;undoGroupDelete();break;
    case 'clip-confirm-cancel': state.clipConfirm=null;break;
    case 'clip-confirm-ok': { const pending=state.clipConfirm;state.clipConfirm=null;if(!pending)break;
      if(pending.action==='clip-manage-delete'){if(removeSnippets(text=>state.clipSelected.includes(text)))state.clipSelected=[];}
      else if(pending.action==='snippet-delete'){
        if(pending.tab!==state.clipTab||pending.tab==='phrases'&&pending.group!==currentGroup()||!currentList().includes(pending.text)){toast('内容已更新，请重新长按。');break;}
        removeSnippets(text=>text===pending.text);
      }
      else if(pending.action==='clear-snippets')removeSnippets(()=>true);
      else if(pending.action==='group-delete'){try{deletePhraseGroup(Number(pending.value));}catch(error){toast(error.message);}}
      break; }
    case 'clip-close': closeClipMenu();return;
    case 'context-edit': case 'context-delete': case 'context-favorite': case 'context-copy':{
      const text=clipMenu?.text,list=currentList(),index=list.indexOf(text);clipMenu=null;
      if(index<0){toast('内容已更新，请重新长按。');render();return;}
      if(action==='context-edit'){openSnippet(index);render();return;}
      if(action==='context-delete'){state.clipConfirm={action:'snippet-delete',text,tab:state.clipTab,group:currentGroup(),title:'是否确定删除该条记录？'};render();return;}
      if(action==='context-favorite'){const group=phraseGroups[0],before=[...group.items];try{if(addPhraseItem(group,text)){if(saveSnippets()){snippetUndo=null;toast('已添加到常用语。');}else group.items=before;}}catch(error){toast(error.message);}break;}
      if(nativeIme){nativeIme.copy(text);}else if(!navigator.clipboard?.writeText)toast('系统复制不可用，可短按内容插入输入框后复制。');else navigator.clipboard.writeText(text).catch(()=>toast('系统复制未获授权，可短按内容插入输入框后复制。'));break;
    }
    case 'snippet-add': clipMenu=null;openSnippet();render();return;
    case 'snippet-edit': openSnippet(Number(value));return;
    case 'snippet-delete': clipMenu=null;removeSnippets((text,i)=>i===Number(value));break;
    case 'clear-snippets': {clipMenu=null;state.clipConfirm={action:'clear-snippets',title:state.clipTab==='clipboard'?'确定清空剪贴板的所有内容？':'确定清空这个分组的常用语？'};break;}
    case 'undo-snippet': clipMenu=null;undoSnippetDelete();break;
    case 'system-paste': clipMenu=null;render();if(!navigator.clipboard?.readText){openSnippet();toast('请粘贴系统剪贴板内容。');return;}navigator.clipboard.readText().then(text=>{if(!text.trim())throw Error('系统剪贴板没有文字');clips=addSnippet(clips,text);snippetUndo=null;saveSnippets();render();}).catch(()=>{openSnippet();toast('可在这里粘贴系统剪贴板内容。');});return;
    case 'layout': if(['9','26','en26'].includes(value)){state.layout=value==='en26'?'26':value;state.language=value==='en26'?'en':'zh';state.comp=null;state.page='letters';}break;
    case 'switcher': state.popup=state.popup==='switcher'?null:'switcher'; break;
    case 'custom': syncControls(); showTab('custom'); state.popup=null; feedback('设置自动保存。'); break;
    // 词典入口：手机上打开与电脑版同构的词语/错法编辑器；试用页没有该窗口时回到设置里的词库区。
    case 'lexicon': if(nativeIme?.openDictionary){nativeIme.openDictionary();return;} showTab('custom'); state.popup=null; $('lexicon-actions').hidden=false; feedback('试用页没有词典窗口，个人词库在这里导入导出。'); break;
    case 'screen-text': if(nativeIme?.toggleScreenText){nativeIme.toggleScreenText();return;} trialNotice={title:'屏幕取字',detail:'需在安卓输入法里使用：本页是键盘试用页，没有原生桥接。在真机键盘的功能菜单里点「开启截图工具」。'};trialNoticeAction='screen-text';render();return;
    case 'screen-text-fix': {
      if(!nativeIme?.screenTextHealth){trialNotice={title:'截图工具自检',detail:'需在安卓输入法里运行：本页是键盘试用页，没有原生桥接。'};trialNoticeAction='screen-text-fix';render();return;}
      try{screenTextFix=JSON.parse(nativeIme.screenTextHealth()||'{}');}catch{screenTextFix={code:'FAILED'};}
      // 健康态也不再裸 toast：直接显示状态面板（含「打开截图设置」按钮）。
      render();return;
    }
    case 'screen-text-fix-close': screenTextFix=null;render();return;
    case 'trial-close': trialNotice=null;trialNoticeAction=null;render();return;
    case 'trial-retry': { const again=trialNoticeAction; trialNotice=null;trialNoticeAction=null; if(again)activate(again); return; }
    case 'screen-text-repair': {
      if(!nativeIme?.screenTextReset){
        if(!nativeIme?.screenTextRepair){toast('截图工具修复需在安卓输入法中运行。');return;}
        toast('正在恢复截图入口…');nativeIme.screenTextRepair();return;
      }
      toast('正在恢复截图入口…');nativeIme.screenTextReset();return;
    }
    case 'screen-text-settings': screenTextFix=null;render();if(nativeIme?.screenTextSettings)nativeIme.screenTextSettings();else toast('需在安卓输入法中运行。');return;
    case 'screenshot-settings': if(nativeIme?.openScreenTextSettings){nativeIme.openScreenTextSettings();return;} trialNotice={title:'截图工具栏设置',detail:'需在安卓输入法里打开：本页是键盘试用页，没有原生桥接。'};trialNoticeAction='screenshot-settings';render();return;
    case 'cancel-recognition': if(state.voice?.tap||state.voice?.phase==='recognizing') { cancelVoice(); } return;
    case 'select-all': editor.setSelectionRange(0,editor.value.length);localSelection=null;selectedCount=characterCount(editor.value); state.comp=null; break;
    case 'copy-text': case 'cut-text': { const text=editor.value.slice(editor.selectionStart,editor.selectionEnd); if(selectedCount===0||!text)break; {try{clips=addSnippet(clips,text);snippetUndo=null;saveSnippets();}catch(error){toast(error.message);return;} if(settings.clipboardCandidate)state.clipCandidate=text; if(action==='cut-text') { if(editor.selectionStart===editor.selectionEnd) applyText({text:'',cursor:0}); else insert(''); } if(nativeIme)nativeIme.copy(text);else navigator.clipboard?.writeText(text).catch(()=>toast('已存入本页剪贴板，系统复制未获授权。')); } break; }
    case 'paste-last': if(clips[0]) insert(clips[0]); break;
    case 'cursor-left': case 'cursor-right': { state.comp=null; const segments=[...new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(editor.value)].map(s=>s.index); segments.push(editor.value.length); const pos=action==='cursor-left'?segments.filter(p=>p<editor.selectionStart).at(-1)??0:segments.find(p=>p>editor.selectionEnd)??editor.value.length; editor.setSelectionRange(pos,pos); break; }
    default: return;
  }
  if(['language','twentysix','layout'].includes(action))fieldPreference=null;
  if(['language','twentysix','layout','night'].includes(action))saveKeyboard();
  render();
}

// 按键按压态只由 JS 的 .pressed 驱动：官方（讯飞小米版白皮）按下就是换一张
// rgba(202,208,220,.451) 的 9-patch，直接叠在键盘底上，无过渡、无缩放、无位移。
// CSS 里**不能**再给 .key 写 :active —— Android WebView 对 :active 的清除不可靠
// （首次触摸还会被当成 hover 起点），会出现"松手了颜色还在"，这正是颜色退不走的根因。
function clearKeyPress(){keyboard.querySelectorAll('.key.pressed,.selection-delete.pressed,.voice-toggle.pressed').forEach(node=>node.classList.remove('pressed'));}
// 字母键长按浮层：顺序固定为「大写 ｜ 键帽提示 ｜ 小写」，默认停在中间的键帽提示（D 键就是 D｜@｜d）。
// 命中只看「相对长按落点的水平位移」，不看浮层实际坐标——浮层为防越界被顶回键盘内时，
// 中间档不可能压在触点上（左边缘键被右推、右边缘键被左推），按浮层坐标判定必然错档。
const HOLD_OPTION=44, HOLD_SWITCH=24, HOLD_RETURN=12;
function holdOptions(hint,value){
  const upper=String(value??'').toUpperCase(),lower=String(value??'').toLowerCase();
  return [...new Set([upper,hint,lower].filter(Boolean))];
}
function holdMiddle(hint,options){const index=options.indexOf(hint);return index<0?Math.floor(options.length/2):index;}
// 浮层几何：左右各 1px 边框 + 6px 内边距，每档 44px；middle 是浮层左沿到中间档中心的距离。
function holdPopupGeometry(count,middle){return {width:14+count*HOLD_OPTION,middle:7+HOLD_OPTION*middle+HOLD_OPTION/2};}
// 三档位移判定带滞回：离开中间要明确移动 HOLD_SWITCH，回到中间只要 HOLD_RETURN，
// 边界上来回抖动不会反复切换；大位移一步跨档也直接落到目标档，不会卡在中间。
function holdChoiceAt(dx,current,middle,count){
  if(count<=1)return 0;
  const left=0,right=count-1;
  if(count===2)return current<=left?dx>=HOLD_RETURN?right:left:dx<=-HOLD_RETURN?left:right;
  if(current===left)return dx>=HOLD_SWITCH?right:dx>=-HOLD_RETURN?middle:left;
  if(current===right)return dx<=-HOLD_SWITCH?left:dx<=HOLD_RETURN?middle:right;
  return dx<=-HOLD_SWITCH?left:dx>=HOLD_SWITCH?right:middle;
}
function paintHoldChoice(choice){
  [...keyboard.querySelectorAll('.key-popup button')].forEach((option,index)=>option.classList.toggle('selected',index===choice));
}
keyboard.addEventListener('pointerdown',e=>{if(referencePopup&&!e.target.closest('.clipboard-results,.clipboard-slot')){closeReferencePopup();consumedClick={id:e.pointerId,until:Date.now()+700};e.preventDefault();e.stopImmediatePropagation();}},true);
keyboard.addEventListener('pointerdown',e=>{if(e.target.closest('.candidate-visible,.clipboard-slot')&&e.button===0)candidateContact=e.pointerId;},true);
// 触屏 click 可能晚于宿主回调引发的重绘：在有效抬手时提交，滚动的 pointercancel 不选词。
keyboard.addEventListener('pointerdown',e=>{const target=e.target.closest('[data-action="english-candidate"]');if(e.pointerType==='touch'&&target)englishCandidateTap={id:e.pointerId,target,x:e.clientX,y:e.clientY};});
keyboard.addEventListener('pointerup',e=>{
  const tap=englishCandidateTap;if(!tap||tap.id!==e.pointerId)return;englishCandidateTap=null;
  if(Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>8||!tap.target.contains(document.elementFromPoint(e.clientX,e.clientY)))return;
  consumedClick={id:e.pointerId,until:Date.now()+500};activate('english-candidate',tap.target.dataset.value,tap.target.dataset.prefix);
});
keyboard.addEventListener('pointercancel',()=>{englishCandidateTap=null;});
window.addEventListener('blur',()=>{englishCandidateTap=null;});
keyboard.addEventListener('pointerdown',e=>{
  if(e.button!==0||!e.target.closest('.keyboard-footer [data-action="voice-toggle"]'))return;
  e.preventDefault();
  e.stopImmediatePropagation();
  consumedClick={id:e.pointerId,action:'voice-toggle',x:e.clientX,y:e.clientY,until:Date.now()+700};
  activate('voice-toggle');
  keyboard.querySelector('.keyboard-footer .voice-toggle')?.classList.add('pressed');
},true);
for(const event of ['pointerup','pointercancel'])document.addEventListener(event,()=>keyboard.querySelector('.voice-toggle')?.classList.remove('pressed'),true);
function releaseCandidateContact(e){if(candidateContact!==e.pointerId)return;candidateContact=null;setTimeout(()=>{if(candidateContact!==null)return;if(candidateRenderPending){candidateRenderPending=false;render();}else syncClipboardReference();},0);}
for(const event of ['pointerup','pointercancel'])document.addEventListener(event,e=>{if(event==='pointercancel'&&e.pointerType==='touch')return;releaseCandidateContact(e);},true);
for(const event of ['touchend','touchcancel'])document.addEventListener(event,()=>{if(candidateContact!==null)releaseCandidateContact({pointerId:candidateContact});},true);
window.addEventListener('blur',()=>{candidateContact=null;clearItemHold();if(candidateRenderPending){candidateRenderPending=false;render();}else syncClipboardReference();});
keyboard.addEventListener('pointerdown',e=>{
  if(e.button!==0)return;
  let source=e.target;
  if(gesture){
    if(gesture.id===e.pointerId||gesture.long||!['letter','nine','insert'].includes(gesture.action)||!source.closest('.key'))return;
    // 第二根手指落下时先提交上一短按，保持按下顺序；长按和连续手势仍独占。
    const rect=gesture.target.getBoundingClientRect();
    endGesture({pointerId:gesture.id,clientX:gesture.lastX??rect.left+rect.width/2,clientY:gesture.lastY??gesture.y});
    source=document.elementFromPoint(e.clientX,e.clientY)||source;
  }
  consumedClick=null;
  const row=source.closest('.candidate-visible');
  if(row && e.pointerType==='mouse') {
    e.preventDefault();if(e.isTrusted)keyboard.setPointerCapture(e.pointerId);
    row.classList.add('candidate-dragging');
    gesture={id:e.pointerId,action:'candidate-scroll',x:e.clientX,scroll:row.scrollLeft,row,target:row,dragged:false};
    return;
  }
  // 右侧剪贴板悬浮入口压在候选条上：从它起手横滑也应该翻候选，
  // 否则用户从右边缘滑不动，会以为「jin 只有前 5 个字」。
  const slot=source.closest('.clipboard-slot');
  if(slot && !source.closest('.clipboard-results') && e.pointerType!=='mouse'){
    const barRow=slot.parentElement?.querySelector('.candidate-visible');
    if(barRow){
      e.preventDefault();if(e.isTrusted)keyboard.setPointerCapture(e.pointerId);
      barRow.classList.add('candidate-dragging');
      gesture={id:e.pointerId,action:'candidate-scroll',x:e.clientX,scroll:barRow.scrollLeft,row:barRow,target:slot,dragged:false};
      return;
    }
  }
  const target=source.closest('[data-action]'); if(!target) return;
  if(target.dataset.action==='split-word'&&clipboardSplit){
    e.preventDefault();keyboard.setPointerCapture(e.pointerId);
    const start=Number(target.dataset.value),base=[...clipboardSplit.selected];
    gesture={id:e.pointerId,action:'split-drag',target,session:clipboardSplit,start,base,removing:base.includes(start),x:e.clientX,y:e.clientY,lastX:e.clientX,lastY:e.clientY,moved:false};
    return;
  }
  if(clipboardSplit&&target.dataset.action==='cursor-gesture')return;
  if(target.dataset.action==='cursor-gesture' && (!state.voice||state.voice.tap)) {
    learningChain=[];
    if(state.selectionActions&&!target.closest('.selection-editor'))return;
    if(target.dataset.track==='mini'&&!target.dataset.direction&&!target.classList.contains('selection-center'))return;
    e.preventDefault(); keyboard.setPointerCapture(e.pointerId);
    // 滑轨上开始移动前先收尾未提交的拼音组合，和原来长按进入时的处理一致。
    if(nativeIme&&state.comp)commit(state.comp.raw);
    englishPrefix='';state.comp=null;state.popup=null;
    // 摇杆半径在按下这一瞬间定死：原点始终是触控点，贴边按下时靠收缩半径保住向外行程，
    // 否则在滑轨最左端按下会向左永远推不到高档、向右推一半就饱和。
    const zoneRect=(target.closest('.selection-mini-track')||target).getBoundingClientRect(),kbRect=keyboard.getBoundingClientRect();
    const side=Math.min(e.clientX-zoneRect.left,zoneRect.right-e.clientX);
    const g={id:e.pointerId,action:'cursor-gesture',x:e.clientX,y:e.clientY,lastX:e.clientX,lastY:e.clientY,long:false,selecting:false,moved:false,selectionMoved:false,target,joy:{...joystickRadii(side,e.clientY-kbRect.top,kbRect.bottom-e.clientY),originX:e.clientX,originY:e.clientY,level:0,rate:0,raf:0,ts:0}};
    gesture=g;
    state.cursorDrag={origin:nativeIme&&!localInput?nativeCursor.position:editor.selectionEnd,selecting:false};
    g.mini=target.dataset.track==='mini';
    g.tapDirection=target.dataset.direction;
    if(g.mini&&!g.tapDirection)g.padCenter=target.closest('.selection-mini-track').querySelector('.selection-center').getBoundingClientRect();
    // 主轨只保留左右：短按落在中线哪一侧，就往那一侧精调一个字（与编辑框箭头同一套 selectionStep）。
    if(!g.mini)g.tapSide=e.clientX<(zoneRect.left+zoneRect.right)/2?-1:1;
    // 两条滑轨只有尺寸和位置不同：行为完全由「当前是否已锁定」决定。
    const locked=lockedNow();
    cursorFeedback={clientX:e.clientX,visible:true,selecting:locked,mini:g.mini};
    if(nativeIme&&!localInput){nativeIme.cursorPosition?.();nativeIme.gestureStart?.(locked);}
    else {editor.focus({preventScroll:true});g.head=editor.selectionDirection==='backward'?editor.selectionStart:editor.selectionEnd;primeSelectionGeometry(g,g.head);}
    if(locked){
      // 已锁定：拖动只调整终点；面板被收起过就顺手再呼出，状态与收起前一致。
      state.selectionActions=true;
      beginSelectionAdjust(g);
    }
    // 未锁定：手指一碰滑轨就进入移动模式（不再要求先长按），按住不动约 350ms 才标定起点。
    if(!g.tapDirection)g.timer=setTimeout(()=>{
      if(gesture!==g||g.moved)return;
      g.long=true;g.x=g.lastX;g.y=g.lastY;
      if(selectionLocked)unlockSelection(g);
      else{rejoy(g,g.lastX,g.lastY);lockSelection(g);}
      // 锁定切换的这一瞬间给一次轻震：官方也是用触感确认"滑轨已切换成选择"。
      hapticTick();
      render();syncCursorFeedback();
    },cursorHoldDelay);
    render();
    return;
  }
  if(target.tagName!=='BUTTON'||target.disabled) return;
  // Scrollable lists use native scrolling and click; only keys need hold/slide capture.
  // 面板里的删除钮不在 .key 之列，但要和主键盘删除键共用同一套按住/连删手势，所以一并放行。
  const panelDelete=target.classList.contains('selection-delete');
  if(!target.classList.contains('key')&&!panelDelete) return;
  e.preventDefault();
  if(state.voice&&!state.voice.tap) return;
  keyboard.setPointerCapture(e.pointerId);
  const rect=target.getBoundingClientRect(), kbRect=keyboard.getBoundingClientRect();
  const g={id:e.pointerId,action:target.dataset.action,value:target.dataset.value,y:e.clientY,long:false,cancel:false,hint:target.querySelector('.hint')?.textContent,target,panelDelete}; gesture=g;
  clearKeyPress();
  target.classList.add('pressed');
  hapticTick();
  if(g.action==='delete'){g.immediate=true;g.boundary=deleteText(panelDelete)===false;}
  g.timer=setTimeout(()=>{
    if(gesture!==g) return;
    if(g.action==='space'&&!state.voice?.tap) { g.long=true; startVoice(); }
    else if(g.action==='delete') { if(g.boundary)return; g.long=true;scheduleRepeat(g,0); }
    else if(g.action==='letter') {
      // 长按浮层：固定「大写 / 键帽提示 / 小写」三档，首次出现就选中中间的提示项，
      // 浮层位置让中间档压住触点（边缘按键防越界被顶回键盘内时允许偏移）。
      const options=holdOptions(g.hint,g.value),middle=holdMiddle(g.hint,options);
      if(options.length<2){g.long=true;render();return;}
      const size=holdPopupGeometry(options.length,middle);
      const x=Math.max(5,Math.min(kbRect.width-size.width-5,rect.left-kbRect.left+rect.width/2-size.middle));
      g.long=true;g.originX=e.clientX;
      const choice=holdChoiceAt((g.lastX??g.originX)-g.originX,middle,middle,options.length);
      g.choice=choice;
      state.popup={type:'key',x,y:Math.max(0,rect.top-kbRect.top-52),options,middle,choice};
      render();
    }
    else if(g.action==='nine'||g.action==='nine-split'){g.long=true;insert(g.value);render();}
  // 空格长按启动语音：官方 240ms，用户反馈比右下角语音键慢；压到 180ms，
  // 仍高于普通点按空格的时长（约 60–120ms），短按继续正常插入空格。
  },g.action==='space'?180:420);
});
keyboard.addEventListener('pointermove',e=>{
  if(!gesture || gesture.id!==e.pointerId) return;
  if(gesture.action==='split-drag'){
    const g=gesture;g.lastX=e.clientX;g.lastY=e.clientY;
    if(!g.moved&&Math.hypot(e.clientX-g.x,e.clientY-g.y)>6){g.moved=true;moveSplitDrag(g);}
    return;
  }
  if(gesture.action==='letter'){gesture.lastX=e.clientX;gesture.lastY=e.clientY;}
  // 长按浮层：只按「相对落点的水平位移」判定档位；浮层偏移、重绘或动画都不影响选择。
  if(gesture.long&&gesture.action==='letter'&&state.popup?.type==='key'){
    const choice=holdChoiceAt(e.clientX-gesture.originX,gesture.choice,state.popup.middle,state.popup.options.length);
    if(choice!==gesture.choice){gesture.choice=choice;state.popup.choice=choice;paintHoldChoice(choice);}
    return;
  }
  if(gesture.action==='candidate-scroll') {
    const distance=e.clientX-gesture.x;
    if(Math.abs(distance)>6){gesture.dragged=true;clearItemHold();}
    if(gesture.dragged)gesture.row.scrollLeft=gesture.scroll-distance;
    return;
  }
  if(gesture.action==='cursor-gesture' && state.cursorDrag) {
    const delta=e.clientX-gesture.x;
    const previousX=gesture.lastX,previousY=gesture.lastY;
    gesture.lastX=e.clientX;gesture.lastY=e.clientY;
    cursorFeedback.clientX=e.clientX;requestCursorFeedback();
    // 解除锁定的那一次长按到此为止：后续拖动不再移动任何东西，抬手后恢复自由移动。
    if(gesture.ceased)return;
    if(gesture.tapDirection){if(Math.hypot(delta,e.clientY-gesture.y)>=8)gesture.moved=true;return;}
    if(gesture.mini&&!gesture.moved){
      if(Math.hypot(delta,e.clientY-gesture.y)<8)return;
      gesture.moved=true;clearTimeout(gesture.timer);
    }
    if(!gesture.selecting&&!gesture.moved&&Math.hypot(delta,e.clientY-gesture.y)>=cursorStep){gesture.moved=true;clearTimeout(gesture.timer);}
    if(gesture.selecting){
      const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;
      if(!gesture.selectionMoved&&Math.hypot(dx,dy)<5)return;
      gesture.selectionMoved=true;clearTimeout(gesture.timer);
      // 点按与拖动分开，转向后只输出新八方向。
      dragSelection(gesture,e.clientX-previousX,e.clientY-previousY);return;
    }
    // 未锁定时同样支持八方向移动光标。
    dragSelection(gesture,e.clientX-previousX,e.clientY-previousY);
    return;
  }
  // 上滑取消：改成"跟手"——只改类名与 CSS 变量，走 render 会把动画打断。
  if(gesture.long && gesture.action==='space' && state.voice) { syncVoiceDrag(gesture,e.clientY); }
});
// 长按连删：对齐官方手感 —— 按住后先删一个，随后连续删除并逐渐加快。
// 曲线与摇杆分开：删除走 deleteRepeatDelay（起步 90ms、最快 30ms），比移光标更快。
function scheduleRepeat(g,step){
  g.repeatTimer=setTimeout(()=>{
    if(gesture!==g)return;
    // 面板内的连删：面板在按住期间被收起（点框外、改正文、宿主刷新选区）就立刻停手，不再继续删。
    if(g.panelDelete&&!state.selectionActions)return;
    // 删到边界（收掉联想/拼音组合清零）当次就停，按住不越过边界删已上屏正文。
    if(deleteText(Boolean(g.panelDelete))===false)return;
    scheduleRepeat(g,step+1);
  },deleteRepeatDelay(step));
}
function endGesture(e,cancelled=false) {
  const g=gesture; if(!g || g.id!==e.pointerId) return;
  if(g.action==='split-drag'&&g.moved&&!cancelled){
    cancelAnimationFrame(g.raf);moveSplitDrag(g,performance.now(),false);
    if(gesture!==g)return;
  }
  gesture=null; clearTimeout(g.timer); clearTimeout(g.repeatTimer); clearKeyPress();
  if(g.raf)cancelAnimationFrame(g.raf);
  if(g.joy?.raf){cancelAnimationFrame(g.joy.raf);g.joy.raf=0;g.joy.rate=0;}
  consumedClick={id:g.id,target:g.target,action:g.action,x:e.clientX,y:e.clientY,until:Date.now()+500};
  if(keyboard.hasPointerCapture(e.pointerId)) keyboard.releasePointerCapture(e.pointerId);
  if(g.action==='split-drag'){
    if(!cancelled&&!g.moved&&clipboardSplit===g.session)activate('split-word',String(g.start));
    return;
  }
  if(g.action==='candidate-scroll') {
    g.row.classList.remove('candidate-dragging');
    if(itemHold?.fired)return;
    if(g.dragged || cancelled)candidateSuppressUntil=Date.now()+350;
    else if(g.target?.closest?.('.clipboard-slot'))activate('clipboard-reference');
    else {const target=document.elementFromPoint(e.clientX,e.clientY)?.closest('.candidate-visible button');if(target && g.row.contains(target))activate(target.dataset.action,target.dataset.value,target.dataset.prefix);}
    return;
  }
  if(g.action==='cursor-gesture') {
    if(nativeIme&&!localInput)nativeIme.gestureEnd?.();
    state.cursorDrag=null;
    if(!cancelled&&g.tapDirection&&!g.moved&&!g.selectionMoved&&!g.long)selectionStep(...g.tapDirection.split(',').map(Number));
    // 主轨短按＝精调一个字：点中线左侧左移、右侧右移，免得为了挪一格还得拖一小段。
    if(!cancelled&&g.tapSide&&!g.moved&&!g.selectionMoved&&!g.long)selectionStep(g.tapSide,0);
    if(!cancelled&&g.padCenter&&!g.moved&&!g.selectionMoved&&!g.long)markSelectionOrigin();
    // 不改 state.selectionActions：面板只由「点击编辑框外」或改正文收起来。
    render();fadeCursorFeedback();return;
  }
  if(!cancelled&&!(g.long&&g.action==='space')&&Number.isFinite(e.clientX)&&Number.isFinite(e.clientY)){
    const inside=element=>{if(!element)return false;const r=element.getBoundingClientRect();return e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom;};
    if(!inside(keyboard)&&!inside(keyboard.querySelector('.key-popup')))cancelled=true;
  }
  if(cancelled) { if(state.voice&&!state.voice.tap) cancelVoice(); state.popup=null; render(); return; }
  if(g.long && g.action==='space') finishVoice(g.cancel);
  else if(g.long && g.action==='letter')activate('long-insert',state.popup?.type==='key'?state.popup.options[state.popup.choice??0]:g.hint||g.value);
  else if(!g.long && !g.immediate) activate(g.hint && g.y-e.clientY>35?'insert':g.action,g.hint && g.y-e.clientY>35?g.hint:g.value);
}
keyboard.addEventListener('pointerup',e=>endGesture(e));
keyboard.addEventListener('pointercancel',e=>endGesture(e,true));
// 兜底自愈：WebView 失焦、页面转后台或指针捕获被抢走时，pointerup 可能永远不来。
// 残留的按压态与被卡住的 gesture 都要在这一层清掉，否则那一下的颜色会留在屏幕上、
// 并且之后所有按键都按不动。
function dropGesture(){if(!gesture)return;if(['cursor-gesture','split-drag'].includes(gesture.action)){endGesture({pointerId:gesture.id},true);return;}if(gesture.action==='candidate-scroll'){gesture.row.classList.remove('candidate-dragging');clearItemHold();}consumedClick={id:gesture.id,until:Date.now()+500};clearTimeout(gesture.timer);clearTimeout(gesture.repeatTimer);gesture=null;clearKeyPress();if(state.popup?.type==='key'){state.popup=null;render();}}
keyboard.addEventListener('lostpointercapture',e=>{if(gesture&&gesture.id===e.pointerId)dropGesture();});
// 失焦/转后台只清视觉，不动正在进行的语音或光标手势（它们靠自己的 pointerup 收尾）。
window.addEventListener('blur',()=>{clearKeyPress();if(gesture&&!(gesture.long&&gesture.action==='space'))dropGesture();});
keyboard.addEventListener('lostpointercapture',e=>{if(gesture?.action==='cursor-gesture')endGesture(e,true);});
// 转后台：清按压态，并收掉长按浮层——浮层留在屏幕上会在切回时被误当成一次待确认的选择。
document.addEventListener('visibilitychange',()=>{if(!document.hidden)return;clearKeyPress();if(gesture?.long&&gesture.action==='letter')dropGesture();else if(state.popup?.type==='key'){state.popup=null;render();}});
keyboard.addEventListener('click',e=>{
  const pointerClick=e.detail!==0||Boolean(e.pointerType);
  if(pointerClick&&consumedClick&&Date.now()<consumedClick.until&&(e.pointerId===undefined||e.pointerId===consumedClick.id)&&(consumedClick.action!=='cursor-gesture'||!consumedClick.target||e.target===keyboard||e.target===consumedClick.target||consumedClick.target.contains(e.target)||Math.hypot(e.clientX-consumedClick.x,e.clientY-consumedClick.y)<2)){consumedClick=null;e.preventDefault();return;}
  const target=e.target.closest('[data-action]'); if(!target) return;
  if(target.tagName==='BUTTON'&&target.disabled)return;
  if(target.dataset.direction){if(!pointerClick)selectionStep(...target.dataset.direction.split(',').map(Number));return;}
  if(target.closest('.candidate-visible') && pointerClick && (e.pointerType==='mouse'||Date.now()<candidateSuppressUntil))return;
  if(target.dataset.action==='paste'&&Date.now()<clipSuppressUntil)return;
  if(target.classList.contains('key') && pointerClick) return;
  activate(target.dataset.action,target.dataset.value,target.dataset.prefix);
});
keyboard.addEventListener('contextmenu',e=>e.preventDefault());
keyboard.addEventListener('scroll',e=>{if(e.target.matches('.candidate-grid')){const grid=e.target;if(grid.scrollTop+grid.clientHeight>=grid.scrollHeight-grid.clientHeight)appendCandidates();updateCandidatePages();}else if(referencePopup&&e.target.matches('.candidate-visible')&&e.target.scrollLeft!==referencePopup.candidateScroll)closeReferencePopup();},true);
// 剪贴板引用长按编辑：滑动即取消。
function clearItemHold(){if(!itemHold)return;clearTimeout(itemHold.timer);itemHold=null;}
keyboard.addEventListener('pointerdown',e=>{
  if(e.button!==0)return;
  // 鼠标在候选栏上会先起一个拖动滚动的手势，按住不动时仍然允许长按候选词。
  if(gesture&&gesture.action!=='candidate-scroll')return;
  const target=e.target.closest('[data-action="clipboard-result"]');if(!target||target.disabled)return;
  clearItemHold();
  const hold={id:e.pointerId,x:e.clientX,y:e.clientY,target,value:target.dataset.value};
  itemHold=hold;
  hold.timer=setTimeout(()=>{
    if(itemHold!==hold)return;
    hold.fired=true;hold.ready=true;
    consumedClick={id:hold.id,until:Date.now()+700};
    openClipboardEditor(hold.value);
  },550);
});
keyboard.addEventListener('pointermove',e=>{if(itemHold&&e.pointerId===itemHold.id&&Math.hypot(e.clientX-itemHold.x,e.clientY-itemHold.y)>8){consumedClick={id:e.pointerId,until:Date.now()+700};clearItemHold();}});
for(const event of ['pointerup','pointercancel'])keyboard.addEventListener(event,e=>{if(itemHold&&e.pointerId===itemHold.id)clearItemHold();});
// 工具栏：长按图标直接抬起拖动、松手落位。没有“排序模式”，也不额外占一行提示——
// 提示行会挡住候选区视野，所以进入/退出的反馈只放在被按住的图标本身（.toolbar-drag）。
// 历史遗留的自定义项（已不再提供新增入口）拖到工具栏上方 44px 外松手＝移除，抬离时图标转红。
const TOOLBAR_HOLD_MS=380,TOOLBAR_REMOVE_GAP=44;
function moveToolbarItem(from,to){
  const list=[...settings.toolbar];
  if(from<0||to<0||from>=list.length||to>=list.length||from===to)return;
  const [item]=list.splice(from,1);list.splice(to,0,item);
  settings.toolbar=list;persist();render();
}
function toolbarNodes(){return [...keyboard.querySelectorAll('.toolbar [data-action]')];}
const toolbarKeyOf=node=>node.dataset.action==='toolbar-custom'?node.dataset.value:node.dataset.action;
function beginToolbarDrag(hold){
  if(!hold.node.isConnected)return;
  toolbarDrag={id:hold.id,key:hold.key,node:hold.node,moved:false,startX:hold.x,startY:hold.y,x:hold.x,y:hold.y,over:null,remove:false,raf:0,items:toolbarNodes().map(node=>({node,rect:node.getBoundingClientRect()})),removeTop:keyboard.querySelector('.toolbar').getBoundingClientRect().top-TOOLBAR_REMOVE_GAP};
  hold.node.classList.add('toolbar-drag');
  consumedClick={id:hold.id,until:Date.now()+800};
  try{keyboard.setPointerCapture(hold.id);}catch{}
}
function clearToolbarDrag(){
  clearTimeout(toolbarHold?.timer);toolbarHold=null;
  if(!toolbarDrag)return null;
  const drag=toolbarDrag;toolbarDrag=null;
  cancelAnimationFrame(drag.raf);
  toolbarNodes().forEach(node=>node.classList.remove('toolbar-drag','drop-target','drop-remove'));
  return drag;
}
function endToolbarDrag(){
  paintToolbarDrag();
  const drag=clearToolbarDrag();if(!drag)return;
  if(!drag.moved)return;                                  // 只按住没动：当作取消，不换位也不触发原功能
  if(drag.remove&&String(drag.key).startsWith('custom:')){removeCustomToolbar(drag.key);return;}
  const keys=toolbarNodes().map(toolbarKeyOf),from=keys.indexOf(drag.key);
  if(drag.over===null||from<0)return;
  moveToolbarItem(from,drag.over);
}
function paintToolbarDrag(){
  const drag=toolbarDrag;if(!drag)return;
  cancelAnimationFrame(drag.raf);drag.raf=0;
  if(!drag.node.isConnected){clearToolbarDrag();return;}
  const over=drag.items.find(({rect:r})=>drag.x>=r.left&&drag.x<=r.right&&drag.y>=r.top&&drag.y<=r.bottom)?.node;
  drag.over=over&&over!==drag.node?drag.items.findIndex(item=>item.node===over):null;
  drag.remove=String(drag.key).startsWith('custom:')&&drag.y<drag.removeTop;
  for(const {node} of drag.items){node.classList.toggle('drop-target',node===over&&node!==drag.node);node.classList.toggle('drop-remove',drag.remove&&node===drag.node);}
}
keyboard.addEventListener('pointerdown',e=>{
  if(e.button!==0||gesture||e.target.closest('.candidate-bar'))return;
  const target=e.target.closest('.toolbar [data-action]');if(!target)return;
  clearTimeout(toolbarHold?.timer);
  const hold={id:e.pointerId,x:e.clientX,y:e.clientY,node:target,key:toolbarKeyOf(target)};toolbarHold=hold;
  hold.timer=setTimeout(()=>{if(toolbarHold!==hold)return;toolbarHold=null;beginToolbarDrag(hold);},TOOLBAR_HOLD_MS);
});
keyboard.addEventListener('pointermove',e=>{
  if(toolbarHold&&e.pointerId===toolbarHold.id&&Math.hypot(e.clientX-toolbarHold.x,e.clientY-toolbarHold.y)>10){clearTimeout(toolbarHold.timer);toolbarHold=null;}
  if(!toolbarDrag||toolbarDrag.id!==e.pointerId)return;
  if(Math.hypot(e.clientX-toolbarDrag.startX,e.clientY-toolbarDrag.startY)>6)toolbarDrag.moved=true;
  toolbarDrag.x=e.clientX;toolbarDrag.y=e.clientY;
  if(!toolbarDrag.raf)toolbarDrag.raf=requestAnimationFrame(paintToolbarDrag);
});
for(const event of ['pointerup','pointercancel'])keyboard.addEventListener(event,e=>{
  if(toolbarHold&&toolbarHold.id===e.pointerId){clearTimeout(toolbarHold.timer);toolbarHold=null;}
  if(!toolbarDrag||toolbarDrag.id!==e.pointerId)return;
  if(event==='pointercancel'){clearToolbarDrag();return;}
  endToolbarDrag();
});
keyboard.addEventListener('lostpointercapture',e=>{if(toolbarDrag&&toolbarDrag.id===e.pointerId)clearToolbarDrag();});
window.addEventListener('blur',()=>clearToolbarDrag());
window.addEventListener('resize',()=>clearToolbarDrag());
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearToolbarDrag();});
keyboard.addEventListener('pointerdown',e=>{
  if(e.button!==0||!e.target.closest('.clip-list'))return;
  clearTimeout(clipHold?.timer);
  if(state.clipTab==='images')return;
  const target=e.target.closest('.clip-text'),hold={id:e.pointerId,x:e.clientX,y:e.clientY,tab:state.clipTab,text:target?.dataset.value};clipHold=hold;
  hold.timer=setTimeout(()=>{if(clipHold!==hold||state.clipTab!==hold.tab)return;const index=hold.text===undefined?-1:currentList().indexOf(hold.text);if(hold.text!==undefined&&index<0)return;hold.fired=true;consumedClick={id:hold.id,until:Date.now()+700};clipSuppressUntil=Date.now()+700;openClipMenu(index);},500);
});
keyboard.addEventListener('pointermove',e=>{if(clipHold&&e.pointerId===clipHold.id&&Math.hypot(e.clientX-clipHold.x,e.clientY-clipHold.y)>10){clearTimeout(clipHold.timer);clipHold=null;}});
// 剪贴板条目超长省略时，在条目上向左拖动＝跟手查看全部内容（不自动播放）：
// 横移 24px 且以横向为主才判定；只有内容确实溢出显示区才进入；
// 换行在显示层由 nowrap 合并为空格连贯阅读，data-value 保存原始文本，粘贴不受影响。
// 同一页面内位移有记忆：松手停在当前位置，下次拖动从原位移续拖（像候选栏拖动），
// 切页面/切标签等重渲染后自动回到开头；拖动全程抑制误触粘贴。
// 松手带惯性：按最近 120ms 位移采样算速度，指数衰减滚动，触边界或速度耗尽即停。
function startClipFling(drag){
  const now=performance.now(),recent=(drag.samples||[]).filter(p=>now-p.t<=120);
  if(recent.length<2)return;
  const a=recent[0],b=recent[recent.length-1],dt=b.t-a.t;
  if(dt<=0)return;
  let v=Math.max(-3,Math.min(3,(b.offset-a.offset)/dt));
  if(Math.abs(v)<0.05)return;
  const text=drag.text,max=drag.max;
  let offset=b.offset,last=now;
  const step=()=>{
    if(!text.isConnected){clipFling=0;return;}
    const now2=performance.now(),dt2=Math.min(32,now2-last);
    last=now2;offset+=v*dt2;v*=Math.exp(-dt2/320);
    if(offset<=0||offset>=max||Math.abs(v)<0.02){
      text.style.transform=`translateX(${-Math.min(max,Math.max(0,offset))}px)`;
      clipFling=0;return;
    }
    text.style.transform=`translateX(${-offset}px)`;
    clipFling=requestAnimationFrame(step);
  };
  clipFling=requestAnimationFrame(step);
}
keyboard.addEventListener('pointerdown',e=>{
  if(e.button!==0||state.page!=='clipboard'||state.clipTab==='images')return;
  if(clipFling){cancelAnimationFrame(clipFling);clipFling=0;}
  const row=e.target.closest('.clip-text');if(!row||row.classList.contains('clip-pick'))return;
  const text=row.querySelector('.clip-row-text'),kept=/translateX\(-([\d.]+)px\)/.exec(text?.style.transform||'');
  clipDrag={id:e.pointerId,row,startX:e.clientX,startY:e.clientY,engaged:false,startOffset:kept?Number(kept[1]):0};
});
keyboard.addEventListener('pointermove',e=>{
  const drag=clipDrag;if(!drag||drag.id!==e.pointerId)return;
  const dx=e.clientX-drag.startX,dy=e.clientY-drag.startY;
  if(!drag.engaged){
    if(Math.abs(dx)<24||Math.abs(dx)<=Math.abs(dy))return;
    if(drag.row.scrollWidth<=drag.row.clientWidth+2){clipDrag=null;return;}
    drag.engaged=true;consumedClick={id:drag.id,until:Date.now()+60000};
    try{drag.row.setPointerCapture(drag.id);}catch{}
    drag.row.classList.add('clip-scrolling');
    drag.text=drag.row.querySelector('.clip-row-text');
    drag.max=Math.max(0,drag.row.scrollWidth-drag.row.clientWidth);
    drag.anchorDx=dx;drag.samples=[];
    clearTimeout(clipHold?.timer);
  }
  // 从上次停留的位移续拖：本次手势内的横移量相对锚点增减，夹紧在 [0, 末尾]。
  const offset=Math.min(drag.max,Math.max(0,drag.startOffset-(dx-drag.anchorDx)));
  drag.text.style.transform=`translateX(${-offset}px)`;
  const now=performance.now(),samples=drag.samples;
  while(samples.length&&now-samples[0].t>120)samples.shift();
  samples.push({t:now,offset});
});
for(const event of ['pointerup','pointercancel'])keyboard.addEventListener(event,e=>{
  if(!clipDrag||clipDrag.id!==e.pointerId)return;
  if(clipDrag.engaged){
    consumedClick={id:clipDrag.id,until:Date.now()+500};
    if(event==='pointerup')startClipFling(clipDrag);
  }
  clipDrag=null;
});
// 常用语分组：长按 pill 打开“重命名 / 删除分组”，轻点仍然是切换分组。
keyboard.addEventListener('pointerdown',e=>{
  if(e.button!==0)return;
  const target=e.target.closest('.group-pill');if(!target)return;
  clearTimeout(groupHold?.timer);
  const hold={id:e.pointerId,x:e.clientX,y:e.clientY,index:Number(target.dataset.value)};groupHold=hold;
  hold.timer=setTimeout(()=>{if(groupHold!==hold)return;groupHold=null;consumedClick={id:hold.id,until:Date.now()+700};openGroupMenu(hold.index);},500);
});
keyboard.addEventListener('pointermove',e=>{if(groupHold&&e.pointerId===groupHold.id&&Math.hypot(e.clientX-groupHold.x,e.clientY-groupHold.y)>10){clearTimeout(groupHold.timer);groupHold=null;}});
for(const event of ['pointerup','pointercancel'])keyboard.addEventListener(event,e=>{if(groupHold&&e.pointerId===groupHold.id){clearTimeout(groupHold.timer);groupHold=null;}});
for(const event of ['pointerup','pointercancel'])keyboard.addEventListener(event,e=>{if(clipHold&&e.pointerId===clipHold.id){if(clipHold.fired)consumedClick={id:clipHold.id,until:Date.now()+500};clearTimeout(clipHold.timer);clipHold=null;}});
keyboard.addEventListener('contextmenu',e=>{if(!e.target.closest('.clip-list'))return;const item=e.target.closest('.clip-text');openClipMenu(item?Number(item.dataset.index):-1);});
keyboard.addEventListener('keydown',e=>{if(e.target.matches('.clip-text')&&(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10'))){e.preventDefault();openClipMenu(Number(e.target.dataset.index));}});
keyboard.addEventListener('keydown',e=>{if(clipMenu&&e.key==='Escape'){e.preventDefault();closeClipMenu();}});
keyboard.addEventListener('keydown',e=>{
  if(!e.target.closest('.clip-management-menu'))return;
  if(e.key==='Tab'){closeClipMenu();return;}
  if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
  e.preventDefault();const items=[...keyboard.querySelectorAll('.clip-management-menu button')],index=items.indexOf(document.activeElement);
  items[e.key==='Home'?0:e.key==='End'?items.length-1:(index+(e.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus({preventScroll:true});
});
let clipSearchTouch=null;
localPanel.addEventListener('pointerdown',e=>{if(!clipSearch)return;if(e.target.closest('.clip-search-result'))clipSearchTouch={id:e.pointerId,x:e.clientX,y:e.clientY,moved:false};else if(e.target.closest('button'))e.preventDefault();});
localPanel.addEventListener('pointermove',e=>{if(clipSearchTouch?.id===e.pointerId&&Math.hypot(e.clientX-clipSearchTouch.x,e.clientY-clipSearchTouch.y)>8)clipSearchTouch.moved=true;});
localPanel.addEventListener('pointercancel',()=>{if(clipSearchTouch)clipSearchTouch.moved=true;});
localPanel.addEventListener('click',e=>{if(!clipSearch)return;const button=e.target.closest('[data-action]');if(!button)return;e.preventDefault();if(button.classList.contains('clip-search-result')&&clipSearchTouch?.moved)return;activate(button.dataset.action,button.dataset.value);});
clipSearchInput.addEventListener('pointerdown',e=>{if(clipSearch?.target==='host'){setClipSearchTarget('search');e.stopPropagation();}});
clipSearchInput.addEventListener('focus',()=>{if(!clipSearch)return;setClipSearchTarget('search');if(!clipSearch.keys){clipSearch.keys=true;state.page='letters';render();}});
hostEditor.addEventListener('pointerdown',()=>{if(clipSearch)setClipSearchTarget('host',true);});
hostEditor.addEventListener('focus',()=>{if(clipSearch)setClipSearchTarget('host');});
keyboard.addEventListener('keydown',e=>{
  if(!e.target.closest('.cursor-zone') || !['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
  e.preventDefault();if(state.comp)commit(state.comp.raw);englishPrefix='';
  if(nativeIme&&!localInput){nativeIme.moveCursor(e.key==='Home'?-100:e.key==='End'?100:e.key==='ArrowLeft'?-1:1);return;}
  const position=e.key==='Home'?0:e.key==='End'?editor.value.length:moveCursor(editor.value,editor.selectionEnd,e.key==='ArrowLeft'?-1:1);
  editor.setSelectionRange(position,position);render();keyboard.querySelector('.cursor-zone').focus({preventScroll:true});
});
keyboard.addEventListener('pointerdown',e=>{ if(e.target.closest('button') && !e.target.closest('.candidate-visible,.candidate-grid,.clip-list,.clipboard-results,.symbol-grid,.number-strip,.layout-grid,.emoji-body')) e.preventDefault(); });
let editorHold=null;
document.addEventListener('pointerdown',e=>{
  if(e.target!==editor||nativeIme&&!localInput||e.button!==0)return;
  if(selectionLocked||state.selectionActions){clearSelectionLock();render();}
  clearTimeout(editorHold?.timer);const hold={id:e.pointerId,x:e.clientX,y:e.clientY};editorHold=hold;
  hold.timer=setTimeout(()=>{if(editorHold!==hold)return;const head=editor.selectionDirection==='backward'?editor.selectionStart:editor.selectionEnd;selectionLocked=true;lockedSelection={editor,text:editor.value,anchor:head};localSelection={editor,text:editor.value,anchor:head,head};editor.setSelectionRange(head,head);selectedCount=0;state.selectionActions=true;render();},cursorHoldDelay);
});
for(const event of ['pointerup','pointercancel','pointermove'])document.addEventListener(event,e=>{if(editorHold&&e.pointerId===editorHold.id&&(event!=='pointermove'||Math.hypot(e.clientX-editorHold.x,e.clientY-editorHold.y)>8)){clearTimeout(editorHold.timer);editorHold=null;}});
document.addEventListener('visibilitychange',()=>{ if(document.hidden) {clearItemHold();clearTimeout(editorHold?.timer);editorHold=null;if(state.voice)preserveVoice(state.voice);if(gesture)endGesture({pointerId:gesture.id},true); } });
document.addEventListener('compositionstart',e=>{if(e.target!==editor)return;nativeComposition=true;state.comp=null;render();});
document.addEventListener('compositionend',e=>{if(e.target!==editor)return;nativeComposition=false;state.comp=null;render();});
document.addEventListener('input',e=>{
  if(e.target===$('snippet-content'))$('snippet-split').disabled=Boolean(state.voice)||!e.target.value.trim();
  if(e.target!==editor)return;
  if(clipboardSplit)endClipboardSplit();
  state.comp=null;context='';learningChain=[];associatedWords=[];
  if(!localInput&&!nativeComposition && state.language==='zh' && e.inputType!=='insertFromPaste'){
    const raw=editor.value.slice(0,editor.selectionStart).match(/[a-z']+$/i)?.[0];
    if(raw)state.comp={start:editor.selectionStart-raw.length,raw:raw.toLowerCase()};
  }
  render();
});
document.addEventListener('keydown',e=>{
  if(e.target!==editor)return;
  if(clipboardSplit)endClipboardSplit();
  if(e.isComposing || nativeComposition || e.ctrlKey || e.metaKey || e.altKey || state.voice)return;
  if(/^[a-z]$/i.test(e.key)){e.preventDefault();inputLetter(state.language==='en'&&(state.shift||e.shiftKey)?e.key.toUpperCase():e.key.toLowerCase());render();}
  else if(state.comp && e.key==='Backspace'){e.preventDefault();deleteText();}
  else if(state.comp && e.key===' '){e.preventDefault();activate('space');}
  else if(state.comp && e.key==='Enter'){e.preventDefault();commit(state.language==='zh'?currentCandidates()[0]:state.comp.raw);render();}
  else if(state.language==='zh' && state.layout==='9' && /^[2-9]$/.test(e.key)){e.preventDefault();inputLetter(e.key);render();}
  else if(state.comp && state.language==='zh' && /^[1-9]$/.test(e.key)){const word=currentCandidates().slice(0,settings.candidateCount)[Number(e.key)-1];if(word){e.preventDefault();commit(word);render();}}
  else if(state.comp && e.key==='ArrowDown'){e.preventDefault();state.page='candidates';render();}
  else if(state.comp && e.key==='Escape'){e.preventDefault();commit('');render();}
  else if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){state.comp=null;if(state.page==='candidates')state.page='letters';render();}
});
document.addEventListener('pointerdown',e=>{if(e.target!==editor)return;if(clipboardSplit)endClipboardSplit();if(localInput&&state.voice)preserveVoice(state.voice);state.comp=null;englishPrefix='';context='';learningChain=[];associatedWords=[];render();});
$('host-mic').innerHTML=icon('mic'); $('send').innerHTML=icon('voice');
$('host-plus').onclick=()=>toast('这是输入框周边的参考界面，可直接试用下方键盘。');
$('host-mic').onclick=()=>toast('这是聊天应用的语音按钮。输入法语音请长按下方空格。');
$('send').onclick=()=>{ if(!editor.value.trim()) { toast('先输入一段试用文字。'); return; } if(state.voice) cancelVoice(); const message=document.createElement('div');message.className='message';message.textContent=editor.value;$('sent-messages').append(message);state.comp=null;applyText({text:'',cursor:0});render(); };
$('reopen').onclick=()=>{state.hidden=false;render();};
$('clear-input').onclick=()=>{ if(state.voice) cancelVoice();state.comp=null;applyText({text:'',cursor:0});$('sent-messages').replaceChildren();render(); };
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>showTab(b.dataset.tab));
const quick=[['letters','全键盘'],['numbers','数字'],['symbols','符号'],['clipboard','剪贴板'],['layouts','键盘选择'],['emoji','表情']];
$('quick-pages').innerHTML=quick.map(([id,label])=>button(label,'quick',id)).join('');
$('quick-pages').onclick=e=>{const b=e.target.closest('button');if(b){if(b.dataset.value==='letters'){state.layout='26';state.language='zh';}showPage(b.dataset.value);}};
function syncControls() {
  // 打开键盘设置时重新读原生配置：外壳可能刚改过，键盘进程没有重载也要显示最新值。
  if(nativeIme?.hapticConfig)try{
    const haptic=JSON.parse(nativeIme.hapticConfig());
    if(typeof haptic.enabled==='boolean')settings.hapticEnabled=haptic.enabled;
    if(Number.isInteger(haptic.strength))settings.hapticStrength=haptic.strength;
  }catch{}
  const switchRow=(id,label,hint)=>`<label class="settings-row"><span><b>${label}</b><small>${hint}</small></span><input type="checkbox" role="switch" data-setting="${id}" ${settings[id]?'checked':''}></label>`;
  $('haptic-settings').innerHTML=`${switchRow('hapticEnabled','按键震动','按下字母、数字、符号等按键时震动')}<label class="settings-row haptic-strength-row"><span><b>震动强度</b><small>无级调节，0 最轻，100 最强</small></span><input type="range" min="0" max="100" step="1" value="${settings.hapticStrength}" data-haptic-strength aria-label="震动强度"><output class="haptic-value">${settings.hapticStrength}</output></label>`;
  $('input-settings').innerHTML=switchRow('smartAssociation','智能联想','上屏后按上文给出接续词，九键与 26 键同时生效');
  $('clipboard-toggles').innerHTML=[['clipboardHistory','保存剪贴板记录','保留复制内容，方便找回'],['clipboardMatch','输入时引用剪贴板','拼音匹配时显示可引用的内容']].map(([id,label,hint])=>switchRow(id,label,hint)).join('');
}
$('clipboard-toggles').onchange=e=>applyToggleChange(e.target);
$('haptic-settings').onchange=e=>{if(e.target.matches('[data-haptic-strength]')){pushHaptic();persist();}else applyToggleChange(e.target);};
$('haptic-settings').oninput=e=>{
  if(!e.target.matches('[data-haptic-strength]'))return;
  settings.hapticStrength=Number(e.target.value);
  const valueBox=e.target.closest('.haptic-strength-row').querySelector('.haptic-value');
  if(valueBox)valueBox.textContent=settings.hapticStrength;
  // 拖动中只试听、不写盘：写 SharedPreferences 放到松手（change），否则每个像素都落一次。
  hapticTick(true);
};
$('input-settings').onchange=e=>applyToggleChange(e.target);
// 按键触感唯一入口：原生按 amplitude 驱动马达，网页没有幅值控制，只能按时长近似。
// force 只给强度滑杆试听，开关关闭时正常按键仍然不震。
let lastPreviewAt=0;
function hapticTick(force=false){
  // force 只给强度滑杆试听：拖动时按当前档位实时震，但 60ms 节流，避免连续闷震。
  if(force){
    const now=performance.now();
    if(now-lastPreviewAt<60)return;
    lastPreviewAt=now;
  }
  const strength=Math.max(0,Math.min(100,Number(settings.hapticStrength)||0));
  if(!strength)return;
  // 有 vibrateDefault 时由原生读自己的开关，外壳改完立即生效；force 只给强度滑杆试听。
  if(nativeIme?.vibrateDefault||nativeIme?.vibrate){
    try{
      if(!force&&nativeIme.vibrateDefault)nativeIme.vibrateDefault();
      else nativeIme.vibrate(strength);
      return;
    }catch{}
  }
  // 旧版原生桥只有 haptic()（无强度），回退保持「至少有反馈」。
  if(nativeIme?.haptic){try{nativeIme.haptic();}catch{}return;}
  if(!force&&!settings.hapticEnabled)return;
  navigator.vibrate?.(8+Math.round(strength*0.22));
}
function pushHaptic(){try{nativeIme?.setHapticConfig?.(settings.hapticEnabled,settings.hapticStrength);}catch{}}
function applyToggleChange(input){
  if(input.dataset.setting)settings[input.dataset.setting]=input.checked;
  if(input.dataset.setting==='hapticEnabled')pushHaptic();
  persist();render();feedback('功能设置已保存，键盘尺寸保持固定。');
}
function downloadLexicon(text,name,type){const url=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
$('personal-lexicon').onclick=()=>{
  if(nativeIme?.openLexicon){nativeIme.openLexicon();return;}
  $('lexicon-actions').hidden=!$('lexicon-actions').hidden;
};
$('lexicon-backup').onclick=async()=>{try{downloadLexicon(await personalLexicon.backup(),'voxfix-personal-lexicon.json','application/json');toast('已导出完整个人词库备份。');}catch(error){toast(error.message);}};
$('lexicon-text').onclick=async()=>{try{downloadLexicon(await personalLexicon.tsv(),'voxfix-personal-lexicon.tsv','text/tab-separated-values');toast('已导出完整拼音词条；仅有简拼的记录保留在完整备份中。');}catch(error){toast(error.message);}};
$('lexicon-import').onclick=()=>$('lexicon-file').click();
$('lexicon-file').onchange=async e=>{const file=e.target.files[0];if(!file)return;try{if(file.size>lexiconMaxBytes)throw Error('词库文件超过32MiB，请分批导入');await personalLexicon.import(await file.text());learningChain=[];refreshAssociations();render();toast('个人词库已合并，重复导入不累加词频。');}catch(error){toast('词库未导入：'+error.message);}finally{e.target.value='';}};
window.addEventListener('focus',()=>{if(personalLexicon.ready){refreshAssociations();render();}});
$('export').onclick=()=>{ const file=new Blob([JSON.stringify({schema:1,...settings},null,2)],{type:'application/json'});const url=URL.createObjectURL(file);const a=document.createElement('a');a.href=url;a.download='voxfix-settings.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);feedback('已导出功能设置。'); };
$('import').onclick=()=>$('config-file').click();
$('config-file').onchange=async e=>{ const file=e.target.files[0];if(!file)return;try{if(file.size>50000)throw Error('配置文件过大');const value=JSON.parse(await file.text());if(value.schema!==1)throw Error('不支持的配置版本');const next=settingsFrom(value);if(state.voice)cancelVoice();settings=next;syncControls();persist();render();}catch(error){toast(error.message||'无法读取布局配置');}finally{e.target.value='';} };
$('reset').onclick=()=>{ if(state.voice)cancelVoice();settings=structuredClone(defaults);state.night=false;state.hidden=false;syncControls();persist();render();feedback('已恢复默认功能设置，键盘尺寸保持固定，试用文字保留。'); };
$('snippet-cancel').onclick=()=>{if(quoteEditor){finishClipboardEditor(false);return;}if(nativeIme){closeLocalEditor();state.page='clipboard';render();}else snippetDialog.close();};
$('snippet-content').addEventListener('input',()=>paintReferenceHighlight());
$('snippet-content').addEventListener('scroll',()=>{const layer=$('snippet-content').parentElement.querySelector('.snippet-highlight');if(layer){layer.scrollTop=$('snippet-content').scrollTop;layer.scrollLeft=$('snippet-content').scrollLeft;}});
new ResizeObserver(()=>paintReferenceHighlight()).observe($('snippet-content'));
new ResizeObserver(()=>paintClipboardReference()).observe(keyboard);
$('snippet-split').onclick=()=>{
  if(state.voice)return;
  if(localInput===$('snippet-content')&&state.comp){commit(commitTarget());if(state.comp)commit(state.comp.raw);}
  openClipboardSplit($('snippet-content').value,true);
};
snippetDialog.addEventListener('cancel',e=>{if(quoteEditor){e.preventDefault();finishClipboardEditor(false);}});
$('snippet-form').onsubmit=e=>{
  e.preventDefault();
  if(quoteEditor){finishClipboardEditor(true);return;}
  try{
    if(localInput&&state.comp){commit(commitTarget());if(state.comp)commit(state.comp.raw);}
    const value=$('snippet-content').value;
    if(snippetEdit.tab==='clipboard'){
      const list=clips,index=snippetEdit.index<0?-1:list.indexOf(snippetEdit.original);
      if(snippetEdit.index>=0&&index<0)throw Error('原内容已更改，请重新打开后编辑');
      const next=addSnippet(list,value,index),before={clips,phrases:phraseGroups,undo:snippetUndo};
      clips=next;snippetUndo=null;
      if(!saveSnippets()){clips=before.clips;phraseGroups=before.phrases;snippetUndo=before.undo;updatePhraseOptions();throw Error('未能保存，编辑内容已保留，请检查可用空间后重试');}
    }else{
      // 常用语：官方回到上限是提示失败，不会静默丢旧条目。
      const group=phraseGroups[Math.min(snippetEdit.group??state.clipGroup,phraseGroups.length-1)];
      const beforeItems=[...group.items],beforeUndo=snippetUndo;
      if(snippetEdit.index<0){if(group.items.includes(value))throw Error('这条内容已经在常用语里了');addPhraseItem(group,value);}
      else{
        const index=group.items.indexOf(snippetEdit.original);
        if(index<0)throw Error('原内容已更改，请重新打开后编辑');
        if(group.items.some((item,i)=>i!==index&&item===value))throw Error('这条内容已经存在');
        if(value.length>phraseLengthLimit)throw Error('单条常用语最多 '+phraseLengthLimit+' 字');
        group.items=group.items.map((item,i)=>i===index?value:item);
      }
      snippetUndo=null;
      if(!saveSnippets()){group.items=beforeItems;snippetUndo=beforeUndo;updatePhraseOptions();throw Error('未能保存，编辑内容已保留，请检查可用空间后重试');}
    }
    if(nativeIme){closeLocalEditor();state.page='clipboard';}else snippetDialog.close();render();
  }catch(error){$('snippet-error').textContent=error.message;}
};
window.addEventListener('storage',e=>{if(e.key!=='voxfix-snippets-v1'||!e.newValue)return;try{const saved=JSON.parse(e.newValue);clips=validateSnippets(saved.clips);phraseGroups=migratePhraseGroups(saved.phrases);snippetUndo=null;state.clipGroup=Math.min(state.clipGroup,phraseGroups.length-1);updatePhraseOptions();if(state.page==='clipboard')render();else syncClipboardReference();}catch{/* Invalid cross-tab data is ignored. */}});
syncControls();render();
loadPinyin(hasNativePinyin).then(()=>{updatePhraseOptions();if(state.comp)render();$('pinyin-status').textContent='本地拼音词库已就绪。';}).catch(()=>$('pinyin-status').textContent='拼音词库未能加载，请刷新页面或重新生成词库。');
loadEnglish().then(async()=>{if(hasNativePinyin)await loadPersonalEnglish();if(englishPrefix||state.comp)render();}).catch(()=>{});
// 网页端语音固定为交互演示，不再检测或连接电脑语音服务。
function updatePhraseOptions(){setPhraseOptions(allPhrases());}
globalThis.voxfixHostFocus=(selectionChanged=false)=>{if(localInput===memeInput){closeMemeSearch();state.page='letters';render();}else if(clipSearch)setClipSearchTarget('host',Boolean(selectionChanged));};
if(nativeIme){
  globalThis.voxfixSplitInvalidated=()=>{if(clipboardSplit){clipboardSplit=null;splitRequest++;state.page='clipboard';render();toast('输入位置已变化，本次拆词已结束');}};
  globalThis.voxfixPinyinReady=(failed=false)=>{if(failed)loadFullPinyin().catch(()=>feedback('拼音词库未能加载。'));else if(state.comp)render();};
  globalThis.voxfixCursor=(position,total)=>{nativeCursor={position,total};const zone=keyboard.querySelector('.cursor-zone');if(zone){zone.setAttribute('aria-valuemax',total);zone.setAttribute('aria-valuenow',position);}};
  globalThis.voxfixSelection=(start,end,count=-1)=>{if(localInput)return;selectedCount=start===end?0:count;syncSelectionFeedback();if((start<0||end<0)&&(state.selectionActions||selectionLocked)){clearSelectionLock();render();}};
  globalThis.voxfixSelectionReleased=()=>{
    if(localInput)return;
    if(gesture?.action==='cursor-gesture')dropGesture();else nativeIme.gestureEnd?.();
    // 宿主把光标挪到别处后，旧英文前缀/联想都指向旧位置，先收掉再按新位置画。
    englishPrefix='';state.comp=null;context='';learningChain=[];associatedWords=[];
    clearSelectionLock();state.cursorDrag=null;cursorFeedback.visible=false;render();
  };
  // 宿主自己长按选中的文字：那里本来就有固定起点，按「已锁定」处理。
  globalThis.voxfixSelectionOrigin=()=>{if(localInput||(state.voice&&!state.voice.tap)||gesture||clipboardSplit)return;kbArrivedAt=performance.now();selectionLocked=true;state.selectionActions=true;render();};
  globalThis.voxfixSelectionUnavailable=()=>toast('当前输入框暂不提供段落文本，请使用滑轨框选。');
  globalThis.voxfixSelectionBlocked=()=>{if(gesture?.selecting){gesture.blockedDirection=gesture.direction?.slice();haltJoystick(gesture);}};
  globalThis.voxfixReset=()=>{memeSearch.reset();memeInput.value='';endClipboardSplit();if(gesture)haltJoystick(gesture);releaseSelectionLock();state.selectionActions=false;state.cursorDrag=null;cursorFeedback.visible=false;closeLocalEditor(true);quoteEditor=null;candidateContact=null;clearTimeout(referenceTimer);referenceWanted='' ;clipReference='';latestClipboard='';stopVoiceLoop();englishPrefix='';context='';learningChain=[];associatedWords=[];clearTimeout(gesture?.timer);clearTimeout(gesture?.repeatTimer);gesture=null;itemHold=null;state.voice=null;state.comp=null;state.popup=null;state.locked=false;state.hidden=false;state.page='letters';state.clipManage=false;state.clipSelected=[];state.clipConfirm=null;state.clipCandidate='';clearToolbarDrag();state.clipGroupMenu=null;applyText({text:'',cursor:0});render();};
  globalThis.voxfixClearComposition=(keepEnglish=false)=>{if(localInput||keepEnglish||clipboardSplit)return;const changed=Boolean(englishPrefix||state.comp||associatedWords.length||state.page==='candidates');englishPrefix='';context='';learningChain=[];associatedWords=[];state.comp=null;if(state.page==='candidates')state.page='letters';applyText({text:'',cursor:0});if(changed)render();};
  // 从 inputType 推导「键盘形态」：数字/电话 → 数字页；文本密码/邮箱/网址等 → 英文；其余 → 中文字母。
  // 用于「同一编辑器重启时只有形态真变才重置」——支付宝/银行密码框每输入一个字符都会带 flag 位
  // 抖动重启一次，若按原始 inputType 数值判等，会把数字页 reset 成字母页再切回来，表现为「按一个数字弹一下」。
  const inputForm=type=>{const kind=type&15,variation=type&4080;if(kind===2||kind===3)return 'numbers';if(kind===1&&[16,32,128,144,224].includes(variation))return 'en';return 'letters';};
  const isPrivateField=type=>{const kind=type&15,variation=type&4080;return kind===1&&[128,144,224].includes(variation)||kind===2&&variation===16;};
  globalThis.voxfixInputType=type=>{
    if(clipSearch)closeLocalEditor();
    // 换了输入框，原来那份起点已经不指向同一个地方，锁定安全清理。
    clearSelectionLock();
    const kind=type&15,variation=type&4080;
    privateField=isPrivateField(type);
    if(kind===2||kind===3)state.page='numbers';
    else if(kind===1&&[16,32,128,144,224].includes(variation)){fieldPreference??={language:state.language,layout:state.layout};state.language='en';state.layout='26';}
    else if(fieldPreference!==null){Object.assign(state,fieldPreference);fieldPreference=null;}
    render();
  };
  let inputType=null;
  globalThis.voxfixRedraw=()=>render();
  globalThis.voxfixStartInput=(type,restarting,options=0)=>{
    const wasSplit=Boolean(clipboardSplit);endClipboardSplit();
    const previous=enterLabel,previousLearning=noPersonalizedLearning;noPersonalizedLearning=Boolean(options&0x1000000);
    enterLabel=options&0x40000000?'换行':({2:'前往',3:'搜索',4:'发送',5:'下一项',6:'完成',7:'上一项'}[options&255]||'换行');
    if(!restarting){globalThis.voxfixReset();globalThis.voxfixInputType(type);}
    else if(inputType!==null&&inputForm(inputType)!==inputForm(type)){globalThis.voxfixClearComposition();englishPrefix='';state.page='letters';globalThis.voxfixInputType(type);}
    else{
      const wasPrivate=privateField;privateField=isPrivateField(type);
      if(privateField&&!wasPrivate)globalThis.voxfixClearComposition();
      if(previous!==enterLabel||wasPrivate!==privateField||previousLearning!==noPersonalizedLearning)render();
    }
    inputType=type;
    if(previousLearning!==noPersonalizedLearning)syncClipboardReference();
    if(wasSplit)render();
  };
  /**
   * 实体键盘 / 电脑投屏的按键入口（原生 VoxFixImeService.onKeyDown 送进来）。
   * 和软键盘共用 inputLetter / activate：拼音组合、英文补全、标点、候选、学习都走同一条路，
   * 键盘上能打出来的东西，电脑键盘打出来也一样。
   */
  const hardwareMarks={'?':'？','!':'！',';':'；',':':'：'};
  globalThis.voxfixHardwareKey=(kind,value='')=>{
    switch(kind){
      case 'letter':{
        const upper=value!==value.toLowerCase();
        // Shift+字母：中文态直接上屏大写英文，不进拼音（电脑输入法的习惯）。
        if(upper&&state.language==='zh'&&!state.comp){insert(value);render();return;}
        inputLetter(upper?value.toLowerCase():value,upper);render();return;
      }
      case 'digit':{
        // 拼音组合中数字选候选；没有这一段候选就什么都不做，别把 9 当成正文打进去。
        if(state.comp){const word=currentCandidates()[Number(value)-1];if(word)commit(word);render();return;}
        insert(value);render();return;
      }
      case 'char':{
        const zh=state.language==='zh';
        if(state.comp&&value==="'"){activate('split');return;}
        if(value===','){insert(zh?settings.comma:',');render();return;}
        if(value==='.'){insert(zh?settings.period:'.');render();return;}
        insert(zh?(hardwareMarks[value]||value):value);render();return;
      }
      case 'text':{
        // 投屏通道把整段文字送进来（电脑输入法已经组好的中文）：先收掉本机拼音组合，再原样上屏，
        // 否则会先上屏本机候选、再把这段文字接在后面，变成两遍。
        if(state.comp){state.comp=null;englishPrefix='';nativeIme.compose('');}
        insert(value);render();return;
      }
      case 'escape':{
        if(state.comp){activate('clear-pinyin');return;}
        if(state.page!=='letters'&&!state.popup){state.page='letters';render();return;}
        activate('dismiss-popup');return;
      }
      default:activate(kind); // space / enter / delete / language
    }
  };
  globalThis.voxfixVoiceDone=message=>{exitVoice();if(message)toast(message);};
  globalThis.voxfixVoiceTyping=paused=>{if(state.voice?.tap){state.voice.typingPaused=Boolean(paused);paintVoice();}};
  globalThis.voxfixVoiceListening=()=>{const session=state.voice;if(!session||!['loading','cancel'].includes(session.phase))return;session.micReady=true;session.phase=gesture?.cancel?'cancel':'listening';paintVoice();};
  globalThis.voxfixVoiceText=text=>{const session=state.voice;if(!session?.local||session.local!==editor)return;session.text=text;if(session.phase!=='cancel')applyText(voiceResult(session.snapshot,text));};
  globalThis.voxfixVoiceLevel=level=>setVoiceLevel(level/12);
  globalThis.voxfixClipboard=(text,signature=text,explicit=false,fromPc=false)=>{
    latestClipboard=privateField?'':text;syncClipboardReference();
    if(fromPc&&text.trim()&&!pcClips.includes(text)){pcClips=[...pcClips,text];savePcClips();}
    if(privateField||!explicit&&signature===nativeClipSignature)return;
    const previous=clips,previousSignature=nativeClipSignature;
    nativeClipSignature=signature;
    if(text.trim()){
      if(settings.clipboardHistory||explicit)clips=addSnippet(clips,text);
      if(settings.clipboardCandidate)state.clipCandidate=text;
    }
    if((settings.clipboardHistory||explicit)&&!saveSnippets()){clips=previous;nativeClipSignature=previousSignature;}
    syncClipboardReference();
    if(state.page==='clipboard'||state.clipCandidate)render();
  };
  nativeIme.ready();
}

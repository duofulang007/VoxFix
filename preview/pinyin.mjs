let dictionary=Object.create(null), initialDictionary=Object.create(null), keys=[], characters={}, syllables=[];
let mixedBuckets=Object.create(null), shortPrefixes=Object.create(null), nineKeys=null;
let personal=[], packs={}, enabledPacks=[];
let pinyinCache=null,nineCache=null;
let wordStarts=Object.create(null),clipReadings=new Map(),clipReadingSize=0,clipOverrides=Object.create(null);
const digits='22233344455566677778889999';
const toNine=code=>code.replace(/[a-z]/g,char=>digits[char.charCodeAt(0)-97]);
const unique=rows=>[...new Set(rows.map(row=>row[0]))];
function respectsBoundaries(row,input){
  if(!input.includes("'"))return true;
  if(!row[2])return false;
  const ends=new Set();let position=0;
  for(const part of row[2]){position+=part.length;ends.add(position);}
  position=0;
  return input.split("'").slice(0,-1).every(part=>{position+=part.length;return ends.has(position);});
}
function push(index,key,row){(index[key]??=[]).push(row);}
export function setPinyinData(data,initials={}) {
  dictionary=Object.create(null);initialDictionary=Object.create(null);mixedBuckets=Object.create(null);shortPrefixes=Object.create(null);nineKeys=null;
  wordStarts=Object.create(null);
  characters=data.characters||{};syllables=data.syllables||[];
  if(data.schema===2){
    for(const [word,freq,ids] of data.entries){
      const parts=ids.map(id=>syllables[id]),code=parts.join(''),row=[word,freq,parts];
      push(dictionary,code,row);
      push(wordStarts,word[0],row);
      if(parts.length>1){push(initialDictionary,parts.map(s=>s[0]).join(''),row);push(mixedBuckets,code[0],row);}
      if(word.length===1&&parts.length===1)for(let n=1;n<=Math.min(2,code.length);n++)push(shortPrefixes,code.slice(0,n),row);
    }
  }else{
    dictionary=Object.assign(Object.create(null),data);initialDictionary=Object.assign(Object.create(null),initials);
    for(const rows of Object.values(dictionary))for(const row of rows)if(row[0].length>1)push(wordStarts,row[0][0],row);
  }
  keys=Object.keys(dictionary).sort();
  clipReadings.clear();clipReadingSize=0;clipOverrides=Object.create(null);
  for(const rows of Object.values(wordStarts))for(const row of rows)if(row[0].length>1&&row[2]?.length===row[0].length&&row[2].some((part,i)=>part!==syllables[characters[row[0][i]]]))push(clipOverrides,row[0][0],row);
  for(const rows of Object.values(clipOverrides))rows.sort((a,b)=>b[0].length-a[0].length||b[1]-a[1]);
  for(const rows of Object.values(shortPrefixes))rows.sort((a,b)=>b[1]-a[1]);
  pinyinCache=null;nineCache=null;
}
// 候选面板左侧“相近拼音”列使用：合法音节判定。
export function isSyllable(value){return syllables.includes(value);}
export async function loadPinyin(light=false){
  const data=typeof embeddedPinyinData!=='undefined'?embeddedPinyinData:await (await fetch(light?'pinyin-lite.json':'pinyin-data.json')).json();
  setPinyinData(data);
  packs=typeof embeddedPhrasePacks!=='undefined'?embeddedPhrasePacks:await (await fetch('phrase-packs.json')).json();
}
export function setPhraseOptions(phrases=[],enabled=[]){
  personal=phrases.map(text=>{
    const parts=[...text].filter(c=>/[\u3400-\u9fff]/.test(c)).map(c=>syllables[characters[c]]);
    return parts.length&&parts.every(Boolean)?[text,200000,parts]:null;
  }).filter(Boolean);
  enabledPacks=enabled.filter(name=>Object.hasOwn(packs,name));
  pinyinCache=null;nineCache=null;
}
export function phraseSearch(query=''){
  return [...new Set([...personal.map(row=>row[0]),...enabledPacks.flatMap(name=>packs[name].map(row=>row[0]))])].filter(text=>text.includes(query));
}
function extraRows(){return [...personal,...enabledPacks.flatMap(name=>packs[name].map(([text,code])=>[text,200000,code.split(' ')]))];}
export function phraseCandidates(input){
  const raw=input.toLowerCase().replace(/'/g,'');
  if(!/^[a-z]{1,100}$/.test(raw)||!input.includes("'")&&syllables.some(s=>s.startsWith(raw)))return [];
  return unique(extraRows().filter(row=>(row[2].join('')===raw||row[2].map(s=>s[0]).join('')===raw||mixedMatch(row[2],raw))&&respectsBoundaries(row,input)));
}
export function associationCandidates(context,limit=30){
  const tail=context.match(/[\u3400-\u9fff]+$/)?.[0]?.slice(-6);if(!tail)return [];
  const words=[];
  for(let length=tail.length;length>0;length--){
    const prefix=tail.slice(-length),rows=[...extraRows(),...(wordStarts[prefix[0]]||[])].filter(row=>row[0].startsWith(prefix)&&row[0].length>prefix.length).sort((a,b)=>b[1]-a[1]);
    for(const row of rows){const suffix=row[0].slice(prefix.length);if(!words.includes(suffix))words.push(suffix);if(words.length>=limit)return words;}
  }
  return words;
}
export function pinyinConsumed(input,word){pinyinCandidates(input);return pinyinCache?.query===input.toLowerCase()?pinyinCache.consumed?.get(word)??input.length:input.length;}
export function hasPinyinMatch(input){pinyinCandidates(input);return pinyinCache?.query===input.toLowerCase()&&Boolean(pinyinCache.matched);}
// 智能纠错：讯飞的模糊音（zh/z、ch/c、sh/s 与 ang/an 等韵母）。
// 用有限变体 + 词典精确码查询，避免为 42 万词额外建一张模糊索引（WebView 内存敏感）。
const FUZZY_PAIRS=[['zh','z'],['ch','c'],['sh','s'],['ang','an'],['eng','en'],['ing','in'],['iang','ian'],['uang','uan']];
function fuzzyVariants(raw){
  const out=new Set([raw]);
  for(const [long,short] of FUZZY_PAIRS){
    for(const base of [...out]){
      if(out.size>=12)break;
      if(base.includes(long))out.add(base.replaceAll(long,short));
      if(base.includes(short))out.add(base.replaceAll(short,long));
    }
  }
  out.delete(raw);
  return [...out].slice(0,12);
}
function lowerBound(value){let left=0,right=keys.length;while(left<right){const middle=(left+right)>>1;if(keys[middle]<value)left=middle+1;else right=middle;}return left;}
function mixedMatch(parts,raw){
  let positions=new Set([0]);
  for(const part of parts){
    const next=new Set();
    const tokens=new Set([part,part[0],/^[zcs]h/.test(part)?part.slice(0,2):part[0]]);
    for(const position of positions)for(const token of tokens)if(raw.startsWith(token,position))next.add(position+token.length);
    positions=next;if(!positions.size)return false;
  }
  return positions.has(raw.length);
}
export function clipboardMatch(input,text){
  return clipboardMatches(input,[text])[0]?.text||'';
}
function clipRuns(text){
  if(clipReadings.has(text))return clipReadings.get(text);
  const runs=[];let run=[];
  for(let i=0;i<text.length;){
    const char=String.fromCodePoint(text.codePointAt(i));
    const row=clipOverrides[char]?.find(row=>text.startsWith(row[0],i));
    const parts=row?.[2]||[syllables[characters[char]]];
    if(parts.every(Boolean)){for(let j=0;j<parts.length;j++)run.push({part:parts[j],start:i+j,end:i+j+1});i+=row?.[0].length||char.length;}
    else{if(run.length)runs.push(run);run=[];i+=char.length;}
  }
  if(run.length)runs.push(run);
  while(clipReadings.size&&(clipReadings.size>=300||clipReadingSize+text.length>200000)){const oldest=clipReadings.keys().next().value;clipReadingSize-=oldest.length;clipReadings.delete(oldest);}
  clipReadingSize+=text.length;
  clipReadings.set(text,runs);return runs;
}
function oneEdit(a,b){
  if(Math.abs(a.length-b.length)>1)return false;
  let i=0,j=0,edits=0;
  while(i<a.length&&j<b.length){if(a[i]===b[j]){i++;j++;continue;}if(++edits>1)return false;if(a.length>=b.length)i++;if(b.length>=a.length)j++;}
  return edits+(a.length-i)+(b.length-j)<=1;
}
function clipToken(input,text,manual){
  const token=input.toLowerCase(),literal=text.toLowerCase().indexOf(token);
  if(literal>=0){const ranges=[];for(let at=literal;at>=0;at=text.toLowerCase().indexOf(token,at+token.length))ranges.push([at,at+token.length]);return {start:literal,end:literal+token.length,ranges,score:400,weak:false};}
  if(manual&&/^[\u3400-\u9fff]{2,32}$/.test(token)){
    const ranges=[];let at=0;
    for(const char of token){const index=text.indexOf(char,at);if(index<0)return null;ranges.push([index,index+1]);at=index+1;}
    return {start:ranges[0][0],end:at,ranges,score:150,weak:true};
  }
  const raw=token.replace(/'/g,'');if(!/^[a-z]{2,60}$/.test(raw)&&!(manual&&/^[a-z]$/.test(raw)))return null;
  let best=null;
  for(const run of clipRuns(text))for(let start=0;start<run.length;start++){
    let positions=new Map([[0,0]]),full='';
    for(let end=start;end<run.length&&end-start<raw.length+1;end++){
      const part=run[end].part,next=new Map();full+=part;
      for(const [at,cost] of positions){
        for(const piece of new Set([part,part[0],/^[zcs]h/.test(part)?part.slice(0,2):part[0]]))if(raw.startsWith(piece,at)){
          const to=at+piece.length,penalty=cost+(piece===part?0:1);
          if(!next.has(to)||next.get(to)>penalty)next.set(to,penalty);
        }
        if(end>start&&raw.length-at>=2&&part.startsWith(raw.slice(at)))next.set(raw.length,Math.min(next.get(raw.length)??99,cost+1));
      }
      positions=next;
      const cost=positions.get(raw.length),count=end-start+1;
      if(cost!==undefined&&(count>=2||manual||cost===0&&raw.length>=3)){
        const parts=run.slice(start,end+1).map(x=>x.part);
        if(respectsBoundaries(['',0,parts],token)){const hit={start:run[start].start,end:run[end].end,score:300-Math.min(40,cost*10),weak:false};if(cost===0)return hit;if(!best||hit.score>best.score)best=hit;}
      }
      if(raw.length>=4&&count>=2&&Math.abs(full.length-raw.length)<=1&&oneEdit(raw,full)&&!token.includes("'")){
        const hit={start:run[start].start,end:run[end].end,score:100,weak:true};if(!best||best.score<hit.score)best=hit;
      }
      if(!positions.size&&full.length>raw.length+1)break;
    }
  }
  return best;
}
export function clipboardMatches(input,texts,{manual=false,recent=false}={}){
  const tokens=input.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if(!manual&&(!tokens.length||tokens.some(token=>token.replace(/'/g,'').length<2)))return [];
  if(input.length>100)return [];
  const hits=[];
  for(const [order,text] of [...new Set(texts)].entries()){
    // 邮箱只需判断片段是否存在，重复量词会在长英文文本上反复回溯。
    if(!text.trim()||!manual&&/验证码|密码|口令|密钥|https?:\/\/|www\.|[\w.+-]@[\w.-]|\d{6,}/i.test(text))continue;
    const matches=tokens.map(token=>clipToken(token,text,manual));if(matches.some(hit=>!hit))continue;
    const start=matches.length?Math.min(...matches.map(hit=>hit.start)):0,end=matches.length?Math.max(...matches.map(hit=>hit.end)):0;
    hits.push({text,start,end,ranges:matches.flatMap(hit=>hit.ranges||[[hit.start,hit.end]]),score:matches.length?Math.min(...matches.map(hit=>hit.score)):0,weak:matches.some(hit=>hit.weak),order});
  }
  return hits.sort((a,b)=>recent? a.order-b.order:b.score-a.score||a.order-b.order);
}
export function selectionCode(input,word,preedit='',records=[]){
  if(input.length>60||!/^[\u3400-\u9fff]{1,16}$/.test(word))return '';
  const raw=input.toLowerCase().replace(/'/g,''),parts=preedit.trim().split(/[\s']+/).slice(0,word.length);
  if(/^[2-9]+$/.test(raw)){
    const codes=new Set([...((wordStarts[word[0]]||[]).filter(row=>row[0]===word&&row[2]).map(row=>row[2].join(' '))),...records.filter(row=>row.word===word&&row.code).map(row=>row.code)].filter(code=>toNine(code.replaceAll(' ',''))===raw&&code.replaceAll(' ','').length<=60));
    return codes.size===1?[...codes][0]:'';
  }
  if(parts.length===word.length&&parts.every(part=>syllables.includes(part))&&parts.join('')===raw)return parts.join(' ');
  const codes=new Set((wordStarts[word[0]]||[]).filter(row=>row[0]===word&&row[2]&&mixedMatch(row[2],raw)&&respectsBoundaries(row,input)).map(row=>row[2].join(' ')));
  for(const row of records)if(row.word===word&&row.code&&mixedMatch(row.code.split(' '),raw)&&respectsBoundaries([word,0,row.code.split(' ')],input))codes.add(row.code);
  // shortcut: ambiguous or absent readings keep exact-input memory; never guess a personal word's pronunciation.
  const code=codes.size===1?[...codes][0]:'';
  return code.replaceAll(' ','').length<=60?code:'';
}
export function learnedCandidates(input,records,limit=240){
  const query=input.toLowerCase(),raw=query.replace(/'/g,'');
  if(/^[2-9]{1,60}$/.test(raw))return [...new Set(records.filter(row=>(row.pinned||row.hits>=2)&&(row.key==='9:'+raw||row.code&&toNine(row.code.replaceAll(' ',''))===raw)).sort((a,b)=>b.hits-a.hits).map(row=>row.word))].slice(0,limit);
  if(!/^[a-z]{1,60}$/.test(raw))return [];
  const single=!query.includes("'")&&syllables.some(part=>part.startsWith(raw));
  return [...new Set(records.filter(row=>(row.pinned||row.hits>=2)&&row.key.startsWith('p:')&&(!single||row.word.length===1)&&
    (row.key==='p:'+query||row.code&&mixedMatch(row.code.split(' '),raw)&&respectsBoundaries([row.word,0,row.code.split(' ')],query)))
    .sort((a,b)=>b.hits-a.hits||b.word.length-a.word.length).map(row=>row.word))].slice(0,limit);
}
export function learnedAssociations(context,records,limit=240){
  const tail=context.match(/[\u3400-\u9fff]+$/)?.[0]?.slice(-16);if(!tail)return [];
  const words=[];
  for(let size=tail.length;size>0;size--){
    const prefix=tail.slice(-size);
    for(const row of records.filter(row=>row.code&&(row.pinned||row.hits>=2)&&row.word.startsWith(prefix)&&row.word.length>size).sort((a,b)=>b.hits-a.hits||b.word.length-a.word.length)){
      const suffix=row.word.slice(size);if(!words.includes(suffix))words.push(suffix);if(words.length>=limit)return words;
    }
  }
  return words;
}
// 九键数字串 → 拼音串的「完整音节」切分。返回该拼音串数字码是否恰好停在音节边界上：
// 输入 64426 对 ni|hao 是完整边界；输入 644 对 ni|hao 停在 hao 中间，不算。
function nineComplete(parts,raw){
  let code='';
  for(const part of parts){
    code+=toNine(part);
    if(code===raw)return true;
    if(!raw.startsWith(code))return false;
  }
  return false;
}
// 在按数字码排序的 nineKeys 上二分，取出数字码完全相等的词条（不做前缀扩散）。
function nineExactRows(raw,extras=[]){
  if(!nineKeys)nineKeys=keys.map(key=>[toNine(key),key]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
  let left=0,right=nineKeys.length;
  while(left<right){const middle=(left+right)>>1;if(nineKeys[middle][0]<raw)left=middle+1;else right=middle;}
  const rows=[];
  for(let i=left;i<nineKeys.length&&nineKeys[i][0]===raw;i++)rows.push(...(dictionary[nineKeys[i][1]]||[]));
  for(const row of extras)if(toNine(row[2].join(''))===raw)rows.push(row);
  return rows;
}
// 九键整句：把数字串切成若干「完整拼音串」的数字段，逐段取词组合。
// 旧实现只在一棵词的前缀里找，输入超过词库单词长度就直接空 → 界面只好把原始数字上屏，
// 用户看到的就是「九键打着打着一长串数字」。分段 DP 保证长串仍出中文候选。
function nineComposed(raw,extras,limit=1){
  if(raw.length<4)return [];
  const best=new Array(raw.length+1).fill(null);best[0]={text:'',score:0};
  for(let start=0;start<raw.length;start++){
    if(!best[start])continue;
    for(let end=start+1;end<=raw.length&&end-start<=24;end++){
      const rows=nineExactRows(raw.slice(start,end),extras);
      if(!rows.length)continue;
      // 段内先按词频取前 4：dictionary[code] 是插库顺序，直接 slice 会拼出「米干你感念」这类生僻组合。
      rows.sort((a,b)=>b[1]-a[1]);
      for(const [word,freq] of rows.slice(0,4)){
        // -8 是切段惩罚：同样字数下优先少切几刀（「你好」胜过「你」+「好」）。
        const score=best[start].score+word.length*2+Math.log10(freq+1)-8;
        if(!best[end]||score>best[end].score)best[end]={text:best[start].text+word,score};
      }
    }
  }
  const text=best[raw.length]?.text;
  return text?[[text,0]].slice(0,limit):[];
}
// 短码时单字优先（按 2 首选「啊/把」，不能被长短语抢走）；长码交给词频与词长。
function nineRank(raw){
  return (a,b)=>{
    if(raw.length<=2){const x=a[0].length===1?0:1,y=b[0].length===1?0:1;if(x!==y)return x-y;}
    return b[1]-a[1]||a[0].length-b[0].length||a[0].localeCompare(b[0]);
  };
}
export function nineCandidates(input,limit=240){
  const raw=input.replace(/'/g,'');if(!/^[2-9]{1,60}$/.test(raw))return [];
  if(nineCache?.raw===raw&&nineCache.limit>=limit)return nineCache.words.slice(0,limit);
  if(!nineKeys)nineKeys=keys.map(key=>[toNine(key),key]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
  let left=0,right=nineKeys.length;while(left<right){const middle=(left+right)>>1;if(nineKeys[middle][0]<raw)left=middle+1;else right=middle;}
  const exact=[],complete=[],partial=[],extras=extraRows();
  for(let i=left;i<nineKeys.length&&nineKeys[i][0].startsWith(raw);i++){
    const rows=dictionary[nineKeys[i][1]];
    if(!rows)continue;
    const bucket=nineKeys[i][0]===raw?exact:null;
    for(const row of rows)(bucket||(nineComplete(row[2],raw)?complete:partial)).push(row);
  }
  for(const row of extras){
    const code=toNine(row[2].join(''));
    if(code===raw)exact.unshift(row);
    else if(code.startsWith(raw))(nineComplete(row[2],raw)?complete:partial).unshift(row);
  }
  const rank=nineRank(raw);
  exact.sort(rank);complete.sort(rank);partial.sort(rank);
  let words=unique([...exact,...nineComposed(raw,extras),...complete,...partial]).slice(0,limit);
  // 末位多按/按错纠错：本串无候选时回退一位再查（644 → 64 → 「你」），
  // 只在短码做一级回退，避免长串逐位递归拖慢输入。
  if(!exact.length&&!words.length&&raw.length>=2&&raw.length<=6)words=nineCandidates(raw.slice(0,-1),limit);
  nineCache={raw,limit,words};return [...words];
}
// 九键「拼音联动」：把数字串还原成所有可行的拼音组合（完整音节切分），
// 供候选面板左列展示；点击后输入码转成该拼音，候选改用拼音引擎。
export function ninePinyinOptions(digits,limit=4){
  const raw=String(digits).replace(/'/g,'');if(!/^[2-9]{1,14}$/.test(raw))return [];
  const out=new Map();
  // 音节表里有 m/n/hm/ng 这类拟声项，会让 64426 变成 "mi ga n"；按长度从长到短先切出 hao，
  // 再排除这四个不参与九键联动的拟声音节。
  const ordered=syllables.filter(item=>!['m','n','hm','ng'].includes(item)).sort((a,b)=>b.length-a.length);
  const walk=(position,parts)=>{
    if(out.size>=200)return;
    if(position===raw.length){const code=parts.join('');if(!out.has(code))out.set(code,parts.join(' '));return;}
    for(const syllable of ordered){
      const code=toNine(syllable);
      if(!raw.startsWith(code,position))continue;
      walk(position+code.length,[...parts,syllable]);
      if(out.size>=200)return;
    }
  };
  walk(0,[]);
  // 同一串可能有多条切分（mi|ga|n 与 mi|gan），按 code 去重后按词频取前几项，
  // 否则只会留下遍历顺序靠前的 m 系组合，把 nihao 挤掉。
  const score=code=>Math.max(0,...(dictionary[code]||[]).map(item=>item[1]));
  // 只保留词库里真的能查到的拼音组合：miganmigan 这类切分点进去会是空候选，
  // 宁可这一列留白，也不要把用户带到一个没有字可选的死路。
  return [...out].map(([code,label])=>({code,label})).filter(item=>score(item.code)>0)
    .sort((a,b)=>score(b.code)-score(a.code)||a.code.length-b.code.length||a.code.localeCompare(b.code)).slice(0,limit);
}

export function pinyinCandidates(input,limit=240){
  const query=input.toLowerCase(),raw=query.replace(/'/g,'');if(!/^[a-z]{1,100}$/.test(raw))return [];
  if(pinyinCache?.query===query&&pinyinCache.limit>=limit)return pinyinCache.words.slice(0,limit);
  const extras=extraRows();
  const extraExact=extras.filter(row=>row[2].join('')===raw||row[2].map(s=>s[0]).join('')===raw||mixedMatch(row[2],raw));
  const exact=dictionary[raw]||[],initials=initialDictionary[raw]||[],prefix=shortPrefixes[raw]?[...shortPrefixes[raw]]:[];
  if(!prefix.length)for(let i=lowerBound(raw);i<keys.length&&keys[i].startsWith(raw);i++)prefix.push(...dictionary[keys[i]]);
  prefix.sort((a,b)=>b[1]-a[1]);
  if(!query.includes("'")&&syllables.some(syllable=>syllable.startsWith(raw))){
    const words=unique([...extraExact,...exact,...prefix].filter(row=>row[0].length===1).sort((a,b)=>b[1]-a[1])).slice(0,limit);
    pinyinCache={query,limit,words,matched:words.length>0};return [...words];
  }
  const mixed=[];
  if(raw.length>=3&&!exact.length)for(const row of mixedBuckets[raw[0]]||[]){if(mixedMatch(row[2],raw))mixed.push(row);if(mixed.length>=limit)break;}
  // shortcut: local word frequencies provide no semantic model; upgrade the decoder if sentence ranking remains insufficient.
  const best=Array(raw.length+1).fill(null);best[0]={text:'',score:0};
  const repeated=/^([a-z])\1+$/.test(raw);
  if(!query.includes("'")&&!exact.length&&((!initials.length&&!mixed.length)||repeated)){
    for(let start=0;start<raw.length;start++){
      if(!best[start])continue;
      for(let end=start+1;end<=Math.min(raw.length,start+60);end++){
        const code=raw.slice(start,end),abbreviated=/^([bpmfdtnlgkhjqxrzcswy]|[zcs]h)$/.test(code)&&(end===raw.length||/[bpmfdtnlgkhjqxrzcswy]/.test(raw[end]));
        const rows=abbreviated?(shortPrefixes[code]||dictionary[code]||[]):dictionary[code]||[];
        for(const [word,freq] of rows.slice(0,3)){
          const score=best[start].score+word.length*2+Math.log10(freq+1)-8;
          if(!best[end]||score>best[end].score)best[end]={text:best[start].text+word,score};
        }
      }
    }
  }
  const assembled=best[raw.length]&&!exact.length&&((!initials.length&&!mixed.length)||repeated)?[[best[raw.length].text,0]]:[];
  let words=unique([...extraExact,...exact,...(repeated?assembled:[]),...initials,...mixed,...(!repeated?assembled:[]),...prefix].filter(row=>respectsBoundaries(row,query))).slice(0,limit);
  const consumed=new Map();
  if(!words.length||assembled.length){
    for(let end=raw.length-1;end>0;end--){
      const rows=(dictionary[raw.slice(0,end)]||[]).filter(row=>respectsBoundaries(row,query));
      const text=!query.includes("'")?best[end]?.text:null;
      if(!rows.length&&!text)continue;
      const partial=[...new Set([...(text?[text]:[]),...unique(rows)])];
      const full=new Set(words);words=[...new Set([...words,...partial])].slice(0,limit);
      let count=0,position=0;while(count<end){if(query[position]!=="'")count++;position++;}while(query[position]==="'")position++;
      for(const word of partial)if(!full.has(word))consumed.set(word,position);break;
    }
  }
  // 智能纠错：精确码没凑够时才追加模糊音变体（zongguo → 中国、senme → 什么），
  // 永远排在精确候选之后，不抢用户本来正确的首选。
  if(!query.includes("'")&&raw.length>=2&&words.length<limit){
    for(const variant of fuzzyVariants(raw)){
      const rows=(dictionary[variant]||[]).slice().sort((a,b)=>b[1]-a[1]);
      for(const row of rows.slice(0,8))if(!words.includes(row[0])&&respectsBoundaries(row,query))words.push(row[0]);
      if(words.length>=limit)break;
    }
    words=words.slice(0,limit);
  }
  const matched=[...extraExact,...exact,...initials,...mixed].some(row=>respectsBoundaries(row,query));
  pinyinCache={query,limit,words,consumed,matched};return [...words];
}

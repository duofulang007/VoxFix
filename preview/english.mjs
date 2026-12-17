let words=[];
export function setEnglishWords(values){words=[...new Set(values.filter(word=>/^[a-z][a-z'-]{1,59}$/.test(word)))];}
export async function loadEnglish(){const text=typeof embeddedEnglishWords!=='undefined'?embeddedEnglishWords:await (await fetch('english-words.txt')).text();setEnglishWords(text.split(/\r?\n/));}
export async function loadPersonalEnglish(){const response=await fetch('personal-english.txt');if(response.ok)setEnglishWords([...words,...(await response.text()).split(/\r?\n/).map(word=>word.toLowerCase())]);}
export function hasEnglishWord(input){return words.includes(input.toLowerCase());}
export function englishCandidates(prefix,limit=30){
  if(!/^[a-z]{1,60}$/i.test(prefix))return [];
  const raw=prefix.toLowerCase(),matches=words.filter(word=>word.startsWith(raw)).sort((a,b)=>a.length-b.length||a.localeCompare(b));
  const upper=prefix.length>1&&prefix===prefix.toUpperCase();
  return [...new Set([prefix,...matches.map(word=>upper?word.toUpperCase():/^[A-Z]/.test(prefix)?word[0].toUpperCase()+word.slice(1):word)])].slice(0,limit);
}

// 九键英文：数字串 → T9 词。词库只有约两万词、无词频，按「完全匹配 → 短词 → 字母序」排。
// 旧实现让九键英文态直接把数字上屏，和讯飞九键英文完全对不上，这里补最小可用的预测。
let t9Index=null;
const T9_DIGITS='22233344455566677778889999';
const toDigits=word=>word.replace(/[a-z]/g,char=>T9_DIGITS[char.charCodeAt(0)-97]);
export function t9EnglishCandidates(digits,limit=30){
  if(!/^[2-9]{1,16}$/.test(digits))return [];
  if(!t9Index)t9Index=words.map(word=>[toDigits(word.replace(/[^a-z]/g,'')),word]).filter(([code])=>code);
  const exact=[],prefix=[];
  for(const row of t9Index){if(row[0]===digits)exact.push(row);else if(row[0].startsWith(digits))prefix.push(row);}
  exact.sort((a,b)=>a[0].length-b[0].length||a[1].localeCompare(b[1]));
  prefix.sort((a,b)=>a[0].length-b[0].length||a[1].localeCompare(b[1]));
  return [...new Set([...exact,...prefix].map(row=>row[1]))].slice(0,limit);
}

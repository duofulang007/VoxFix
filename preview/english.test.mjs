import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setEnglishWords,englishCandidates,hasEnglishWord,t9EnglishCandidates} from './english.mjs';
setEnglishWords(readFileSync(new URL('./english-words.txt',import.meta.url),'utf8').split(/\r?\n/));
assert(englishCandidates('hell').includes('hello'));
assert(englishCandidates('Hell').includes('Hello'));
assert(englishCandidates('HELL').includes('HELLO'));
assert(hasEnglishWord('hello'));assert(hasEnglishWord('HELLO'));assert(!hasEnglishWord('qqqqqq'));
assert.deepEqual(englishCandidates('<script>'),[]);
assert.equal(englishCandidates('hell',2).length,2);
// 九键英文：43556 必须出 hello，而不是把数字直接上屏。
assert.equal(t9EnglishCandidates('43556')[0],'hello');
assert(t9EnglishCandidates('2278').includes('cart'));
assert.deepEqual(t9EnglishCandidates('0'),[]);
assert.deepEqual(t9EnglishCandidates('a'),[]);
console.log('PASS: offline English completion and case/input bounds');

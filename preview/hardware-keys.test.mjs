// 实体键盘（电脑投屏）按键入口：原生 onKeyDown 把硬件键送进 voxfixHardwareKey，
// 这里验证它和软键盘走的是同一套拼音/英文/标点/候选逻辑。
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)('playwright');
const server=createServer(async(req,res)=>{
  const path=req.url==='/'?'index.html':req.url.slice(1);
  if(!/^[a-zA-Z0-9.-]+$/.test(path)){res.writeHead(404);res.end();return;}
  try{res.setHeader('Content-Type',path.endsWith('.mjs')?'text/javascript':path.endsWith('.css')?'text/css':path.endsWith('.json')?'application/json':'text/html');res.end(await readFile(new URL(path,import.meta.url)));}
  catch{res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
  const page=await browser.newPage({viewport:{width:393,height:351},hasTouch:true}),errors=[];
  page.setDefaultTimeout(5000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    window.calls=[];window.VoxFixIme=Object.fromEntries(['compose','commit','completeEnglish','copy','delete','enter','hide','switcher','moveCursor','cursorPosition','haptic','edit','ready','resize','refreshClipboard','importClipboard'].map(name=>[name,(...args)=>window.calls.push([name,...args])]));
    window.VoxFixIme.voiceReady=()=>true;
    // 和原生一样：上屏/删除后组合区消失，宿主会重启一次输入会话。
    for(const name of ['commit','delete'])window.VoxFixIme[name]=(...args)=>{window.calls.push([name,...args]);setTimeout(()=>{window.voxfixStartInput?.(1,true);},10);};
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(()=>typeof window.voxfixHardwareKey==='function'&&document.querySelector('#pinyin-status').textContent.includes('已就绪'));
  const press=(kind,value='')=>page.evaluate(([k,v])=>window.voxfixHardwareKey(k,v),[kind,value]);
  const calls=()=>page.evaluate(()=>window.calls);
  const clear=()=>page.evaluate(()=>{window.calls.length=0;});
  const lastCompose=async()=>{const rows=(await calls()).filter(row=>row[0]==='compose');return rows.length?rows[rows.length-1][1]:null;};
  const committed=async()=>{const rows=(await calls()).filter(row=>row[0]==='commit');return rows.map(row=>row[1]);};

  // 1. 拼音：字母进组合区，候选条出现（和软键盘完全一致）
  await press('letter','n');
  assert.equal(await lastCompose(),'n','硬件字母必须进拼音组合');
  await press('letter','i');
  assert.equal(await lastCompose(),'ni');
  assert(await page.locator('.candidate-visible button').first().isVisible(),'拼音候选条必须出现');
  const word=await page.locator('.candidate-visible button').first().getAttribute('data-value');
  // 2. 数字键选候选：上屏的是第一个候选，而不是数字本身
  await clear();
  await press('digit','1');
  assert.deepEqual(await committed(),[word],'数字键应选第一个候选');

  // 3. 空格上屏第一个候选
  await page.waitForTimeout(30);
  await clear();
  for(const letter of ['h','a','o'])await press('letter',letter);
  const haoWord=await page.locator('.candidate-visible button').first().getAttribute('data-value');
  await press('space');
  assert.deepEqual(await committed(),[haoWord],'空格应上屏第一个候选');

  // 4. 单引号分词：继续往后拼，不额外上屏
  await page.waitForTimeout(30);
  await clear();
  await press('letter','x');await press('letter','i');
  await press('char',"'");
  assert.equal(await lastCompose(),"xi'",'单引号应作为音节分隔继续拼');
  assert.deepEqual(await committed(),[]);

  // 5. 中文标点：逗号句号走设置里的全角，其余常见标点沿用电脑输入法习惯
  await press('escape');
  await page.waitForTimeout(30);
  await clear();
  await press('char',',');
  await press('char','.');
  await press('char','?');
  assert.deepEqual(await committed(),['，','。','？'],'中文态标点应为全角');

  // 6. Shift+字母：中文态直接上屏大写英文，不进拼音
  await page.waitForTimeout(30);
  await clear();
  await press('letter','A');
  assert.deepEqual(await committed(),['A'],'Shift+字母在中文态直接上屏大写英文');
  assert.equal((await calls()).some(row=>row[0]==='compose'),false);

  // 7. 英文态：字母直接上屏（大小写跟着物理键走），并显示英文候选
  await page.waitForTimeout(30);
  await clear();
  await press('language');
  await press('letter','Q');
  assert.deepEqual(await committed(),['Q'],'英文态字母直接上屏');
  await press('char',',');
  assert.deepEqual(await committed(),['Q',','],'英文态逗号保持半角');
  await press('letter','A');

  // 8. 删除：英文候选仍是普通退格（删一个字母并刷新候选）；联想状态第一下只收联想，见下。
  await page.waitForTimeout(30);
  await clear();
  await press('delete');
  const englishDelete=await calls();
  assert(englishDelete.some(row=>row[0]==='delete'),'英文候选下删除仍应走原生 delete 删掉最后输入的字母');
  assert.equal(await page.locator('.candidate-bar').count(),0,'英文前缀清空后候选栏消失');
  assert.equal(await page.locator('#keyboard .toolbar').count(),1,'回到快捷工具栏');
  await page.waitForTimeout(30);
  await clear();
  await press('delete');
  await press('enter');
  await press('escape');
  const keys=await calls();
  assert(keys.some(row=>row[0]==='delete'),'删除键应走原生 delete');
  assert(keys.some(row=>row[0]==='enter'),'回车键应走原生 enter');

  // 9. 中英切换：切回中文后字母重新进拼音
  await page.waitForTimeout(30);
  await clear();
  await press('language');
  await press('letter','z');
  assert.equal(await lastCompose(),'z','切回中文后字母重新进拼音组合');

  // 10. 电脑输入法组好的中文整段送进来（characters）：先收掉本机组合，再原样上屏，不重复
  await page.waitForTimeout(30);
  await clear();
  await press('text','你好');
  const textCalls=await calls();
  assert(textCalls.some(row=>row[0]==='compose'&&row[1]===''),'整段文字到达前必须清掉本机拼音组合');
  assert.deepEqual(await committed(),['你好'],'整段文字原样上屏');

  // 11. 拼音组合中删除：逐字母退格，不清空整段组合；删空后才收候选栏。
  await page.waitForTimeout(30);
  await clear();
  for(const letter of ['n','i'])await press('letter',letter);
  assert.equal(await lastCompose(),'ni');
  await press('delete');
  assert.equal(await lastCompose(),'n','组合中删除只去掉最后一个拼音字母');
  assert.equal((await calls()).some(row=>row[0]==='delete'),false,'组合中删除不调用原生 delete');
  assert.equal(await page.locator('.candidate-bar').count(),1,'剩余拼音仍显示候选栏');
  await press('delete');
  assert.equal(await lastCompose(),'','删空拼音才清掉组合');
  assert.equal(await page.locator('.candidate-bar').count(),0,'拼音删空后候选栏收起');
  await page.waitForTimeout(30);
  await clear();
  for(const letter of ['n','i'])await press('letter',letter);
  const candidate=await page.locator('.candidate-visible button').first().getAttribute('data-value');
  await press('digit','1');
  assert.deepEqual(await committed(),[candidate],'删过又拼的拼音仍能数字选候选');
  assert(await page.locator('[data-action="association-candidate"]').count(),'选词后出现联想候选');
  await clear();
  await press('delete');
  assert.equal((await calls()).some(row=>row[0]==='delete'),false,'联想候选下第一次删除不调用原生 delete');
  assert.equal(await page.locator('[data-action="association-candidate"]').count(),0,'联想候选栏被收起');
  assert.equal(await page.locator('#keyboard .toolbar').count(),1,'收起联想后恢复快捷工具栏');
  await page.waitForTimeout(30);
  await clear();
  await press('delete');
  assert.equal((await calls()).some(row=>row[0]==='delete'),true,'联想收起后的下一次删除才走原生 delete');

  assert.deepEqual(errors,[],'页面不应有脚本错误');
  console.log('hardware-keys: ok');
}finally{
  await browser.close();
  server.close();
}

import {setTimeout as delay} from 'node:timers/promises';
import {writeFileSync,readFileSync, readdirSync, existsSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
// 由 check-sync.ps1 启动。验证真实 WebView2 窗口及其写出的 Markdown、JSON。
const profile = join(process.env.APPDATA, '轻笺预览版');
const port = +process.env.QJ_CDP_PORT;
async function until(check, name) {
  for (let i=0; i<120; i++) {
    const ok=await check();
    if (ok) return ok;
    await delay(100);
  }
  throw Error(name);
}

const pages=async()=>{
  try {
    const list=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    return list.filter(p=>p.type==='page' && p.url.includes('tauri.localhost'));
  } catch { return []; }
};
async function connect(page) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.onopen=resolve; ws.onerror=reject;});
  let id=0;
  const pending=new Map();
  ws.onclose=()=>{
    for (const respond of pending.values()) respond({error:{message:"WebView closed"}});
    pending.clear();
  };
  ws.onmessage=e=>{
    const data=JSON.parse(e.data);
    if(pending.has(data.id)){
      pending.get(data.id)(data);
      pending.delete(data.id);
    }
  };
  function call(method,params) {
    return new Promise((resolve,reject)=>{
      const n=++id;
      const timeout = setTimeout(() => {
        pending.delete(n);
        reject(Error("WebView 超时 " + method));
      }, 12000);
      pending.set(n, data => {
        clearTimeout(timeout);
        if (data.error) reject(Error(data.error.message));
        else resolve(data.result);
      });
      ws.send(JSON.stringify({id:n,method,params}));
    })
  }
  async function run(expression) {
    const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  }
  const waitEl=s=>until(()=>run('!!document.querySelector('+JSON.stringify(s)+')'),s);

  return {run,call,waitEl,ws,id:page.id};
}
const main=await connect(await until(async()=>(await pages()).find(p=>!p.url.includes("fragment.html")),"main"));
await main.waitEl(".qj-main");
if (process.argv.includes("--restart")) {
  await main.waitEl('html[data-style="classic"][data-edge="line"][data-density="compact"]');
  await until(()=>main.run('document.documentElement.style.getPropertyValue("--qj-font-scale")==="1.2" && document.documentElement.style.getPropertyValue("--qj-line-scale")==="1.3"'), "重启后未恢复缩放");
  await main.waitEl(".qj-sidebar .qj-notebook-item");
  const press = selector=>main.run('document.querySelector('+JSON.stringify(selector)+').dispatchEvent(new MouseEvent("mousedown",{bubbles:true}))');
  if (!(await main.run('!!document.querySelector(".qj-notebook-item.is-expanded")'))) await press(".qj-notebook-item");
  await main.waitEl(".qj-nb-note[title]");
  await press(".qj-nb-note[title]");
  await until(()=>main.run('document.querySelector(".ProseMirror")?.innerText.includes("推开木窗")'), "重启后未读到保存的笔记");
  assert.equal(await main.run('getComputedStyle(document.querySelector(".ProseMirror")).fontSize'),"20px");
  console.log("PASS 重启后恢复外观、缩放、视图及笔记正文");
  const countNotes = () => readdirSync(join(profile,"notes","inbox")).filter(name=>name.endsWith(".md")).length;
  const initial = countNotes();
  await main.run('document.querySelector(".qj-nb-note-add").click()');
  await until(()=>countNotes()===initial+1 && main.run('document.querySelectorAll(".qj-tab").length===2'),"笔记本内新建失败");
  await main.run('window.dispatchEvent(new KeyboardEvent("keydown",{key:"n",ctrlKey:true}))');
  await until(()=>countNotes()===initial+2 && main.run('document.querySelectorAll(".qj-tab").length===3'),"Ctrl+N 新建失败");
  console.log("PASS 侧栏顶部无重复按钮，标签栏加号、笔记本内新建和 Ctrl+N 均可用");
  main.ws.close();
  process.exit(0);
}
assert.ok(existsSync(join(profile,'notes','inbox')));
assert.ok(!existsSync(join(process.env.APPDATA,'轻笺')));
await main.run('document.querySelector(".qj-onboarding-start")?.click()');
await delay(400);
if (process.env.QJ_TEST_EDITING === "1") {
  const {checkEditing}=await import("./check-editing.mjs");
  await checkEditing({main,until,connect,pages,capture,profile});
  main.ws.close();
  process.exit(0);
}
await main.run('document.querySelector(".qj-view-switch").click()');
await main.waitEl('.qj-fragment-btn-ghost');
await main.run('document.querySelector(".qj-fragment-btn-ghost").click()');
await main.waitEl('.qj-daily');
await main.run('document.querySelector(".qj-fragment-btn").click()');
const fragments=async()=>(await pages()).filter(p=>p.url.includes('fragment.html'));
const a=await connect(await until(async()=>(await fragments())[0],"fragment A"));
await a.waitEl('.ProseMirror');
console.log('RELAUNCH');
const b=await connect(await until(async()=>(await fragments()).find(p=>p.id!==a.id),"fragment B"));
await b.waitEl('.ProseMirror');
assert.equal((await fragments()).length,2);
console.log('PASS 两次启动共用进程，主窗口有两个碎片窗口');
const enter=async(view,text)=>{
  await view.run('document.querySelector(".ProseMirror").focus()');
  await view.call('Input.insertText',{text});
};
const both = async() => {
  const text = await main.run('document.querySelector(".qj-daily-content")?.innerText');
  return text?.includes("窗口甲") && text?.includes("窗口乙");
};
await Promise.all([enter(a,'窗口甲'),enter(b,'窗口乙')]);
await until(both,"主窗口未同步");
const dailyDir=join(profile,'daily');
const files=readdirSync(dailyDir).filter(s=>s.endsWith('.md'));
assert.equal(files.length,1);
const readDaily=()=>readFileSync(join(dailyDir,files[0]),'utf8');
assert.equal(readDaily().match(/ begin -->/g)?.length,2);
assert.ok(readDaily().includes("窗口甲") && readDaily().includes("窗口乙"));
console.log('PASS 同时输入后主窗口和磁盘均保留两份正文');
await a.call('Page.reload',{ignoreCache:true});
// 等待刷新后新建的文档，避免把旧页面误判为恢复成功。
await until(async () => {
  try { return await a.run('performance.getEntriesByType("navigation")[0].type==="reload"'); }
  catch { return false; }
}, "刷新超时");
await until(()=>a.run('document.querySelector(".ProseMirror")?.innerText.includes("窗口甲")'),"刷新恢复失败");
await a.run('const area=document.querySelector(".ProseMirror"); area.focus(); window.getSelection().selectAllChildren(area); window.getSelection().collapseToEnd()');
await a.call('Input.insertText',{text:"追加"});
await until(()=>main.run('document.querySelector(".qj-daily-content").innerText.includes("追加")'),"更新后未同步");
assert.ok(readDaily().includes("追加") && readDaily().includes("窗口甲") && readDaily().includes("窗口乙"));
assert.equal(readDaily().match(/ begin -->/g)?.length,2);
console.log("PASS 刷新后恢复原文，追加后未生成重复块");
async function capture(view, name) {
  if (!process.env.QJ_TEST_SCREENSHOTS) return;
  await delay(350);
  const shot = await view.call("Page.captureScreenshot", {format:"png"});
  writeFileSync(join(process.env.QJ_TEST_SCREENSHOTS, name+".png"), Buffer.from(shot.data,"base64"));
}
await main.run('document.querySelector(".qj-daily-back").click()');
await main.waitEl(".qj-sidebar-header .qj-logo");
assert.equal(await main.run(`!!document.querySelector('.qj-sidebar-header button[title*="新建笔记"]')`),false,"左上角仍有重复的新建笔记按钮");
await main.waitEl('.qj-tab-tool[title="新建笔记"]');
await main.run(`document.querySelector('.qj-tab-tool[title="新建笔记"]').click()`);
await main.waitEl(".qj-tab-pane .ProseMirror");
const sample = "天还没亮透，先听见了橹声。推开木窗，山谷里浮着一层很薄的雾，昨晚看不清的那条河，已经绕过竹林，流到窗下了。";
await enter(main, sample);
await main.waitEl(".qj-save-saved");
const noteDir=join(profile,"notes","inbox");
const noteFile=join(noteDir,readdirSync(noteDir).find(name=>name.endsWith(".md")));
const saved=readFileSync(noteFile,"utf8");
assert.equal(saved.trim(),sample);
const px=view=>view.run('getComputedStyle(document.querySelector(".ProseMirror")).fontSize');
assert.equal(await px(main),"18px");
assert.equal(await px(a),"16px");
// 生产构建中旧组件 CSS 若晚于共享外观加载，字号会缩小、按钮和边线也会回退。
const metric = (view, selector, property) => view.run('getComputedStyle(document.querySelector('+JSON.stringify(selector)+'))['+JSON.stringify(property)+']');
assert.equal(await metric(main, ".qj-tab", "fontSize"), "14px");
assert.equal(await metric(main, ".qj-main-sidebar", "borderRightWidth"), "0px");
assert.ok(parseFloat(await metric(main, ".qj-fragment-btn", "height"))>=32);
await capture(main,"竹青");
await capture(a,"碎片");
await main.run('document.querySelector(".qj-sidebar-icon-btn").click()');
const settings=await connect(await until(async()=>(await pages()).find(p=>p.url.includes('settings.html')),"settings"));
await settings.waitEl('input[min="85"]:not(:disabled)');
const click=selector=>settings.run('document.querySelector('+JSON.stringify(selector)+').click()');
await settings.waitEl('[data-preset="moye"]');
assert.equal(await settings.run('document.querySelectorAll("[data-preset]").length'),21);
await capture(settings,"外观设置");
await click('[data-preset="moye"]');
await settings.waitEl('html[data-style="focus"]');
assert.equal(await main.run('document.documentElement.dataset.style'),"paper");
await click('[data-preset="moye"] + .qj-fav');
for (const value of ["favorites","all","classic","compact","line","kai"]) {
  await click('[data-choice="'+value+'"]');
}
await settings.run(`(() => {
  for (const [key,value] of [["bodySize",20],["fragmentSize",17],["uiSize",15],["lineHeight",1.65]]) {
    const input=document.querySelector('[data-type="'+key+'"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,value);
    input.dispatchEvent(new Event("input",{bubbles:true}));
  }
})()`);
await click('.qj-scheme-save-btn');
await settings.waitEl('.qj-scheme-save-row input');
await settings.run(`(() => {
  const el=document.querySelector('.qj-scheme-save-row input');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,'新方案');
  el.dispatchEvent(new Event("input",{bubbles:true}));
})()`);
await click('.qj-scheme-save-row .qj-btn-primary');
await settings.waitEl('[data-preset="新方案"]');
await click('[data-preset="zhubamboo"]');
await click('[data-choice="paper"]');
await click('[data-preset="新方案"]');
await settings.waitEl('html[data-style="classic"]');
await click('.qj-settings-actions .qj-btn-primary');
for (const view of [main,a,b]) {
  await view.waitEl('html[data-style="classic"][data-edge="line"][data-density="compact"]');
  assert.equal(await px(view),view===main?"20px":"17px");
}
const active=JSON.parse(readFileSync(join(profile,"settings","themes","active.json"),"utf8"));
assert.equal(active.appearance.lineHeight,1.65);
assert.equal(active.appearance.bodyFont,"kai");
assert.equal(active.name,"新方案");
assert.equal(readFileSync(noteFile,"utf8"),saved);
console.log("PASS 主题草稿隔离、自定义方案还原、三窗口独立字号、正文无标题污染");
assert.equal(await metric(main, ".qj-tab", "fontSize"), "15px");
assert.equal(await metric(main, ".qj-main-sidebar", "borderRightWidth"), "1px");
await capture(main,"墨夜典藏");
await capture(a,"深色碎片");
await click('.qj-settings-nav button:last-child');
await settings.run(`(() => {
  for (const [min, value] of [[85, 120], [0.8, 1.3], [6, 20]]) {
    const input = document.querySelector('input[type=range][min="' + min + '"]');
    if (!input) throw Error("missing " + min);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", {bubbles:true}));
  }
})()`);
console.log("CLOSESETTINGS",Date.now());
for(const view of [main,a,b]) {
  await until(()=>view.run('document.documentElement.style.getPropertyValue("--qj-font-scale")==="1.2" && document.documentElement.style.getPropertyValue("--qj-line-scale")==="1.3"'),"设置同步");
}
const prefs=JSON.parse(readFileSync(join(profile,"settings","settings.json"),"utf8"));
assert.deepEqual(prefs.favoriteThemes,["moye"]);
assert.equal(prefs.uiFontScale,1.2);
assert.equal(prefs.lineSpacing,1.3);
assert.equal(prefs.bubbleWave.columnGap,20);
console.log("PASS 设置关窗前合并落盘，主窗口和两个碎片窗口同步");
for (const view of [main,a,b,settings]) view.ws.close();

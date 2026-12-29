"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const src = fs.readFileSync(require.resolve("../webos/fidelity/js/app.js"), "utf8");
const part = (a,b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));
for (const kind of ["resize","fallback"]) {
  test(kind + " ignores evicted and detached responses, but reloads on return", () => {
    const queue = [];
    const img = { _maxWidth:480, getAttribute:()=>"https://example.test/a.jpg", removeAttribute(){delete this.src;} };
    let connected = true;
    const ctx = { ROOMY:false, xFreshPosterUrl:x=>x, xImgProxyCache:{}, document:{body:{contains:()=>connected}}, P:(m,p,cb)=>queue.push(cb) };
    vm.runInNewContext(part("function releaseHiddenPosters(", "function lt(")+part("var BIG_IMAGE_PIXELS","function xLoadArt("),ctx);
    const load = () => kind==="resize" ? ctx.xLoadPoster(img) : ctx.xPosterProxyFallback(img,()=>assert.fail("stale fallback"));
    load();
    ctx.releaseHiddenPosters([{id:"screen-home",querySelectorAll:()=>[img]}],"search");
    load();
    assert.equal(queue.length,2);
    queue.shift()(null,{url:"old"}); assert.equal(img.src,undefined);
    connected=false;queue.shift()(null,{url:"detached"});assert.equal(img.src,undefined);
    connected=true;load();queue.shift()(null,{url:"fresh"});assert.equal(img.src,"fresh");
  });
}
test("hero stays idle while hidden and uses the poster loader when visible again", () => {
  const img={setAttribute(k,v){this[k]=v;},style:{},removeAttribute(){}};
  let bottom=180;
  const card={offsetWidth:0,getBoundingClientRect:()=>({top:bottom-180,bottom}),querySelector:s=>s===".bento-img"?img:null};
  const page={appendChild(){}};
  let tick, loads=0;
  const ctx={window:{innerHeight:720},document:{body:{contains:()=>true}},pa:{bigX:[],smallX:[]},ua:()=>card,va:()=>({querySelectorAll:()=>[]}),newBadge(){},setInterval:f=>{tick=f;},xLoadPoster:()=>loads++};
  vm.runInNewContext(part("function evictPoster(", "function lt(")+part("function unseenHeroRotation(", "function isNovelaItem("),ctx);
  ctx.fa(page,[{id:"one"}],{dots:2,pool:[{id:"two",poster:"two.jpg"},{id:"three",poster:"three.jpg"}]});
  tick();assert.equal(card._item,undefined);
  card.offsetWidth=240;tick();assert.equal(loads,1);assert.equal(img["data-poster-src"],card._item.poster);assert.equal(img.src,undefined);
  bottom=-20;tick();assert.equal(loads,1);
  bottom=180;tick();assert.equal(loads,2);
  card.offsetWidth=0;tick();assert.equal(loads,2);
});
test("hero keeps its current image until the next resized poster is ready", () => {
  const requests=[];
  let url="https://example.test/next.jpg";
  const img={src:"https://example.test/current.jpg",_maxWidth:480,_shrinking:"",getAttribute:()=>url};
  const ctx={ROOMY:false,xImgSmall:{},xImgBig:{},xFreshPosterUrl:x=>x,document:{body:{contains:()=>true}},P:(m,p,cb)=>requests.push(cb)};
  vm.runInNewContext(part("var BIG_IMAGE_PIXELS","function xLoadArt("),ctx);
  ctx.xLoadPoster(img);
  assert.equal(requests.length,1);
  assert.equal(img.src,"https://example.test/current.jpg");
  requests[0](null,{url:"http://127.0.0.1/next?w=480"});
  assert.equal(img.src,"http://127.0.0.1/next?w=480");
});
test("a resized poster already being prepared is requested only once", () => {
  const requests = [];
  const img = { _maxWidth: 480, getAttribute: () => "https://example.test/same.jpg" };
  const ctx = { ROOMY: false, xImgSmall: {}, xImgBig: {}, xFreshPosterUrl: x => x, document: { body: { contains: () => true } }, P: (m, p, cb) => requests.push(cb) };
  vm.runInNewContext(part("var BIG_IMAGE_PIXELS", "function xLoadArt("), ctx);
  ctx.xLoadPoster(img);
  ctx.xLoadPoster(img);
  assert.equal(requests.length, 1);
  requests[0](null, { url: "http://127.0.0.1/same?w=480" });
  assert.equal(img.src, "http://127.0.0.1/same?w=480");
});
test("hero rotation does not evict the current image before requesting its replacement", () => {
 const img={src:"old",style:{},setAttribute(k,v){this[k]=v;},removeAttribute(){delete this.src;}};
 const card={offsetWidth:240,getBoundingClientRect:()=>({top:0,bottom:180}),querySelector:()=>img};
 let tick;const ctx={window:{innerHeight:720},document:{body:{contains:()=>true}},pa:{bigX:[],smallX:[]},ua:()=>card,va:()=>({querySelectorAll:()=>[]}),newBadge(){},setInterval:f=>(tick=f),xLoadPoster(){}};
 vm.runInNewContext(part("function evictPoster(","function lt(")+part("function unseenHeroRotation(","function isNovelaItem("),ctx);
 ctx.fa({appendChild(){}},[{id:"one"}],{dots:2,pool:[{id:"two",poster:"two.jpg"},{id:"three",poster:"three.jpg"}]});
 tick();
 assert.equal(img.src,"old");
});

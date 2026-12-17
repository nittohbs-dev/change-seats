'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');

function readPlan(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const { theme, seed, cast, width, height, fps, beats } = raw;
  if (!['printer','flight','coffee','clock','wind'].includes(theme)) throw Error('Invalid theme');
  if (!Number.isSafeInteger(seed)) throw Error('An integer seed is required');
  if (![width,height,fps].every(Number.isInteger) || width*16 !== height*9 || width < 90 || width > 1440 || fps < 1 || fps > 60)
    throw Error('Expected a 9:16 viewport and valid frame rate');
  if (!Array.isArray(beats) || beats.length !== 7 || beats[0] !== 0 || !beats.every((b,i) =>
      Number.isFinite(b) && Math.abs(b*fps-Math.round(b*fps))<1e-4 &&
      (!i || (b-beats[i-1] >= .99 && b-beats[i-1] <= 6.01)))) throw Error('Expected six timed beats');
  if (!Array.isArray(cast) || cast.length < 1 || cast.length > 24) throw Error('Expected 1 to 24 cast members');
  const members = cast.map(({avatar,costume}) => {
    if (!['nukumo','momone','ren','shizuku','komugi'].includes(avatar) ||
        !['none','suit','ninja','chef'].includes(costume)) throw Error('Unrecognized avatar or costume');
    return {avatar,costume};
  });
  return {theme,seed,cast:members,width,height,fps,cuts:beats.map(t=>Math.round(t*fps))};
}

// No HTTP listener or network calls. Only the render code, office meshes and supplied
// Three.js modules are visible to this isolated tab. It never receives seat-holder data.
async function loadStage(page, web, three, plan) {
  const files = new Map();
  for (const name of ['stage.js','setup.js','props.js']) files.set('/'+name,path.join(__dirname,name));
  for (const name of ['office.glb','office-seats.json','office-avatar.js','office-laptop.js','office-ren.js','ren.glb'])
    files.set('/static/'+name,path.join(web,name));
  const addons = ['three.module.js','loaders/GLTFLoader.js','utils/BufferGeometryUtils.js',
    'utils/SkeletonUtils.js','libs/meshopt_decoder.module.js','environments/RoomEnvironment.js'];
  for (const rel of addons) files.set('/three/'+rel,path.join(three,path.basename(rel)));
  const html='<!doctype html><meta charset=utf-8><script type="importmap">{"imports":{"three":"/three/three.module.js","three/addons/":"/three/"}}</script>';
  await page.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if (u.origin!=='http://film.test') return route.abort();
    if (u.pathname==='/') return route.fulfill({body:html,contentType:'text/html'});
    const file=files.get(u.pathname);
    if (!file || !fs.existsSync(file)) return route.abort();
    return route.fulfill({path:file,...(file.endsWith('.js')?{contentType:'text/javascript'}:{})});
  });
  await page.goto('http://film.test/');
  await page.evaluate(async opts=>{
    const { start }=await import('/stage.js');
    window.draw=await start(opts);
  },plan);
}

async function render(args) {
  const {spec,out,web,three,sample} = parseArgs({args, options:{
    spec:{type:'string'},out:{type:'string'},web:{type:'string'},three:{type:'string'},sample:{type:'boolean'}
  }}).values;
  if (![spec,out,web,three].every(s=>typeof s==='string'&&path.isAbsolute(s)))
    throw Error('Usage: node render.cjs --spec <file> --out <empty dir> --web <app web dir> --three <Three.js dir> [--sample] (absolute paths)');
  const plan=readPlan(spec);
  fs.mkdirSync(out,{recursive:true});
  if (fs.readdirSync(out).length) throw Error('Output directory must be empty');
  const frames=sample ? plan.cuts.slice(1).map((end,i)=>Math.round((plan.cuts[i]+end)/2)) :
    Array.from({length:plan.cuts[6]},(_,i)=>i);
  const {chromium}=require('playwright');
  const browser=await chromium.launch({channel:'msedge',headless:true,
    args:['--disable-background-networking','--enable-gpu','--enable-unsafe-swiftshader']});
  try {
    const page=await browser.newPage({viewport:{width:plan.width,height:plan.height},offline:true,serviceWorkers:'block'});
    await loadStage(page,web,three,plan);
    for (const i of frames) {
      const encoded=await page.evaluate(n=>window.draw(n),i);
      if (!encoded || encoded.length < 512) throw Error('Empty frame '+i);
      fs.writeFileSync(path.join(out,String(i).padStart(4,'0')+'.jpg'),Buffer.from(encoded,'base64'),{flag:'wx'});
    }
    console.log(JSON.stringify({frames:frames.length,width:plan.width,height:plan.height}));
  } finally {
    await browser.close();
  }
}
module.exports={readPlan,render};
if (require.main===module) render(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});

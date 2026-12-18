'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');

// The director is an untrusted source of numbers and swatches only. Keep the
// validation here too: a local preview may bypass the production runner.
function validateScene(scene) {
  function check(condition, what) {
    if (!condition) throw Error('Invalid 3D scene: ' + what);
  }
  function record(value, fields) {
    check(value && typeof value==='object' && !Array.isArray(value) &&
      fields.every(k=>Object.hasOwn(value,k)) && Object.keys(value).length===fields.length,
    'expected fields '+fields.join(', '));
  }
  function list(arr,min,max=min) {
    check(Array.isArray(arr) && arr.length>=min && arr.length<=max, 'array length '+min+'..'+max);
  }
  function number(n,lo,hi) {
    check(Number.isFinite(n) && n>=lo && n<=hi, 'number outside '+lo+'..'+hi);
  }
  function vector(values,min,max) {
    list(values,3);
    values.forEach((n,i)=>number(n,Array.isArray(min)?min[i]:min,Array.isArray(max)?max[i]:max));
  }
  function color(s) {
    check(typeof s==='string' && /^#[0-9a-fA-F]{6}$/.test(s), 'expected a hex color');
  }
  record(scene,['sky','floor','air','objects','shots']);
  list(scene.sky,2);scene.sky.forEach(color);color(scene.floor);
  check(['stars','clouds','sparkles','snow','clear'].includes(scene.air),'air');
  list(scene.objects,1,6);
  let total=0;
  for(const object of scene.objects) {
    record(object,['parts']);list(object.parts,1,14);
    total+=object.parts.length;
    for(const part of object.parts) {
      record(part,['shape','color','size','at','rot']);
      check(['box','sphere','cylinder','cone','torus','capsule','icosahedron'].includes(part.shape),'shape');
      color(part.color);vector(part.size,.01,6);vector(part.at,-10,10);vector(part.rot,-720,720);
    }
  }
  check(total<=42,'more than 42 parts');
  list(scene.shots,4);
  for(const shot of scene.shots) {
    record(shot,['camera','endCamera','target','pose','moves']);
    for (const position of [shot.camera,shot.endCamera]) vector(position,[-4,.4,3],[4,5,8]);
    vector(shot.target,[-1.3,.5,-1],[1.3,2.5,1]);
    check(['run','jump','reach','surprise','wave','balance','point','look'].includes(shot.pose),'pose');
    list(shot.moves,1,5);
    let count=0;
    for (const move of shot.moves) {
      record(move,['obj','from','to','scale','spin','motion','copies']);
      check(Number.isInteger(move.obj) && Number.isInteger(move.copies),'object index or copy count');
      number(move.obj,0,scene.objects.length-1);number(move.copies,1,12);
      vector(move.from,-10,10);vector(move.to,-10,10);vector(move.spin,-720,720);
      list(move.scale,2);move.scale.forEach(n=>number(n,.03,5));
      check(['linear','bounce','float','arc','orbit','pulse'].includes(move.motion),'motion');
      count+=scene.objects[move.obj].parts.length*move.copies;
    }
    check(count<=120,'more than 120 parts in a shot');
  }
  return scene;
}

function readPlan(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const { scene, seed, cast, width, height, fps, beats } = raw;
  validateScene(scene);
  if (!Number.isSafeInteger(seed)) throw Error('An integer seed is required');
  if (![width,height,fps].every(Number.isInteger) || width*16 !== height*9 || width < 90 || width > 1440 || fps < 1 || fps > 60)
    throw Error('Expected a 9:16 viewport and valid frame rate');
  if (!Array.isArray(beats) || beats.length !== 7 || beats[0] !== 0 || !beats.every((b,i) =>
      Number.isFinite(b) && Math.abs(b*fps-Math.round(b*fps))<1e-4 &&
      (!i || (b-beats[i-1] >= .99 && b-beats[i-1] <= 6.01)))) throw Error('Expected six timed beats');
  if (!Array.isArray(cast) || cast.length < 1 || cast.length > 24) throw Error('Expected 1 to 24 cast members');
  const members = cast.map(({avatar,costume}) => {
    if (!['nukumo','momone','ren','shizuku','komugi','marin'].includes(avatar) ||
        !['none','suit','ninja','chef'].includes(costume)) throw Error('Unrecognized avatar or costume');
    return {avatar,costume};
  });
  return {scene,seed,cast:members,width,height,fps,cuts:beats.map(t=>Math.round(t*fps))};
}

// No HTTP listener or network calls. Only the render code, office meshes and supplied
// Three.js modules are visible to this isolated tab. It never receives seat-holder data.
async function loadStage(page, web, three, plan) {
  const files = new Map();
  for (const name of ['stage.js','setup.js','props.js']) files.set('/'+name,path.join(__dirname,name));
  for (const name of ['office.glb','office-seats.json','office-avatar.js','office-laptop.js','office-ren.js','ren.glb','marin.glb'])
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
module.exports={readPlan,render,validateScene};
if (require.main===module) render(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});

import * as T from 'three';
import {sin,cos,PI,tau,unit,ease,arc,mat,solid,group,mesh,box,ball,tube,ring} from './setup.js';

// A different art direction per episode. All model surfaces are generated locally.
const colors=[
  [0x195174,0x27bcb2,0xffc037,0xf66465,0xfff4df],
  [0x362569,0x9d6ad8,0xff9967,0x36ded2,0xffe6a4],
  [0xa62b50,0xfd8864,0xffdd6c,0x6af5ea,0xffebd3],
  [0x164192,0x559cdd,0xff6bad,0x67f1fb,0xffef9e],
  [0x205857,0x78cba7,0xfa744a,0xffe85b,0xe6fffe]
];
export function palette(seed,theme) {
  // The series uses one-based seeds. Rotate a theme through all five palettes,
  // including when subsequent episodes of this theme are five slots apart.
  const cycle=Math.floor((seed-1)/5);
  const offset=['printer','clock','flight','coffee','wind'].indexOf(theme);
  const i=((cycle+offset)%5+5)%5;
  let state=seed>>>0;
  function rnd(){
    state=(Math.imul(1664525,state)+1013904223)>>>0;
    return state/4294967296;
  }
  const [dark,mid,hot,cool,pale]=colors[i];
  return {dark,mid,hot,cool,pale,rnd,i,cycle,sign:(seed&1)?1:-1};
}
function panel(p,m,x,y,z,w,h,d,r) {
  const s=new T.Shape(),a=w/2,b=h/2;
  s.moveTo(-a+r,-b); s.lineTo(a-r,-b);s.quadraticCurveTo(a,-b,a,-b+r);
  s.lineTo(a,b-r);s.quadraticCurveTo(a,b,a-r,b);
  s.lineTo(-a+r,b);s.quadraticCurveTo(-a,b,-a,b-r);
  s.lineTo(-a,-b+r);s.quadraticCurveTo(-a,-b,-a+r,-b);
  const bevel=Math.min(.009,d*.19);
  return mesh(p,new T.ExtrudeGeometry(s,{depth:d,bevelSize:bevel,bevelThickness:bevel,bevelSegments:3,curveSegments:7}),m,x,y,z-d/2);
}
function emblem(p,y,z,m) {
  for (const side of [-1,1]) {
    const leaf=ball(p,m,side*.041,y,z,.05);
    leaf.scale.set(1.1,.57,.12);leaf.rotation.z=side*.5;
  }
  box(p,m,0,y-.061,z,.013,.065,.007);
}
function spark(p,m) {
  const s=mesh(p,new T.OctahedronGeometry(.05),m);
  s.scale.set(.6,1.6,.6);
  return s;
}
export function studio(scene,pal,theme) {
  const {dark,mid,hot,cool,pale,rnd,i}=pal;
  const root=group(scene);
  const bg=new T.ShaderMaterial({
    uniforms:{hi:{value:new T.Color(dark)},lo:{value:new T.Color(mid)},night:{value:0}},
    vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`
      varying vec2 v; uniform vec3 hi,lo; uniform float night;
      void main(){
        float t=1.-smoothstep(.02,.335,length((v-vec2(.5,.461))*vec2(1.22,.88)));
        vec3 color=mix(hi,lo,t);
        vec3 deep=mix(vec3(.01,.008,.054),hi*.49,t);
        gl_FragColor=vec4(mix(color,deep,night),1.);
        #include <colorspace_fragment>
      }`
  });
  mesh(root,new T.PlaneGeometry(19,20),bg,0,1.35,-4).castShadow=false;
  const floor=group(root);
  const base=tube(floor,mat(dark),0,-.137,0,1.47,.22);
  base.receiveShadow=true;
  tube(floor,mat(mid),0,-.02,0,1.45,.04).receiveShadow=true;
  ring(floor,solid(hot),0,-.021,0,1.45,.016).rotation.x=PI/2;
  const halo=group(root,0,1.32,-2.4);
  const m1=solid(pale),m2=solid(hot),m3=solid(cool);
  const rings=[];
  for (let j=0;j<3;j++) {
    const length=PI*(.65+.54*rnd());
    const shape=new T.TorusGeometry(1.03+j*.205,j===1?.023:.009,8,[120,6,3,120,9][i],length);
    const hoop=mesh(halo,shape,[m2,m3,m1][j]);
    hoop.castShadow=false;
    rings.push(hoop);
  }
  const dots=[];
  for (let j=0;j<57;j++) {
    const m=[m1,m2,m3][j%3];
    const shape=j%3===0?spark(root,m):j%3===1?ring(root,m,0,0,0,.04,.009):ball(root,m,0,0,0,.022);
    shape.castShadow=false;
    dots.push({shape,x:(rnd()-.5)*4.2,phase:rnd(),speed:.7+.63*rnd(),z:-3.36+rnd()*2});
  }
  const clouds=[];
  for (let j=0;j<5;j++) {
    const cloud=group(root);
    for (const [x,y,r] of [[-.22,0,.15],[0,.1,.23],[.25,0,.17],[.04,-.04,.21]])
      ball(cloud,mat(0xfafaff),x,y,0,r).scale.z=.72;
    cloud.scale.setScalar(.87+.7*rnd());clouds.push(cloud);
  }
  const planet=group(root);
  ball(planet,mat(cool),0,0,0,.235);
  ring(planet,mat(hot),0,0,0,.326,.038).rotation.set(1.24,.26,-.15);
  planet.position.set(.82,2.02,-1.18);
  function animate(t,b,v) {
    const flight=theme==='flight';
    const night=flight ? ease(b+v,2.45,3.18) : .16*ease(b+v,2,4);
    bg.uniforms.night.value=night;
    halo.visible= !flight || b===1;
    halo.scale.setScalar(.97+.058*sin(2.7*t+i));
    rings.forEach((r,j)=>r.rotation.z=i*1.79+j*2.55+t*(j%2?-.67:.74));
    floor.visible=!flight||b===1;
    if(flight)floor.position.y=-2.3*ease(v,.45,1);
    dots.forEach(({shape,x,phase,speed,z},j)=>{
      const pace=flight?-.29:.088;
      const u=(phase+2+t*pace*speed+20)%1;
      const dx=theme==='wind'? ((phase+2+t*.22*speed)%1-.5)*4.8 : x+.12*sin(t*1.46+j);
      shape.position.set(dx,flight?u*5.4-1.62:theme==='wind'?x+1.5:u*4.6-.95,z);
      shape.rotation.z=t*speed;
      shape.scale.setScalar(.75+.4*sin(2.62*t+j));
      if(flight||theme==='wind')shape.scale.y*=1.84;
      if(theme==='wind')shape.rotation.z+=1.53;
    });
    clouds.forEach((o,j)=>{
      o.visible=flight && night<.95;
      o.position.set((j%2?-1:1)*(.79+.16*sin(j+t)),3.6-((j*.23+.31*t)%1)*5.8-night*3.9,-.65-.3*j);
    });
    planet.visible=flight && night>.01;planet.scale.setScalar(night);planet.rotation.z=.36+.14*sin(t);
  }
  return {root,animate};
}

function printer(p,pal) {
  const white=mat(0xeef2f6),inside=mat(0x293044),edge=mat(pal.hot);
  panel(p,white,0,.235,0,.83,.41,.51,.062);
  panel(p,inside,0,.18,.264,.66,.125,.015,.032);
  panel(p,inside,0,.486,0,.81,.068,.514,.026);
  panel(p,white,0,.54,0,.82,.052,.53,.026);
  panel(p,edge,-.17,.364,.26,.267,.059,.016,.019);
  for (let i=0;i<3;i++)ball(p,mat([0x55cd8d,0xffbd4f,0xed6641][i]),.17+.072*i,.364,.267,.024);
  box(p,inside,0,.129,.355,.57,.032,.20);
  box(p,white,0,.17,.363,.464,.017,.255);
  box(p,mat(pal.cool),0,.182,.408,.275,.003,.015);
  for (let i=0;i<5;i++)box(p,inside,-.38+i*.016,.286,.26,.006,.072,.013);
}
function flight(p,pal) {
  const white=mat(0xf7fbff),edge=mat(0xb4d2e7),yellow=mat(0xffcd28);
  for(let j=0;j<18;j++) {
    const page=box(p,j%3?white:edge,sin(j)*.015,j*.012+.006,sin(j*3.1)*.013,.72,.012,1.02);
    page.rotation.y=sin(j*1.25)*.036;page.receiveShadow=true;
  }
  box(p,yellow,.224,.223,-.365,.137,.013,.157).rotation.y=-.16;
  for(let i=0;i<4;i++)box(p,edge,-.089,.22,-.41+i*.038,.341,.004,.011);
}
function coffee(p,pal) {
  const glaze=mat(pal.pale,.23),rim=mat(pal.hot,.32);
  tube(p,glaze,0,.201,0,.236,.389,.18);
  ring(p,rim,0,.397,0,.237,.018).rotation.x=PI/2;
  tube(p,new T.MeshLambertMaterial({color:0x532118}),0,.399,0,.228,.009);
  ring(p,mat(0xbf7849,.76),0,.403,0,.209,.011).rotation.x=PI/2;
  for(let j=0;j<11;j++) {
    const a=2.2+j*.092;
    ball(p,mat(0xe2ab77,.8),.176*cos(a),.405,.176*sin(a),.006+.006*Math.abs(sin(j*3))).scale.y=.5;
  }
  const handle=ring(p,rim,.25,.224,0,.119,.033);
  handle.scale.x=.91;
  tube(p,rim,0,.032,0,.192,.058);
  const badge=group(p,0,.208,.21);badge.rotation.x=-.14;
  emblem(badge,0,0,mat(pal.dark));
  const steam=Array.from({length:8},(_,i)=>{
    const m=new T.MeshBasicMaterial({color:0xfff4ff,transparent:true,depthWrite:false,opacity:.26});
    const w=ball(p,m,0,0,0,.039);w.castShadow=false;return w;
  });
  return t=>steam.forEach((o,i)=>{
    const v=(t*.61+i/8)%1;
    o.position.set((i%2?-.085:.075)+.032*sin(7*v+i),.41+.38*v,.03*cos(t+i));
    o.scale.setScalar(.58+1.36*v);o.material.opacity=.38*arc(v);
  });
}
function clock(p,pal) {
  const brass=mat(pal.hot,.31,.2),face=mat(0xffffed),dark=mat(0x27314d);
  const dial=group(p,0,.39,0);
  tube(dial,brass,0,0,0,.353,.118).rotation.x=PI/2;
  tube(dial,face,0,0,.066,.318,.028).rotation.x=PI/2;
  ring(dial,brass,0,0,.079,.331,.024);
  for(let j=0;j<12;j++) {
    const angle=tau*j/12;
    box(dial,dark,sin(angle)*.263,cos(angle)*.263,.085,.018,j%3?.033:.057,.011).rotation.z=-angle;
  }
  for(const s of [-1,1]){
    tube(dial,dark,s*.18,-.31,0,.019,.153).rotation.z=s*.41;
    const bell=mesh(dial,new T.SphereGeometry(.121,20,10,0,tau,0,PI/2),brass,s*.239,.275,0);
    bell.rotation.z=-s*.60;
  }
  const h=group(dial),m=group(dial);
  box(h,dark,0,.065,.104,.033,.17,.016);
  box(m,mat(0xe02f47),0,.087,.124,.019,.256,.016);
  ball(dial,dark,0,0,.134,.026);
  return (t,rate)=>{h.rotation.z=-.81-rate*.25;m.rotation.z=-rate;};
}
function wind(p,pal) {
  const body=mat(0x354573,.33,.23),trim=mat(0xabb7cb,.28,.46);
  box(p,trim,0,.033,0,.78,.039,.475);
  box(p,body,0,.055,-.035,.673,.017,.244);
  box(p,body,0,.055,.15,.218,.014,.105);
  for(let i=0;i<4;i++)for(let j=0;j<11;j++)box(p,trim,-.29+j*.058,.068,-.12+i*.053,.046,.008,.036);
  const lid=group(p,0,.048,-.217);
  panel(lid,body,0,.238,0,.785,.485,.028,.029);
  panel(lid,solid(0x82e9f6),0,.238,.016,.721,.418,.016,.021);
  const rotor=group(lid,0,.238,.049),blue=mat(0x344975);
  ring(rotor,blue,0,0,0,.155,.009);
  ball(rotor,blue,0,0,.014,.032);
  for(let i=0;i<4;i++) {
    const a=i*PI/2;
    const fin=ball(rotor,blue,.079*sin(a),.079*cos(a),0,.069);
    fin.scale.set(.49,1,.18);fin.rotation.z=.4-a;
  }
  return (t,rate)=>{lid.rotation.x=-.29-.07*sin(5*t);rotor.rotation.z=-rate;};
}

const factory={printer,flight,coffee,clock,wind};
export function props(scene,theme,pal) {
  const main=group(scene),tick=factory[theme](main,pal)||(()=>{});
  const desk=group(scene);
  box(desk,mat(0xdf9b5e),0,.607,0,1.17,.081,.58).receiveShadow=true;
  for(const x of [-.49,.49])for(const z of [-.231,.231])box(desk,mat(0x333548),x,.291,z,.059,.588,.059);
  const particles=group(scene),items=[];
  const pages=[0xf7f9fc,0xddf1fe,pal.cool,pal.hot].map(c=>mat(c));
  const total=theme==='clock'?10:theme==='coffee'?24:42;
  for(let i=0;i<total;i++){
    let o,spin;
    if(theme==='clock') {
      o=group(particles);spin=clock(o,pal);
    } else if(theme==='coffee') {
      o=group(particles);
      const bean=ball(o,mat(i%2?0x632d21:0x954a2f),0,0,0,.071);
      bean.scale.set(.72,1.25,.51);bean.rotation.z=.41;
      box(o,mat(0x53261e),0,0,.034,.007,.118,.006).rotation.z=.41;
    } else {
      const m=pages[i%9===2?3:i%8===0?2:i%2];
      o=box(particles,m,0,0,0,.244,.005,.347);
      if(i%4===0)box(o,pages[2],0,.003,-.08,.138,.002,.024);
    }
    const {rnd}=pal;
    items.push({o,spin,i,r:rnd(),s:rnd(),d:rnd(),phase:rnd()});
  }
  return {main,desk,particles,items,tick};
}

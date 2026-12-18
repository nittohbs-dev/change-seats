import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {buildAvatar, createAvatarPool} from '/static/office-avatar.js';
import {createLaptops} from '/static/office-laptop.js';
import {createModel, isModel} from '/static/office-ren.js';

export const {sin,cos,PI}=Math;
export const tau=PI*2;
export const unit=x=>Math.min(1,Math.max(0,x));
export function ease(x,a=0,b=1) { const t=unit((x-a)/(b-a)); return t*t*(3-2*t); }
export const arc=t=>4*unit(t)*(1-unit(t));
export const mat=(color,roughness=.47,metalness=0)=>new T.MeshStandardMaterial({color,roughness,metalness});
export const solid=color=>new T.MeshBasicMaterial({color});
export function group(parent,x=0,y=0,z=0) {
  const root=new T.Group();root.position.set(x,y,z);parent.add(root);return root;
}
export function mesh(parent,geometry,material,x=0,y=0,z=0) {
  const o=new T.Mesh(geometry,material);
  o.position.set(x,y,z);o.castShadow=true;parent.add(o);return o;
}
export const box=(parent,m,x,y,z,w,h,d)=>mesh(parent,new T.BoxGeometry(w,h,d),m,x,y,z);
export const ball=(parent,m,x,y,z,r)=>mesh(parent,new T.SphereGeometry(r,24,16),m,x,y,z);
export const tube=(parent,m,x,y,z,r,h,r2=r)=>mesh(parent,new T.CylinderGeometry(r,r2,h,48),m,x,y,z);
export const ring=(parent,m,x,y,z,r,w)=>mesh(parent,new T.TorusGeometry(r,w,12,64),m,x,y,z);

export async function actor(parent,c) {
  const f=isModel(c.avatar)?await createModel(T,1,c.avatar):buildAvatar(T,1,c.costume,c.avatar);
  parent.add(f.root);
  if (c.avatar==='nukumo') {
    for (const leg of [f.L,f.R]) mesh(leg.knee,new T.CapsuleGeometry(.024,.048,6,12),f.torso.material,0,-.454,0);
    for (const arm of [f.armL,f.armR]) ball(arm,f.torso.material,0,0,0,.039);
  }
  // Smooth the lead actors' outlines for the extreme close-up, leaving the office crowd pooled.
  f.root.traverse(o=>{
    if (o.geometry?.type==='SphereGeometry') {
      const {radius}=o.geometry.parameters;
      o.geometry=new T.SphereGeometry(radius,32,24);
    }
  });
  f.act=({x=0,y=0,z=0,yaw=0,roll=0,tilt=0,nod=0,turn=0,blink=false,
          run=0,crouch=0,open=.08,wave=0,reach=0,hop=0})=>{
    f.root.position.set(x,y,z);f.root.rotation.set(0,yaw,roll,'YXZ');
    f.pelvis.position.y=.926-.17*crouch;
    f.torso.rotation.set(nod,turn,tilt);
    f.armL.rotation.set(-reach+run*.63,0,-open);
    f.armR.rotation.set(-reach-run*.63,0,open+wave);
    f.L.thigh.rotation.x=-.57*run-.65*crouch-.32*hop;
    f.R.thigh.rotation.x=.57*run-.65*crouch+.12*hop;
    f.L.knee.rotation.x=.69*Math.max(-run,0)+1.32*crouch+.41*hop;
    f.R.knee.rotation.x=.69*Math.max(run,0)+1.32*crouch+.28*hop;
    f.lids.visible=!!blink;
    if (f.sync) {
      f.pelvis.rotation.z=tilt*.4;
      f.pelvis.rotation.y=turn*.65;
      f.sync();
    } else {
      f.eyes.visible=!blink;
      for (const [arm,side] of [[f.armL,-1],[f.armR,1]])
        arm.position.set(side*.24,.45,0).applyEuler(f.torso.rotation);
    }
  };
  return f;
}

const COLORS={chair:0x4b5563,lounge_chair:0x8a95a5,table:0xf4efe6,side_table:0xe2d3bd,
  sofa:0x9db4c4,copier:0xe7e9ec,wall:0xfbf8f2,floor:0xeee4d6,treadmill:0x5b6573};
export async function office(parent,extras) {
  const room=group(parent);
  const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const [{scene:model},data]=await Promise.all([
    loader.loadAsync('/static/office.glb'),fetch('/static/office-seats.json').then(r=>r.json())
  ]);
  model.traverse(o=>{
    if(!o.isMesh)return;
    if(o.material.transmission>0)Object.assign(o.material,{transmission:0,transparent:true,opacity:.1,depthWrite:false,forceSinglePass:true});
    o.castShadow=o.receiveShadow=true;
    if(/^mat_/.test(o.name)||/^mat_/.test(o.parent?.name))return;
    const type=Object.keys(COLORS).find(k=>o.name.startsWith(k))||'wall';
    o.material=mat(COLORS[type],.75,type==='chair'?.15:0);
  });
  const floor=model.getObjectByName('floor')||model.getObjectByName('mat_floor');
  if(floor)floor.traverse(o=>o.castShadow=false);
  const first=data.seats[0],k=(first.z-first.floor)/.45;
  model.position.y=-(floor?new T.Box3().setFromObject(floor).max.y:first.floor);
  room.add(model);
  const seats=new Map(data.seats.map(s=>[s.id,{...s,pos:new T.Vector3(s.x,s.z-s.floor,-s.y)}]));
  const laptops=createLaptops(model,seats,k);
  const pool=createAvatarPool(T,k,room,24);
  const seated=[];
  // Front seats first so the supporting cast is visible even on a quiet day.
  const order=[7,1,4,8,2,5,9,10,3,6,11,12,23,22,24,19,20,21,13,14,15,16,17,18];
  for (const [i,c] of extras.entries()) {
    const id=order[i],s=seats.get(id),hip=s.pos.y+.07*k;
    const f=isModel(c.avatar)?await createModel(T,k,c.avatar):pool.make(c.costume,c.avatar);
    // Pool matrices are in model-local units. Only the skinned mesh needs the room transform here.
    if (f.sync) room.add(f.root);
    f.root.position.set(s.x,0,-s.y);f.root.rotation.y=s.rot;
    f.pelvis.position.y=hip;f.torso.position.z=-.05*k;
    const knee=Math.abs(hip-.52*k)<.1*k?PI/2:
      Math.acos(T.MathUtils.clamp((.62**2+(hip/k)**2-.42**2-.46**2)/(2*.42*.46),-1,1));
    for (const leg of [f.L,f.R]) {
      leg.thigh.rotation.x=-Math.atan2(.62*k,hip)-knee/2;
      leg.thigh.position.z=.05*k;leg.knee.rotation.x=knee;
    }
    const laptop=laptops.make(id);
    if(laptop)room.add(laptop);
    f.typing=laptops.arms(id,hip);seated.push(f);
  }
  room.scale.setScalar(1/k);
  const ceiling=group(room);
  const top=mesh(ceiling,new T.PlaneGeometry(54,70),mat(0xe1dcd6),17,17,-7);
  top.rotation.x=PI/2;
  const light=solid(0xfff9eb),trim=mat(0x768297);
  for(let z=-25;z<28;z+=7.4){
    for(let x=10;x<44;x+=14){
      box(ceiling,trim,x,16.91,z+3,8.2,.1,1.1);
      box(ceiling,light,x,16.84,z+3,8,.08,.96);
    }
  }
  const panel=box(ceiling,mat(0xf3ebe0),34,14.1,-7,1,5.9,70);
  ceiling.traverse(o=>o.castShadow=false);
  return {room,animate(t,cam){
    ceiling.visible=cam.position.y<6;
    panel.position.y=14.1-5.6*ease(cam.position.y,2.9,6);
    for(const o of ceiling.children)if(o!==panel&&o!==top)o.visible=cam.position.y<2.77;
    for (const [i,f] of seated.entries()) {
      const a=f.typing,wave=sin(t*9+i)*.05;
      f.armL.rotation.set((a?.aL??-.9)+wave,0,a?.bL||0);
      f.armR.rotation.set((a?.aR??-.9)-wave,0,a?.bR||0);
      f.torso.rotation.x=.05+.03*sin(3*t+i);f.sync?.();f.root.updateMatrixWorld();
    }
    pool.sync(seated.filter(f=>!f.sync));
  }};
}

export function cameraKit(spec) {
  const {width,height}=spec;
  const renderer=new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
  renderer.setSize(width,height,false);
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(55,width/height,.025,100);
  const pmrem=new T.PMREMGenerator(renderer);
  scene.environment=pmrem.fromScene(new RoomEnvironment(),.04).texture;pmrem.dispose();
  scene.environmentIntensity=.44;scene.background=new T.Color(0xd7e4ed);
  const sun=new T.DirectionalLight(0xffead2,1.9),rim=new T.DirectionalLight(0xadddff,1.25);
  const hemi=new T.HemisphereLight(0xfafaff,0xe8c6d6,1.14);
  scene.add(hemi,sun,sun.target,rim);
  const skyline=spec.scene.sky.map(c=>new T.Color(c));
  const keyTint=skyline[1].clone().lerp(new T.Color(0xffeedf),.84);
  const rimTint=skyline[0].clone().lerp(new T.Color(0xc2dcff),.55);
  const groundTint=new T.Color(spec.scene.floor).lerp(new T.Color(0xe8c6d6),.70);
  const haze=new T.Fog(skyline[1],8,24);
  sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);
  Object.assign(sun.shadow.camera,{left:-8,right:8,bottom:-8,top:8,near:.04,far:42});
  sun.shadow.camera.updateProjectionMatrix();sun.shadow.normalBias=.006;sun.shadow.bias=-.00012;
  const rt=new T.WebGLRenderTarget(width,height,{samples:4,depthTexture:new T.DepthTexture(width,height)});
  rt.texture.colorSpace=T.SRGBColorSpace;
  const uniforms={rgb:{value:rt.texture},depth:{value:rt.depthTexture},focus:{value:2},blur:{value:0},rush:{value:0}};
  const post=new T.Scene(),ortho=new T.OrthographicCamera(-1,1,1,-1,0,1);
  post.add(new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({uniforms,
    vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:`
    varying vec2 v;
    uniform sampler2D rgb,depth;
    uniform float focus,blur,rush;
    float dist(vec2 uv){return 2.5/(100.-texture2D(depth,uv).r*99.975);}
    void main(){
      vec3 c=texture2D(rgb,v).rgb;
      float d=dist(v),radius=blur*smoothstep(.12,.92,abs(1.-focus/max(.05,d)));
      if(radius>.00016||rush>.0003){
        vec2 z=vec2(1.,0.);
        float n=1.;
        for(int i=1;i<=28;i++){
          float k=float(i)/28.;
          vec2 uv=v+z*radius*sqrt(k)*vec2(1.,.5625)-rush*(v-.5)*k;
          float w=smoothstep(d*.23,d*.85,dist(uv));
          c+=texture2D(rgb,uv).rgb*w;n+=w;
          z=mat2(-.7374,.6755,-.6755,-.7374)*z;
        }
        c/=n;
      }
      c=mix(vec3(dot(c,vec3(.299,.587,.114))),c,1.09)+vec3(.005,.003,.009);
      c*=1.-.33*pow(2.*dot(v-.5,v-.5),1.7);
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
    }`
  })));
  function frame(inside,focus,blur,rush) {
    if(renderer.getContext().isContextLost())throw Error('WebGL context lost');
    scene.fog=inside?null:haze;
    if(inside) {
      sun.color.set(0xffead2);rim.color.set(0xadddff);hemi.groundColor.set(0xe8c6d6);
      sun.position.set(-7,15,-6);
    } else {
      sun.color.copy(keyTint);rim.color.copy(rimTint);hemi.groundColor.copy(groundTint);
      sun.position.set(-6,10,6);
    }
    rim.position.set(...(inside?[10,4,6]:[5,5,-4]));
    uniforms.focus.value=focus;uniforms.blur.value=blur;uniforms.rush.value=rush;
    renderer.setRenderTarget(rt);renderer.render(scene,camera);
    renderer.setRenderTarget(null);renderer.render(post,ortho);
    return renderer.domElement.toDataURL('image/jpeg',.955).split(',')[1];
  }
  return {scene,camera,frame};
}

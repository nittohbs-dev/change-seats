import * as T from 'three';
import {sin,cos,PI,tau,unit,ease,arc,mat,group,mesh,ball} from './setup.js';

const {lerp,degToRad,smoothstep}=T.MathUtils;
const V=(...args)=>new T.Vector3(...args);
const Y=V(0,1,0);

export function randomSource(seed) {
  let state=seed>>>0;
  return () => {
    state=(Math.imul(1664525,state)+1013904223)>>>0;
    return state/4294967296;
  };
}

// Round the edges in object space. This keeps bevel widths consistent on
// long thin parts and allows one draw call for each box in a compound model.
function roundBox(w,h,d) {
  const geo=new T.BoxGeometry(1,1,1,5,5,5);
  const {position,normal}=geo.attributes;
  const r=Math.min(.113*Math.min(w,h,d),.062*Math.max(w,h,d));
  const n=V();
  for(let i=0;i<position.count;i++) {
    n.fromBufferAttribute(position,i).normalize();
    const x=Math.sign(n.x)*(w*.5-r)+n.x*r;
    const y=Math.sign(n.y)*(h*.5-r)+n.y*r;
    const z=Math.sign(n.z)*(d*.5-r)+n.z*r;
    position.setXYZ(i,x,y,z);normal.setXYZ(i,n.x,n.y,n.z);
  }
  return geo;
}

function primitive({shape,size}) {
  const [w,h,d]=size;
  // All parts fill their specified local bounding box. Cones, cylinders and
  // capsules stand on the Y axis. A torus faces the camera along +Z.
  switch(shape) {
    case 'box': return roundBox(w,h,d);
    case 'sphere': return new T.SphereGeometry(.5,40,28).scale(w,h,d);
    case 'cone': return new T.ConeGeometry(.5,1,48).scale(w,h,d);
    case 'cylinder': {
      const profile=[[0,-.5],[.476,-.5],[.494,-.494],[.5,-.48],[.5,.48],
        [.494,.494],[.476,.5],[0,.5]].map(([r,y])=>new T.Vector2(r,y));
      return new T.LatheGeometry(profile,48).scale(w,h,d);
    }
    case 'torus': {
      const r=T.MathUtils.clamp(d/Math.max(.01,w+h),.035,.17);
      return new T.TorusGeometry(.5-r,r,18,60).scale(w,h,d/(2*r));
    }
    case 'capsule': {
      const r=T.MathUtils.clamp(.5*Math.min(w,d)/h,.05,.46);
      return new T.CapsuleGeometry(r,1-2*r,8,28).scale(w/(2*r),h,d/(2*r));
    }
    case 'icosahedron': return new T.IcosahedronGeometry(.588,0).scale(w,h,d);
    default: throw Error('Unsupported shape');
  }
}

function model(parts) {
  const node=new T.Group();
  for(const part of parts) {
    const material=mat(part.color,part.shape==='torus'?.31:.46,.08);
    const m=mesh(node,primitive(part),material,...part.at);
    m.rotation.set(...part.rot.map(degToRad));
    m.receiveShadow=true;
  }
  const bounds=new T.Box3().setFromObject(node);
  return {node,bounds};
}

// A static sky and a gently shaded stage share the art direction of a reel.
// Air particles always live in world coordinates, so they exhibit parallax.
function environment(parent,plan,rnd) {
  const [top,horizon]=plan.sky.map(c=>new T.Color(c));
  const floor=new T.Color(plan.floor);
  const sun=V((rnd()-.5)*1.8,.26+rnd()*.58,-1).normalize();
  const sky=new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false,
    uniforms:{high:{value:top},low:{value:horizon},sun:{value:sun},night:{value:plan.air==='stars'?1:0}},
    vertexShader:`
      varying vec3 ray;
      void main() {
        ray=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec3 ray;
      uniform vec3 high, low, sun;
      uniform float night;
      void main() {
        vec3 dir=normalize(ray);
        float k=smoothstep(-.18,.59,dir.y);
        vec3 color=mix(low,high,k);
        float focus=max(dot(sun,dir),0.);
        vec3 light=mix(vec3(1.,.79,.56),vec3(.59,.73,1.),night);
        color+=light*(.14*pow(focus,12.)+.13*pow(focus,52.));
        gl_FragColor=vec4(color,1.);
        #include <colorspace_fragment>
      }`
  });
  const dome=mesh(parent,new T.SphereGeometry(60,48,32),sky);
  dome.castShadow=false;dome.renderOrder=-1;
  const ground=mat(0xffffff,.56,.13);
  const geo=new T.PlaneGeometry(72,72,104,104);
  geo.rotateX(-PI/2);
  const pos=geo.attributes.position,colors=[];
  const tinted=floor.clone().lerp(horizon,.12);
  for(let j=0;j<pos.count;j++){
    const d=Math.hypot(pos.getX(j),pos.getZ(j));
    const c=floor.clone().lerp(tinted,1-ease(d,.3,5));
    c.multiplyScalar(.69+.28*ease(d,5,.15));
    colors.push(c.r,c.g,c.b);
  }
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  ground.vertexColors=true;
  const plane=mesh(parent,geo,ground);
  plane.castShadow=false;plane.receiveShadow=true;

  if(plan.air==='clear')return ()=>{};
  if(plan.air==='clouds'){
    const clouds=[];
    const fluff=mat(horizon.clone().lerp(new T.Color(0xffffff),.75),.96);
    for(let j=0;j<15;j++) {
      const cloud=group(parent);
      const scale=.6+1.15*rnd();
      for(const [x,y,r] of [[-.56,0,.37],[-.24,.15,.43],[.17,.2,.48],[.57,.02,.37],[.12,-.04,.39]]) {
        const puff=ball(cloud,fluff,x,y,0,r);
        puff.scale.set(1.12,.80,.88);puff.castShadow=false;
      }
      cloud.scale.setScalar(scale);
      clouds.push({cloud,x:(j%5-2)*2.9+rnd(),y:1.2+Math.floor(j/5)*1.55+.58*rnd(),z:-2.1-rnd()*5});
    }
    return t=>clouds.forEach(({cloud,x,y,z},j)=>cloud.position.set(x+.63*sin(.42*t+j),y+.10*cos(.76*t+j),z));
  }
  const stars=plan.air==='stars',snow=plan.air==='snow';
  const count=stars?490:snow?340:132;
  const points=new T.BufferGeometry(),pts=[],phases=[];
  for(let j=0;j<count;j++){
    pts.push((rnd()-.5)*22,rnd()*9.8-.84,snow?rnd()*8-6.2:-1.8-rnd()*8);
    phases.push(rnd(),rnd(),rnd());
  }
  points.setAttribute('position',new T.Float32BufferAttribute(pts,3));
  points.setAttribute('phase',new T.Float32BufferAttribute(phases,3));
  const snowflakes=new T.ShaderMaterial({
    uniforms:{time:{value:0},speed:{value:stars?0:snow?-1.09:.34},glint:{value:snow?0:1},
      bright:{value:stars?.77:1.34},height:{value:plan.height}},
    vertexShader:`
      attribute vec3 phase;
      uniform float time,speed,height,bright;
      varying float alpha;
      void main(){
        vec3 p=position;
        p.x+=sin(time+phase.x*27.)*.144*speed;
        p.y=mod(p.y+time*speed*(.55+phase.y*.72),9.8)-.73;
        vec4 mv=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*mv;
        float scale=bright*(.026+.122*pow(phase.y,2.));
        gl_PointSize=clamp(scale*height/max(2.,-mv.z),2.,86.);
        alpha=(.61+.36*sin(phase.z*61.+time*(2.+phase.x*2.)))*smoothstep(1.4,4.,-mv.z);
      }`,
    fragmentShader:`
      uniform float glint;
      varying float alpha;
      void main(){
        vec2 q=abs(gl_PointCoord*2.-1.);
        float d=length(q);
        float core=1.-smoothstep(.08,.68,d);
        float crossLight=exp(-min(q.x,q.y)*24.)*(1.-smoothstep(0.,1.,d));
        gl_FragColor=vec4(1.,.97,.84,alpha*(core+glint*crossLight));
      }`,
    transparent:true,depthWrite:false,blending:T.AdditiveBlending
  });
  const field=new T.Points(points,snowflakes);
  field.frustumCulled=false;parent.add(field);
  return t=>{snowflakes.uniforms.time.value=t;};
}

// Use a group's own bounding volume to protect the actor's face. A large
// overlapping foreground prop recedes behind the actor rather than filling
// the lens or clipping through the camera.
function protect(node,bounds,lens,face) {
  const local=bounds.getCenter(V()).multiplyScalar(node.scale.x).applyQuaternion(node.quaternion);
  const center=local.add(node.position);
  const size=bounds.getSize(V()).multiplyScalar(node.scale.x*.5);
  const front=V().copy(lens.position).setY(0).normalize();
  const right=V().crossVectors(Y,front).normalize();
  const delta=center.sub(face);
  const inverse=node.quaternion.clone().invert();
  const extent=axis=>{
    const d=axis.clone().applyQuaternion(inverse);
    return Math.abs(d.x)*size.x+Math.abs(d.y)*size.y+Math.abs(d.z)*size.z;
  };
  // Use the inner silhouette, never the extreme corner of an AABB: moving
  // a topping because of an empty corner would detach it from its plate.
  const dx=Math.abs(delta.dot(right)),dy=Math.abs(delta.y);
  const rx=extent(right),ry=extent(Y);
  const forward=delta.dot(front)+extent(front);
  const closerThanLens=forward-lens.position.clone().sub(face).dot(front)+.61;
  const coverage=(1-smoothstep(dx,.052+.31*rx,.14+.61*rx))*
    (1-smoothstep(dy,.049+.34*ry,.13+.66*ry));
  const retreat=Math.max(0,closerThanLens,(forward+.28)*coverage);
  if(retreat>0)node.position.addScaledVector(front,-retreat);
}

export function sequence(scene,spec) {
  const plan=spec.scene;
  const rnd=randomSource(spec.seed);
  const root=group(scene);
  const atmosphere=environment(root,{...plan,height:spec.height},rnd);
  const templates=plan.objects.map(object=>model(object.parts));
  const shots=plan.shots.map(shot=>{
    const layer=group(root);
    const motions=[];
    shot.moves.forEach(move=>{
      const {node:template,bounds}=templates[move.obj];
      const radius=bounds.getSize(V()).length()*.5;
      for(let j=0;j<move.copies;j++) {
        const node=template.clone(true);
        layer.add(node);
        const index=j/move.copies;
        const repeated=move.copies>1;
        const seed=rnd();
        const phase=index*tau;
        const spin=move.spin.map(degToRad);
        const start=V(...move.from),end=V(...move.to);
        motions.push((v,t,camera,face)=>{
          const u=repeated&&move.motion!=='orbit'?unit((v-index*.22)/.78):v;
          const f=move.motion==='linear'?u:ease(u);
          node.position.lerpVectors(start,end,f);
          let scale=lerp(move.scale[0],move.scale[1],f);
          const spinPhase=tau*u+phase;
          const width=.47+.54*unit(radius*scale);
          if(repeated&&move.motion!=='orbit') {
            node.position.x+=cos(phase)*width;
            node.position.y+=sin(phase)*.31+.13*sin(spinPhase*2);
            node.position.z+=.4*sin(phase*2)-.26;
            scale*=.73+.34*seed;
          }
          switch(move.motion) {
            case 'arc': node.position.y+=arc(u)*(.49+Math.min(.71,start.distanceTo(end)*.28));break;
            case 'float': node.position.y+=.162*sin(spinPhase)*arc(u);break;
            case 'pulse': scale*=1+.21*sin(spinPhase*2)*arc(u);break;
            case 'bounce': node.position.y+=.84*Math.abs(sin(PI*3*u))*(1-.72*u);break;
            case 'orbit':
              node.position.x+=width*cos(spinPhase);
              node.position.z+=width*sin(spinPhase);
              node.position.y+=.19*sin(spinPhase*2);
              break;
          }
          node.rotation.set(spin[0]*f,spin[1]*f,spin[2]*f);
          node.scale.setScalar(scale);
          protect(node,bounds,camera,face);
        });
      }
    });
    return {layer,motions};
  });
  return {root,animate(beat,v,t,camera,face){
    atmosphere(t);
    shots.forEach(({layer},i)=>{layer.visible=i===beat;});
    for(const update of shots[beat].motions)update(v,t,camera,face);
  }};
}

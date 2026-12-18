import * as T from 'three';
import {sin,cos,PI,tau,unit,ease,arc,group,mesh,mat,actor,cameraKit,office} from './setup.js';
import {sequence,randomSource} from './props.js';

function shade(parent) {
  const c=document.createElement('canvas');c.width=c.height=128;
  const g=c.getContext('2d'),grad=g.createRadialGradient(64,64,0,64,64,64);
  grad.addColorStop(0,'rgba(33,22,52,.64)');grad.addColorStop(.5,'rgba(33,22,52,.27)');grad.addColorStop(1,'rgba(33,22,52,0)');
  g.fillStyle=grad;g.fillRect(0,0,128,128);
  const m=new T.MeshBasicMaterial({map:new T.CanvasTexture(c),transparent:true,depthWrite:false});
  const o=mesh(parent,new T.PlaneGeometry(1.14,.85),m);
  o.rotation.x=-PI/2;o.castShadow=false;
  return (x,z,height)=>{o.visible=height<1.2;o.position.set(x,.006,z);m.opacity=unit(1-height*.8);};
}

const v3=(...args)=>new T.Vector3(...args);
const {clamp}=T.MathUtils;

// Return the cast member to a readable area of the 9:16 image even if a
// director supplies an off-centre target or an unusually high camera.
function frameActor(camera,spec,shot,play,v,bank) {
  const {width,height}=spec;
  const eye=v3(...shot.camera).lerp(v3(...shot.endCamera),ease(v));
  const subject=v3(...shot.target);
  const roll=bank*.033*sin(PI*v);
  camera.clearViewOffset();
  camera.position.copy(eye);camera.lookAt(subject);camera.rotateZ(roll);
  camera.updateMatrixWorld();
  const anchor=v3(play.x||0,1.17+(play.y||0),play.z||0);
  const distance=eye.distanceTo(anchor);
  const fullHeight=(spec.cast[0].costume==='chef'||spec.cast[0].avatar==='momone')?2.11:1.93;
  // Limits are based on floor-to-head extent so a jump still has headroom.
  const tall=fullHeight+(play.y||0);
  // A lateral subject demands space for both the lead and its partner.
  // Keep a slightly wider two-shot when the requested target is between them.
  const separation=Math.min(1,Math.abs(subject.x)*1.58);
  camera.fov=clamp(46-(distance-4)*2.8+18.5*separation,34,65);
  camera.updateProjectionMatrix();
  const top=v3(anchor.x,tall,anchor.z);
  const bottom=v3(anchor.x,0,anchor.z);
  const span=()=>top.clone().project(camera).y-bottom.clone().project(camera).y;
  const ratio=span()/1.31;
  if(ratio>1){
    camera.fov=T.MathUtils.radToDeg(2*Math.atan(ratio*Math.tan(T.MathUtils.degToRad(camera.fov*.5))));
    camera.updateProjectionMatrix();
  }
  const a=anchor.project(camera),ceiling=top.project(camera).y,feet=bottom.project(camera).y;
  const dx=(a.x-clamp(a.x,-.53,.53))*width*.5;
  const dy=clamp(0,-.897-feet,.433-ceiling)*height*.5;
  camera.setViewOffset(width,height,dx,dy,width,height);
  return distance;
}

function perform(shot,t,v,sign,seed) {
  const gesture=arc(v);
  const beat=sin(5.8*t+seed);
  const hop=arc((v-.17)/.57);
  const stride=sin(11*t);
  const yaw=Math.atan2(T.MathUtils.lerp(shot.camera[0],shot.endCamera[0],ease(v)),
    T.MathUtils.lerp(shot.camera[2],shot.endCamera[2],ease(v)));
  const lead=shot.moves[0];
  const x=T.MathUtils.lerp(lead.from[0],lead.to[0],ease(v));
  const z=T.MathUtils.lerp(lead.from[2],lead.to[2],ease(v));
  const y=T.MathUtils.lerp(lead.from[1],lead.to[1],ease(v));
  const towards=Math.tanh((x*cos(yaw)-z*sin(yaw))*2.3);
  const side=(lead.from[0]+lead.to[0])<0?-1:1;
  const play={x:0,y:0,z:0,yaw:yaw*.81,open:.094,tilt:.035*beat,
    nod:.021*beat,turn:.16*towards,blink:Math.abs(v-.814)<.024};
  switch(shot.pose) {
    case 'run':
      play.run=stride;play.y=.082*Math.abs(cos(11*t));play.nod=.12;
      play.yaw+=sign*(.34+.09*beat);play.x=sign*(v-.5)*.24;play.roll=-.083*sign;
      break;
    case 'jump':
      play.crouch=arc((v-.05)/.17)+arc((v-.73)/.19);
      play.y=.565*hop;play.open=.11+1.95*hop;play.hop=hop;
      play.roll=sign*hop*.12;play.blink=play.crouch>.9;
      break;
    case 'reach':
      play.reach=.27+1.45*gesture;play.open=.21;play.yaw+=.49*towards;
      play.tilt=-.11*towards*gesture;play.nod=.18*gesture;play.crouch=.24*gesture;
      break;
    case 'surprise':
      play.y=.237*hop;play.hop=hop;play.open=.14+1.77*hop;
      play.crouch=.69*arc((v-.02)/.18);play.nod=-.17*hop;
      play.tilt=.12*sign*ease(v,.62,.91);play.blink=play.crouch>.61;
      break;
    case 'wave':
      play.wave=(2.06+.54*sin(t*12))*ease(v,0,.15)*(1-ease(v,.78,1));
      play.tilt=.066*beat;play.nod=.051*cos(7*t);play.turn=0;
      break;
    case 'balance':
      play.roll=sign*.16*sin(6*t);play.open=1.43+.24*beat;
      play.x=-sin(play.roll)*.56;play.tilt=-.089*beat;play.y=.041;
      play.run=.167*sin(6*t);
      break;
    case 'point':
      play.yaw+=.24*towards;play.tilt=-.075*towards;
      play.wave=(1.38+.14*beat)*ease(v,.02,.25)*(1-ease(v,.72,.98));
      play.left=side<0;
      break;
    case 'look':
      play.turn=.34*towards+.21*sign*sin(tau*v);
      play.nod=clamp((1.4-y)*.26,-.24,.24)*gesture;
      play.tilt=.093*beat;play.yaw+=.17*towards;
      break;
  }
  return play;
}

function landing(root,spec) {
  const set=group(root);
  set.visible=false;
  const rnd=randomSource(spec.seed);
  const colors=[...spec.scene.sky, ...spec.scene.objects.slice(0,3).map(o=>o.parts[0].color),'#ffdf76'];
  const fragments=Array.from({length:24},(_,i)=>{
    const material=mat(colors[i%colors.length],.34,.16);
    const node=mesh(set,new T.OctahedronGeometry(.035+.038*rnd()),material);
    return {node,a:i*2.4,r:.64+.79*rnd(),speed:.26+.19*rnd(),height:.24+.58*rnd()};
  });
  const wave=mesh(set,new T.RingGeometry(.931,1,64),new T.MeshBasicMaterial({
    color:0xffefad,transparent:true,depthWrite:false,side:T.DoubleSide
  }));
  wave.castShadow=false;wave.rotation.x=-PI/2;
  return (v,x)=>{
    set.visible=v>=0;
    const w=(v-.42)/.17;
    wave.visible=w>0&&w<1;
    if(wave.visible) {
      wave.position.set(x,.01,0);wave.scale.setScalar(.26+1.49*w);wave.material.opacity=.75*(1-w);
    }
    for(const {node,a,r,speed,height} of fragments) {
      const u=(v-.405)/speed;
      node.visible=u>0&&u<1;
      if(!node.visible)continue;
      const radius=.17+r*(1-(1-u)**2);
      node.position.set(x+sin(a)*radius,.039+height*arc(u),cos(a)*radius);
      node.rotation.set(u*PI,a+u*tau,u*tau);
      node.scale.setScalar(1-ease(u,.68,1));
    }
  };
}

export async function start(spec) {
  const {cast,seed,cuts,fps}=spec;
  const {scene,camera,frame}=cameraKit(spec);
  const variant=Math.abs(seed%5),sign=seed%2?1:-1;
  const set=group(scene);
  const [world,hero,mate]=await Promise.all([
    office(scene,cast.slice(2)),actor(set,cast[0]),cast[1]?actor(set,cast[1]):null
  ]);
  const studio=sequence(scene,spec);
  const heroShadow=shade(set),mateShadow=shade(set),landEffect=landing(set,spec);
  return function draw(index) {
    const b=cuts.findIndex(f=>f>index)-1;
    if(b<0||b>5)throw Error('Frame outside story');
    const t=index/fps;
    const v=(index-cuts[b])/Math.max(1,cuts[b+1]-cuts[b]-1);
    const w=ease(v),inside=b>=4;
    const xHero=mate ? .376 : 0;
    const pulse=sin(5.7*t+variant);
    let focus,blur,rush;
    world.room.visible=inside;studio.root.visible=!inside;
    set.position.set(inside ? .24 : 0,0,0);
    set.rotation.y=inside?-PI/2:0;
    if (mate)mate.root.visible=inside;
    mateShadow(0,0,2);
    const play={};
    camera.clearViewOffset();
    if(!inside) {
      landEffect(-1,0);
      const shot=spec.scene.shots[b];
      Object.assign(play,perform(shot,t,v,sign,variant));
      // Stand behind stationary, desk-height surfaces. Otherwise the depth
      // buffer can show just the end of an arm poking through a screen.
      const frontSurface=shot.moves.find(m=>m.copies===1 && m.motion==='linear' &&
        m.from.every((n,i)=>Math.abs(n-m.to[i])<.01) &&
        Math.abs(m.from[0])<.92 && m.from[1]>.55 && m.from[1]<1.35 &&
        m.from[2]>.05 && m.from[2]<.8 &&
        spec.scene.objects[m.obj].parts.some(p=>p.shape==='box' &&
          p.size[0]*m.scale[0]>.65 && p.size[2]*m.scale[0]>.35));
      if(frontSurface && ['look','point','reach','surprise'].includes(shot.pose)){
        play.z=-.64;
        play.x-=.16*Math.sign(frontSurface.from[0]);
      }
      focus=frameActor(camera,spec,shot,play,v,sign)-.09;
      blur=.009;
      rush=(b===3?.046:.019)*ease(v,.904,1)+.014*(1-ease(v,0,.094));
      studio.animate(b,v,t,camera,v3(play.x,1.54+play.y-.17*(play.crouch||0),play.z));
    } else {
      // Overhead approach to an aisle, double take, then a snap zoom on the lead.
      const arrival=b===4?ease(v,0,.51):1;
      const wide=1-arrival;
      const punch=b===5?ease(v,.12,.56):0;
      const fall=2.1*(1-ease(b-4+v,.03,.425));
      const land=arc((b-4+v-.42)/.16);
      const bump=arc((b-4+v-.406)/.078);
      const jump=b===5?arc((v-.014)/.265):0;
      const react=b===5?ease(v,.39,.76):0;
      const look=mate?ease(b-4+v,.47,.68)*(1-ease(b-4+v,1.02,1.28)):0;
      const height=0;
      const beat=sin(3.4*t+variant);
      Object.assign(play,{x:xHero,y:fall+.12*land+.202*jump+height,
        yaw:-.39*look,turn:-.23*look,tilt:-.08*look+.108*sign*react+.019*beat,
        nod:.205*bump+.032*pulse,open:.073+1.28*wide+1.17*jump,wave:.21*jump,
        reach:jump*1.21,hop:jump,crouch:bump,
        blink:b===4?(Math.abs(v-.43)<.021||Math.abs(v-.85)<.017):Math.abs(v-.692)<.022});
      // Keep the jump clear of a colleague's face in the two-shot.
      if (mate && jump>0) {
        play.open=.073+.15*jump;
        play.wave=1.18*jump;
        play.yaw*=1-jump*.65;
      }
      if(b===5&&variant===1)play.nod+=.10*sin(w*tau)*react;
      if(b===5&&variant===2)play.tilt+=.05*react;
      if(b===5&&variant===3)play.turn=.125*sin(tau*v);
      if(b===5&&variant===4)play.blink=play.blink||Math.abs(v-.829)<.019;
      if(mate){
        const talk=ease(v,.51,.62)*(1-ease(v,.89,1));
        const note=b===4?talk:0;
        const join=b===4?arc((v-.57)/.4):0;
        mate.act({x:-.384,y:land*.075+.19*join,z:-.12,yaw:.34,turn:.2*note,
          reach:.13+.88*join,wave:.11+.63*note+.09*pulse+.94*join,open:.12+.12*join,
          tilt:.13*land-.13*note,nod:.088*note*sin(t*10),blink:Math.abs(v-.47)<.018});
        mateShadow(-.384,-.12,.19*join);
      }

      landEffect(b===4?v:1,xHero);
      const extraHeight=['ren','marin'].includes(cast[0].avatar) ? .095 : 0;
      const targetHeight=1.265+wide*1.14+.12*(1-wide)+height+.033*bump+(.33+extraHeight)*punch;
      const distance=2.83+2.61*wide-1.735*punch;
      const sideDrift=sign*(.054+.028*variant)*sin(t*1.57);
      const pan=1.04*wide+.08*sideDrift+xHero*punch-.041*sign*react;
      const eye=v3(.24-distance,1.52+10.46*wide+.061*bump+height+.08*punch,
        sideDrift*(1-punch)+.21*wide+xHero*punch);
      const target=v3(.24,targetHeight,pan);

      camera.position.copy(eye);camera.lookAt(target);
      camera.rotateZ(.047*bump+sign*wide*(.23-.096*variant)-.064*wide*sin(t*5));
      camera.fov=56+8*wide-7.4*punch;
      camera.updateProjectionMatrix();camera.updateMatrixWorld();
      focus=eye.distanceTo(target)-.11;blur=.018*arrival+.021*punch;
      rush=b===4?.057*(1-ease(v,0,.17)):.023*arc((v-.17)/.31);
    }
    hero.act(play);
    if(play.left){
      hero.armL.rotation.z=-play.open-play.wave;
      hero.armR.rotation.z=play.open;
      hero.sync?.();
    }
    heroShadow(play.x||0,play.z||0,play.y||0);
    if(inside)world.animate(t,camera);
    return frame(inside,focus,blur,rush);
  };
}

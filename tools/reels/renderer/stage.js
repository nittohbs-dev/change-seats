import * as T from 'three';
import {sin,cos,PI,tau,ease,unit,arc,mat,solid,group,mesh,actor,cameraKit,office} from './setup.js';
import {palette,props,studio} from './props.js';

const mix=(a,b,u)=>a+(b-a)*u;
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
function flying(items,theme,b,v,t,life,anchor,rate) {
  const clock=theme==='clock',coffee=theme==='coffee',wind=theme==='wind';
  for (const {o,spin,i,r,s,d,phase} of items) {
    const n=unit(life/(1.1+.8*s));
    const u=(n*2.1+phase+t*(.26+.15*r))%1;
    const size=clock?ease(life,1+i*.134,1.17+i*.134):ease(n,r*.83,r*.83+.23);
    o.visible=size>.001;
    if(!o.visible)continue;
    if(clock) {
      const a=t*(.6+s)+phase*tau;
      const radius=.76+.42*r;
      o.position.set(radius*sin(a),.57+.92*cos(a)+.2*d,-.58-d);
      o.rotation.set(.1*sin(t+i),.44*cos(t+i),.27*sin(t*3+i));
      o.scale.setScalar((.52+.46*s)*size);
      spin(t,rate*(.41+d)+i);
    } else if(wind) {
      o.position.set(-1.84+3.8*u,.42+d*1.69+.15*sin(t*4+i),-.85+s*.82);
      o.rotation.set(.77+tau*u,1.2*r,.29*sin(t*6+i));
      o.scale.setScalar(size*(.52+s*.94));
    } else if(theme==='printer'&&b===1){
      const j=(t*.89+i/7)%1;
      o.visible=i<7;
      o.position.set(anchor.x+.14*j+.095*j*sin(i),anchor.y+.18+1.05*arc(j),anchor.z+.34-j*.68);
      o.rotation.set(PI*j+.18,sin(t+i),.21*cos(t*4+i));
      o.scale.setScalar(.82*arc(j));
    } else {
      const a=phase*tau+t*(1+r);
      const z=cos(a);
      const x=sin(a)*(.72+.33*s);
      // Keep the face readable while a few sheets or beans sweep across the bottom of frame.
      o.position.set(x,2.54-u*2.8,z>.47&&Math.abs(x)>.51?.4:-.69-d);
      o.rotation.set(PI*2*u+.65*r,a+.31*t,t*(1.1+s)+r);
      o.scale.setScalar(size*arc(u)*(coffee?1.62+s:.83+r*.91));
    }
  }
}
function landed(items,theme,b,v,side,rate,t) {
  for (const {o,spin,i,r,s,d} of items) {
    const u=unit((b-4+v-.35-r*.12)/(.29+s*.31));
    o.visible=u>0 && i<18;
    if(!o.visible)continue;
    const a=2.4*i,radius=.25+(1-(1-u)**2)*(.35+.58*r);
    const x=side+radius*sin(a);
    const h=theme==='coffee'?.08:theme==='clock'?.085:.009;
    o.position.set(x,h+(.53+d*.82)*arc(u)+.12*(1-u),radius*cos(a));
    o.rotation.set(tau*u,3*u+i,tau*u);
    o.scale.setScalar(theme==='clock'?.36:theme==='coffee'?.86:.87);
    if(spin)spin(t,rate*.23+i);
  }
}

export async function start(spec) {
  const {cast,theme,seed,cuts,fps}=spec;
  const {scene,camera,frame}=cameraKit(spec);
  const pal=palette(seed,theme),{sign,i:variant}=pal;
  const flight=theme==='flight',clock=theme==='clock',wind=theme==='wind',coffee=theme==='coffee',printer=theme==='printer';
  const set=group(scene);
  const [world,hero,mate]=await Promise.all([office(scene,cast.slice(2)),actor(set,cast[0]),cast[1]?actor(set,cast[1]):null]);
  const studioSet=studio(scene,pal,theme);
  const prop=props(set,theme,pal);
  const {main,desk,items,tick}=prop;
  const heroShadow=shade(set),mateShadow=shade(set);
  const zap=mesh(set,new T.RingGeometry(.93,1,64),new T.MeshBasicMaterial({color:0xffefad,transparent:true,depthWrite:false,side:T.DoubleSide}));
  zap.castShadow=false;zap.rotation.x=-PI/2;
  const v3=(x,y,z)=>new T.Vector3(x,y,z);
  function lens(eye,subject,fov,roll=0) {
    camera.position.copy(eye);camera.lookAt(subject);
    camera.rotateZ(roll);camera.fov=fov;
    camera.updateProjectionMatrix();camera.updateMatrixWorld();
  }

  return function draw(index) {
    const b=cuts.findIndex(f=>f>index)-1;
    if(b<0||b>5)throw Error('Frame outside story');
    const t=index/fps,v=(index-cuts[b])/(cuts[b+1]-cuts[b]),w=ease(v);
    const inside=b===0||b>=4;
    const rewind=clock&&pal.cycle===1;
    const spin=rewind?-1:1;
    const speed=pal.cycle===2 ? (b===2?2.38:.72) : 1+variant*.08;
    const rate=clock ? spin*(b===0?1.2*t:tau*(b+v)**2*speed) : t*(5+b*3);
    const pulse=sin(5.7*t+variant);
    const blip=(v>.325&&v<.372)||(v>.786&&v<.82);
    const play={blink:blip,tilt:.031*sin(4*t),nod:.031*pulse};
    const xHero=mate ? .376 : 0;
    let focus=2.5,blur=.014,rush=0;
    world.room.visible=inside;studioSet.root.visible=!inside;
    set.position.set(inside?.24:0,0,0);
    set.rotation.y=inside?-PI/2:0;
    if (mate)mate.root.visible=b>=4;
    mateShadow(0,0,2);
    zap.visible=false;
    desk.visible=false;main.visible=true;
    main.rotation.set(0,0,0);main.scale.setScalar(1);
    for(const {o} of items)o.visible=false;
    if (b===0) {
      // Open in the genuine office at desk height, then push in on the new assignment.
      desk.visible=true;
      desk.position.set(-.087*sign,0,.475);
      main.position.set(-.183*sign,.651,.471);
      main.scale.setScalar(flight?.83:clock?.71:coffee?1.02:.8);
      main.rotation.y=.29*sign+.05*pulse;
      const response=arc((v-.47)/.48);
      Object.assign(play,{x:.12*sign,yaw:-.13*sign,tilt:.045*pulse+.11*sign*response,
        turn:-.19*sign*ease(v,.24,.65),nod:.15*response+.036*sin(t*8),
        open:.09+.17*response,wave:(1.67+.19*sin(t*10))*(1-ease(v,.35,.68)),reach:.38*response});
      if(variant===1)Object.assign(play,{wave:.22+.12*pulse,reach:.79*response,turn:.24*sign*cos(PI*v)});
      if(variant===2)Object.assign(play,{open:.16+1.12*arc(v),wave:.12*response,tilt:.13*pulse});
      if(variant===3)Object.assign(play,{wave:1.24*response,hop:response,y:.142*response,tilt:-.09*sign});
      if(variant===4)Object.assign(play,{open:.24+.09*pulse,wave:.31*response,nod:.24*response,reach:.96*w});
      const dist=3.37-.78*w;
      lens(v3(.24-dist,1.71+.18*sign*sin(PI*v),sign*(.51-.84*w)),v3(.24,1.32+.051*w,0),52-2*w,.021*sign*pulse);
      focus=dist-.28;blur=.025;rush=.039*ease(v,.9,1);
    } else if (b<4) {
      studioSet.animate(t,b,v);
      const depth=3.33+.15*sin(variant+t*1.31);
      let camY=1.57+.23*sign*cos(t*1.46);
      let aim=1.27,dist=depth,pan=.24*sin(t*1.24+variant);
      let roll=sign*.048*sin(PI*v);
      const wobble=sin(t*(7+b*2));
      const impact=arc((v-.15)/.51);
      const stage=b-1+v;
      if(printer) {
        const jump=arc((v-.14)/.61)*(b===1?.11:b===2?.37:.59);
        Object.assign(play,{x:.19+.09*cos(4*t),y:jump,yaw:-.32,open:.2+.36*stage,
          wave:b===1?.85*w:1.21*impact,tilt:.11*wobble,nod:.13*sin(4*t),hop:jump*1.5});
        desk.visible=true;desk.position.set(-.16,0,.491);
        main.position.set(-.24+.02*wobble,.657+.04*impact,.441);
        main.rotation.set(0,.42,.064*stage*wobble);main.scale.setScalar(.75+stage*.051);
        aim+=jump*.72;
        if(b===3){dist-=.42*w;roll=.111*sin(5.6*t);}
      } else if(flight) {
        const rise=ease(stage,.18,1.11);
        const drift=rise*(.24+.12*sin(3.7*t));
        const yaw=.25*sign*sin(2.8*t+variant);
        const tilt=.115*rise*cos(4.6*t+variant);
        main.position.set(.19*sin(3*t)*rise,drift,0);
        main.rotation.set(tilt*.26,yaw,tilt);
        Object.assign(play,{x:main.position.x-.216*sin(tilt),y:drift+.216,roll:tilt,
          yaw,open:.14+1.31*rise+.12*wobble,wave:.28*sin(t*4),nod:.08*sin(t*3)});
        aim=1.51+drift;camY=b===2?1.16+.65*w:1.69+.24*sin(t*2);
        roll=tilt*.79;
        if(b===3){dist-=.24*w;pan=.54*sign*cos(PI*v);}
      } else if(coffee) {
        const grow=ease(stage,.15,1.85),ride=ease(stage,1.32,2.08);
        const swell=.68*grow+.09*impact;
        const bob=ride*(.125+.103*sin(4*t));
        main.scale.setScalar(1.02+1.44*grow+.13*impact);
        main.position.set(-.29*(1-ride)+.12*ride*sin(3*t),.63*(1-grow)+bob,.46-.41*ride);
        main.rotation.set(.065*sin(2.5*t),.27*cos(t*2),.09*ride*sin(t*4));
        desk.visible=grow<.84;desk.position.set(-.11,-.83*grow,.466);
        Object.assign(play,{x:.21*(1-ride)+main.position.x*ride,y:ride*.65+.33*arc((stage-1.26)/.86)+bob,
          open:.14+1.21*grow,wave:.38*pulse*grow,turn:-.22*(1-ride),tilt:.084*pulse,
          nod:.13*impact,run:.12*grow});
        aim=1.29+swell*.84+bob;dist=3.23+grow*.44;camY=2+.48*grow;
      } else if(clock) {
        const run=ease(stage,.1,1);
        const pace=sin(t*(9+stage));
        const chase=.051*cos(t*4);
        main.position.set(.344+chase,.56+.079*pulse,.26);
        main.rotation.set(0,-.34,.13*pulse);main.scale.setScalar(.87+.12*impact);
        Object.assign(play,{x:-.178+.08*sin(t*4),y:.09*Math.abs(pace)*run,
          yaw:.29+.16*run,turn:.19*impact,run:run*pace,roll:-.12*run,nod:.085*run,
          open:.08+.14*run,wave:(1-run)*.86,reach:.33*run});
        aim=1.29;dist-=.21*impact;
        if(b===3)roll=.12*sin(6*t);
      } else if(wind) {
        const gale=ease(stage,.37,2.18);
        const rise=gale*(.32+.19*sin(4*t));
        desk.visible=true;desk.position.set(-.14,0,.451);
        main.position.set(-.28,.654,.42);
        main.rotation.y=.43+.03*pulse;main.scale.setScalar(.83);
        Object.assign(play,{x:.164+.12*gale,y:rise,yaw:-.31,roll:-.24*gale,tilt:.08*wobble*gale,reach:.45,
          open:.17+1.51*gale+.15*wobble,nod:-.08*impact,run:.75*wobble*gale});
        aim=1.36+.69*rise;dist+=.13*stage;
        roll=.061*sin(5*t)*stage/2;
      }
      flying(items,theme,b,v,t,stage+.09,main.position,rate);
      if(flight)for(const {o,i} of items)if(i%3!==0||b===1)o.visible=false;
      const panX=pan+sign*.18*(v-.5);
      lens(v3(panX,camY,dist),v3(0,aim,0),54-b*.52,roll);
      focus=dist-.11;blur=.009;rush=(b===3?.056:.021)*ease(v,.91,1)+.021*(1-ease(v,0,.11));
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
      const height=flight?.154:0;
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
        mate.act({x:-.384,y:land*.075,z:-.12,yaw:.34,turn:.2*note,
          reach:.13,wave:.11+.63*note+.09*pulse,open:.12,
          tilt:.13*land-.13*note,nod:.088*note*sin(t*10),blink:Math.abs(v-.47)<.018});
        mateShadow(-.384,-.12,0);
      }
      main.visible=flight;
      if(flight){main.scale.setScalar(.71);main.position.set(xHero,fall,0);}
      landed(items,theme,b,v,xHero,rate,t);
      zap.visible=land>0;zap.scale.setScalar(.35+1.36*unit((v-.42)/.16));zap.position.set(xHero,.01,0);
      zap.material.opacity=.8*(1-unit((v-.42)/.16));
      const extraHeight=cast[0].avatar==='ren' ? .095 : 0;
      const targetHeight=1.265+wide*1.14+.12*(1-wide)+height+.033*bump+(.33+extraHeight)*punch;
      const distance=2.83+2.61*wide-1.735*punch;
      const sideDrift=sign*(.054+.028*variant)*sin(t*1.57);
      const pan=1.04*wide+.08*sideDrift+xHero*punch-.041*sign*react;
      const eye=v3(.24-distance,1.52+10.46*wide+.061*bump+height+.08*punch,
        sideDrift*(1-punch)+.21*wide+xHero*punch);
      const target=v3(.24,targetHeight,pan);
      lens(eye,target,56+8*wide-7.4*punch,.047*bump+sign*wide*(.23-.096*variant)-.064*wide*sin(t*5));
      focus=eye.distanceTo(target)-.11;blur=.018*arrival+.021*punch;
      rush=b===4?.057*(1-ease(v,0,.17)):.023*arc((v-.17)/.31);
    }
    hero.act(play);
    heroShadow(play.x||0,play.z||0,play.y||0);
    tick(t,rate);
    if(inside)world.animate(t,camera);
    return frame(inside,focus,blur,rush);
  };
}

// 会議室のテレビと拡大表示で1枚のキャンバスを共有。数値は実測できたものに限る。
import { reelStats, strategySummary } from './office-strategy.js';
const day = 86_400_000;
const jstDate = t => new Date(t + 9 * 3600_000);
const pad = n => String(n).padStart(2,'0');
const fmtDate = t => (jstDate(t).getUTCMonth()+1)+'/'+pad(jstDate(t).getUTCDate());
const fmtTime = t => fmtDate(t)+'  '+pad(jstDate(t).getUTCHours())+':'+pad(jstDate(t).getUTCMinutes());
const known = n => Number.isSafeInteger(n) && n >= 0;
function number(n) {
  if(!known(n)) return '—';
  if(n>=1e8) return (n/1e8).toFixed(1)+'億';
  if(n>=1e5) return (n/1e4).toFixed(1)+'万';
  return n.toLocaleString('ja-JP');
}

export function tvComment(post) {
  if (!post) return '集計は毎日 9:00・12:00・17:50。数字が届いたら、ここで紹介するで。';
  const topic = post.kind === 'REEL' ? 'リール' : '写真';
  if (post.saved > 0) return 'この'+topic+'、もう'+number(post.saved)+'回も保存されたで！ また見てもらえるとうれしいな。';
  if (post.shares > 0) return number(post.shares)+'回もシェアされたで！ どんな人に届いたんやろ？';
  if (post.comments > 0) return 'コメントが'+number(post.comments)+'件届いたで。どの場面が気になったんやろ？';
  if (post.likes > 0) return 'この'+topic+'に、いいねが'+number(post.likes)+'件ついてるで！';
  if (post.views > 0) return number(post.views)+'回見てもらえたで。次の一枚目も工夫しよか。';
  return '次の集計で、どんな反応があるか見てみよか。';
}

export function drawTv(c,data,post,image,sprite,error) {
 const isReel=post?.kind==='REEL';
 const watch=isReel ? reelStats(post) : null;
 const meeting=post?.kind==='MEETING';
 const weekly=meeting || post?.kind==='STRATEGY';
 const week=meeting ? data?.meeting : data?.strategy;
 const p=c.getContext('2d');
 p.setTransform(c.width/1600,0,0,c.height/900,0,0);
 p.lineCap='round';p.lineJoin='round';p.textBaseline='middle';
 const white='#f8fbff',muted='#b9cce0',muter='#a8bed6',mint='#5bedd0';
 const text=(s,x,y,size,color=white,w=700,align='left',mode='jp')=>{
   p.textAlign=align;p.fillStyle=color;
   p.font=w+' '+size+'px '+(mode==='num'?'"Segoe UI",Arial,':'"Yu Gothic UI","Meiryo",')+'sans-serif';
   p.fillText(s,x,y);
   return p.measureText(s).width;
 };
 function round(x,y,w,h,r,col,stroke,lw=2){
   p.beginPath();p.roundRect(x,y,w,h,r);if(col){p.fillStyle=col;p.fill()}if(stroke){p.strokeStyle=stroke;p.lineWidth=lw;p.stroke()}
 }
 function circle(x,y,r,col){p.beginPath();p.arc(x,y,r,0,Math.PI*2);p.fillStyle=col;p.fill()}
 function line(x,y,X,Y,col,w=2){p.beginPath();p.moveTo(x,y);p.lineTo(X,Y);p.strokeStyle=col;p.lineWidth=w;p.stroke()}
 function gradient(x,y,X,Y,...colors){
   const g=p.createLinearGradient(x,y,X,Y);
   colors.forEach((col,i)=>g.addColorStop(i/(colors.length-1),col));
   return g;
 }
 function fit(s,x,y,max,w,color=white){
   p.font='700 '+w+'px "Yu Gothic UI",Meiryo,sans-serif';
   const a=Array.from(s); let len=a.length;
   while(len && p.measureText(a.slice(0,len).join('')+(len===a.length?'':'…')).width>max)len--;
   text(a.slice(0,len).join('')+(len===a.length?'':'…'),x,y,w,color);
 }
 function photo(im,x,y,w,h,r){
  p.save();p.beginPath();p.roundRect(x,y,w,h,r);p.clip();
  const k=Math.max(w/im.width,h/im.height);
  p.drawImage(im,x+(w-im.width*k)*.5,y+(h-im.height*k)*.5,im.width*k,im.height*k);p.restore();
 }
 const iconPaths={
  user:'M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M8.5 3a4 4 0 1 0 .01 0 M16 3a4 4 0 0 1 0 8 M18 15a4 4 0 0 1 4 4v2',
  heart:'M12 21C2 14 1 11 1 8a5.8 5.8 0 0 1 11-2.3A5.8 5.8 0 0 1 23 8C23 11 22 14 12 21Z',
  reply:'M21 11.5A9.5 9.5 0 0 1 7 20L2 21.5l1.6-5.1a9.5 9.5 0 1 1 17.4-4.9Z',
  save:'M5 21V4Q5 2 7 2H17Q19 2 19 4V21L12 16.1Z',
  send:'M22 2L15 22L10 14L2 9Z M10 14L22 2',
  reel:'M6 2H18a4 4 0 0 1 4 4v12a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4Z M2 8H22 M7 2L11 8 M14 2L18 8 M10 12v6l5-3Z',
  clock:'M12 2a10 10 0 1 0 .01 0 M12 6v6l4 2',
  chart:'M3 18L10 11L14 15L22 6M15 6h7v7',
  photo:'M5 2h14q3 0 3 3v14q0 3-3 3H5q-3 0-3-3V5q0-3 3-3M2 18l5-5 3 3 6-6 6 6M8 6a1.5 1.5 0 1 0 .01 0',
  views:'M1 12Q5 4 12 4T23 12Q19 20 12 20T1 12Z M12 8.5a3.5 3.5 0 1 0 .01 0',
 };
 function icon(id,x,y,s,col,fill=false,lw=1.9){
   p.save();p.translate(x,y);p.scale(s/24,s/24);
   p.lineWidth=lw;p.strokeStyle=p.fillStyle=col;
   let path=new Path2D(iconPaths[id]);if(fill)p.fill(path);else p.stroke(path);p.restore();
 }
 p.fillStyle=gradient(0,0,1440,900,'#101d36','#0b182b','#121932');p.fillRect(0,0,1600,900);
 function haze(x,y,r,col){const g=p.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,col);g.addColorStop(1,'#0c152600');p.fillStyle=g;p.fillRect(0,0,1600,900)}
 haze(0,590,680,'#0c404d8a');haze(1460,10,800,'#40356969');
 const ig=gradient(56,99,107,20,'#ffd056','#ff6b53','#ee3277','#af42cc','#626ff5');
 round(52,33,62,62,17,ig);round(63,44,40,40,12,null,white,4.5);
 p.beginPath();p.arc(83,64,9.8,0,Math.PI*2);p.stroke();circle(95,52,2.8,white);
 text('@nbstest_y',134,61,47,white,700,'left','num');

 const updated=weekly ? week?.measuredAt : post?.measuredAt || data?.measuredAt;
 const history=data?.history ?? [];
 const followers=data?.followers, prev=data?.previousFollowers;
 const delta=known(followers)&&known(prev)?followers-prev:null;
 if(error)text('更新できません',1110,64,27,'#ffd490',700,'right');
 if(updated){
   icon('clock',1166,47,35,muted);
   text('最終集計',1217,64,29,muted);
   text(fmtTime(updated),1544,62,34,white,600,'right','num');
 } else if(!error) text(data?'集計待ち':'読み込み中',1544,62,33,muted,600,'right');
 line(52,126,1548,126,'#cedcff31');
 if(weekly){
  text(meeting?'週間戦略　会議記録':'週間戦略',483,64,39,mint);
  if(!week){
   icon('chart',753,218,94,mint);
   text('7日間のリールを集計します',800,414,57,white,700,'center');
   text('平均視聴時間とシリーズごとの反応から、次に試すことを考えます。',800,518,34,muted,600,'center');
   text('週間会議は金曜 17:50。出勤者がいない場合は次の分析で開きます。',800,616,31,mint,600,'center');
   return;
  }
  const {rows,favorite,action,label,metric,watch:byWatch}=strategySummary(week);
  icon('reel',55,173,42,mint);
  text('直近7日間のリール',119,194,38);
  text(number(week.reels)+'本',471,192,48,mint);
  text('平均視聴時間を取得　'+number(week.measured)+'本',951,194,30,muted,600,'right');
  line(53,252,952,252,'#cedcff31');
  text(label+(metric?' の中央値':''),54,305,36,white);
  text('シリーズ',55,385,28,muted);
  text('公開',436,385,28,muted,600,'right');
  text('比較対象',607,385,28,muted,600,'right');
  text(metric?'中央値':'集計待ち',948,385,28,muted,600,'right');
  const max=Math.max(0,...rows.map(row=>row.score??0));
  rows.forEach((row,i)=>{
    const y=456+i*96;
    const color=row===favorite?mint:'#beadff';
    line(54,y-44,952,y-44,'#cedcff28');
    text(row.name,55,y,34,row===favorite?mint:white);
    text(row.count+'本',436,y,32,white,600,'right');
    text(row.samples+'本',607,y,32,muted,600,'right');
    text(row.value,948,y-6,36,row===favorite?mint:white,700,'right');
    if(row.score!=null){
      round(658,y+21,290,6,3,'#ffffff1f');
      if(row.score>0)round(658,y+21,290*row.score/max,6,3,color);
    }
  });
  text(byWatch?'再視聴を含むため、100%を超える場合があります。':'シリーズ未設定の作品も公開総数に含みます。',55,723,26,muter,600);
  round(1000,164,548,574,28,gradient(1000,164,1548,738,'#2c2957','#123343'),'#b9cce03d');
  icon('chart',1044,208,41,mint);
  text(meeting?'翌週の方針':'次に試すこと',1107,229,35,mint);
  text(favorite?.name??'シリーズ横断',1043,326,43);
  text(favorite?'別の作品でも傾向を確かめます':'シリーズの絞り込みは保留します',1044,389,28,muted,600);
  line(1044,451,1504,451,'#cedcff40');
  action.slice(0,2).forEach((s,i)=>text(s,1041,535+i*65,41));
  text('社員のために動く姿を大切に。',1044,686,28,mint);
  line(52,782,1548,782,'#cedcff31');
  icon('clock',58,818,40,muted);
  text('週間会議　金曜 17:50',119,839,32,white);
  text(data?.meeting?'会議記録　'+fmtTime(data.meeting.measuredAt):'出勤者がいない場合は、次の分析で開きます',1545,839,29,muted,600,'right');
  return;
 }
 line(588,178,588,704,'#cedcff32');
 icon('user',59,181,46,mint);
 text('フォロワー',120,204,42,white);
 const nw=text(number(followers),52,308,followers>=10000?101:120,white,700,'left','num');
 if(known(followers))text('人',66+nw,333,39,muted);
 const color=delta<0?'#ffb676':mint;
 round(59,394,326,57,28,'#a6eed71a');
 text('前回比',82,421,27,muted);
 text(delta===null?'—':(delta>0?'+':'')+number(Math.abs(delta)).replace(/^/,(delta<0?'−':'')),221,420,34,color,700,'left','num');
 if(history.length>1){
  const series=history.map(a=>a.followers);
  const min=Math.min(...series),max=Math.max(...series);
  const end=Math.floor((data.measuredAt+9*3600_000)/day);
  const pts=history.map(h=>[523-76*(end-Math.floor((h.measuredAt+9*3600_000)/day)),
    min===max?558:619-(h.followers-min)*141/(max-min)]);
  for(const y of [493,564,635]){
    p.setLineDash([7,10]);line(68,y,523,y,'#c8e5eb36',1.6);p.setLineDash([]);
  }
  p.beginPath();
  pts.forEach(([x,y],i)=>{
    if(!i || x-pts[i-1][0]>77){p.moveTo(x,y);return}
    const [a,b]=pts[i-1];p.bezierCurveTo(a+34,b,x-34,y,x,y);
  });
  p.strokeStyle=mint;p.lineWidth=7;p.stroke();
  for(const [x,y] of pts)circle(x,y,6,mint);
  const [x,y]=pts.at(-1);
  circle(x,y,20,'#63fce032');circle(x,y,10,mint);circle(x,y,4,white);
  text(fmtDate(data.measuredAt-6*day),61,686,30,muter,600,'left','num');
  text(fmtDate(data.measuredAt),531,686,30,muter,600,'right','num');
  text('7日間の推移',296,686,27,muter,600,'center');
 }else{
  icon('chart',251,511,76,muter);
  text(history.length?'翌日以降に推移を表示':'集計後に推移を表示',295,655,31,muter,600,'center');
 }
 if(post) {
  const height=isReel?287:340;
  if(image)photo(image,653,177,255,height,24);
  else icon(isReel?'reel':'photo',737,302,88,muter);
  round(653,177,255,height,24,null,'#ffffff40',2);
  const accent=isReel?'#c6afff':'#ffcf95';
  icon(isReel?'reel':'photo',958,177,36,accent);
  text(isReel?'リール　'+watch.name:'写真',1009,196,isReel?25:33,accent);
  text(fmtTime(post.publishedAt)+' 投稿',1542,196,26,muted,600,'right');
  const title=Array.from(post.title);
  if(title.length<=11)fit(post.title,953,275,586,51);
  else{
    fit(title.slice(0,16).join(''),953,254,586,36);
    fit(title.slice(16).join(''),953,300,586,36);
  }
  const y=isReel?357:373;
  icon('views',955,y-19,39,muted);
  text('閲覧数',1006,y,34,muted);
  text(number(post.views),951,y+(isReel?65:83),post.views>=10000?69:isReel?73:89,white,700,'left','num');
  line(1256,y-15,1256,isReel?456:496,'#cedcff30');
  text('リーチ',1303,y,34,muted);
  text(number(post.reach),1300,y+(isReel?65:93),post.reach>=10000?54:65,white,700,'left','num');
  if(isReel){
   round(651,488,892,76,17,'#6cebd817');
   text('平均視聴',676,526,28,muted);
   text(watch.average,808,525,34,mint);
   text('動画の長さ',962,526,28,muted);
   text(watch.length,1113,525,34);
   text('平均 ÷ 尺',1266,526,26,muted);
   text(watch.ratio,1527,525,30,mint,700,'right');
  } else line(651,558,1540,558,'#cedcff2a');
  const cols=[
   ['heart','いいね','#ff668b',post.likes],
   ['reply','コメント','#7fcbff',post.comments],
   ['save','保存','#ffd06c',post.saved],
   ['send','シェア','#c1a2ff',post.shares],
  ];
  cols.forEach(([id,l,col,v],i)=>{
   const x=742+i*234;
   if(i)line(x-117,603,x-117,700,'#cedcff26');
   icon(id,x-69,589,38,col,i===0||i===2);
   text(l,x+27,608,31,muted,700,'center');
   text(number(v),x,677,v>=10000?46:63,white,700,'center','num');
  });
 } else {
  icon('reel',1028,228,94,'#c6afff');
  text('投稿の反応',1075,408,60,white,700,'center');
  text(error?'通信を確認して再読み込みしてください':'公開済みの投稿を集計すると、ここに表示されます',1075,506,33,muted,600,'center');
  text('閲覧数　いいね　コメント　保存　シェア',1075,612,32,mint,600,'center');
 }
 line(0,756,1600,756,'#ffffff17');
 p.fillStyle=gradient(0,756,1600,900,'#2c2551','#20294b','#162d42');p.fillRect(0,757,1600,145);
 const lead=!post||isReel;
 circle(110,828,51,lead?'#645da2':'#816d54');
 if(sprite?.naturalWidth){
   p.save();p.beginPath();p.arc(110,828,51,0,Math.PI*2);p.clip();
   p.drawImage(sprite,lead?0:120,0,120,120,59,777,102,102);p.restore();
 }
 text(lead?'ぬくも':'こむぎ',192,829,35,lead?'#d0bdff':'#ffcd86');
 line(342,808,342,852,'#dbd9ff4a',2);
 if(isReel){
   fit(tvComment(post),384,801,1160,32);
   const skip=watch.skip?'冒頭3秒のスキップ率（推定） '+watch.skip+'　　':'';
   fit(skip+'再視聴を含むため、比率は100%を超える場合があります。',384,855,1160,24,muted);
 } else fit(tvComment(post),384,828,1160,36);
}

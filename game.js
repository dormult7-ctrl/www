// ================================================================
// ARCANE REALM v5
// Made by Dmitry Dubynin
// ================================================================
'use strict';

const lerp    = (a,b,t) => a+(b-a)*t;
const dist    = (x1,y1,x2,y2) => Math.sqrt((x2-x1)**2+(y2-y1)**2);
const rand    = (a,b) => Math.random()*(b-a)+a;
const randInt = (a,b) => Math.floor(rand(a,b+1));
const PI2 = Math.PI*2;
let adminMode = false;
let audio = null;
let _upgradeOpenLock = false;

// Полифилл roundRect для старых браузеров (иначе чёрный экран при отрисовке карты)
if(typeof CanvasRenderingContext2D!=='undefined'&&!CanvasRenderingContext2D.prototype.roundRect){
  CanvasRenderingContext2D.prototype.roundRect=function(x,y,w,h,r){
    if(r<=0){ this.rect(x,y,w,h); return; }
    const rad=Array.isArray(r)?Math.min(r[0]||0,r[1]||0,r[2]||0,r[3]||0):r;
    const R=Math.min(rad,w/2,h/2);
    this.moveTo(x+R,y);
    this.lineTo(x+w-R,y);
    this.arcTo(x+w,y,x+w,y+R,R);
    this.lineTo(x+w,y+h-R);
    this.arcTo(x+w,y+h,x+w-R,y+h,R);
    this.lineTo(x+R,y+h);
    this.arcTo(x,y+h,x,y+h-R,R);
    this.lineTo(x,y+R);
    this.arcTo(x,y,x+R,y,R);
  };
}

function _audio(){ if(!audio&&typeof AudioManager!=='undefined')audio=new AudioManager(); return audio; }

function notify(text, color='#c97bff') {
  const c=document.getElementById('notifications');
  const d=document.createElement('div');
  d.className='notif'; d.style.borderLeftColor=color; d.textContent=text;
  c.appendChild(d);
  setTimeout(()=>{ try{c.removeChild(d);}catch(e){} }, 3000);
}

// ── Пул частиц ───────────────────────────────────────────────────
const PPOOL=[];
function mkP(x,y,o={}) {
  const p=PPOOL.length?PPOOL.pop():{};
  p.x=x; p.y=y;
  p.vx=o.vx??rand(-3,3); p.vy=o.vy??rand(-3,3);
  p.life=1; p.decay=o.decay??rand(0.025,0.055);
  p.size=o.size??rand(2,5); p.color=o.color??'#c97bff';
  p._dead=false; return p;
}
function tickP(p){
  p.x+=p.vx; p.y+=p.vy; p.vx*=0.95; p.vy*=0.95; p.life-=p.decay;
  if(p.life<=0){p._dead=true;PPOOL.push(p);}
}
function drawP(ctx,p){
  if(p._dead)return;
  ctx.save(); ctx.globalAlpha=Math.max(0,p.life);
  ctx.shadowBlur=6; ctx.shadowColor=p.color; ctx.fillStyle=p.color;
  ctx.beginPath(); ctx.arc(p.x,p.y,Math.max(0.1,p.size*p.life),0,PI2); ctx.fill();
  ctx.restore();
}

// ── Плавающий текст ──────────────────────────────────────────────
class FText {
  constructor(x,y,t,c='#fff',s=14){ this.x=x;this.y=y;this.t=t;this.c=c;this.s=s;this.life=1;this.vy=-1.8; }
  tick(){ this.y+=this.vy; this.vy*=0.96; this.life-=0.018; }
  draw(ctx){
    ctx.save(); ctx.globalAlpha=Math.max(0,this.life);
    ctx.shadowBlur=8; ctx.shadowColor=this.c; ctx.fillStyle=this.c;
    ctx.font=`bold ${this.s}px Exo 2,sans-serif`; ctx.textAlign='center';
    ctx.fillText(this.t,this.x,this.y); ctx.restore();
  }
  get dead(){ return this.life<=0; }
}

// ================================================================
// PROJECTILE  — ИСПРАВЛЕН РАСЧЁТ ДАЛЬНОСТИ
// Ключевое: дальность считается от spawnX/spawnY, не от трейла
// ================================================================
class Proj {
  constructor(x,y,tx,ty,dmg,owner,o={}){
    this.x=x; this.y=y;
    this.spawnX=x; this.spawnY=y;   // ← фикс: точка спавна
    this.dmg=dmg; this.owner=owner;
    this.spd    = o.spd    ?? (owner==='player'?7.5:4.5);
    this.r      = o.r      ?? (owner==='player'?6:5);
    this.color  = o.color  ?? (owner==='player'?'#c97bff':'#ff6a40');
    this.target = o.target ?? null;
    this.homing = o.homing ?? 0.1;
    this.maxDist=o.maxDist??820;    // ← фикс: явная дальность
    this.trail=[]; this.dead=false; this._hit=false;
    const dx=tx-x,dy=ty-y,d=Math.sqrt(dx*dx+dy*dy)||1;
    this.vx=(dx/d)*this.spd; this.vy=(dy/d)*this.spd;
  }
  tick(particles,ftexts,player,enemies,game){
    if(this.dead)return;
    // Лёгкий homing
    if(this.target&&!this.target.dead){
      const dx=this.target.x-this.x,dy=this.target.y-this.y,d=Math.sqrt(dx*dx+dy*dy)||1;
      this.vx=lerp(this.vx,(dx/d)*this.spd,this.homing);
      this.vy=lerp(this.vy,(dy/d)*this.spd,this.homing);
    }
    this.trail.push({x:this.x,y:this.y});
    if(this.trail.length>8)this.trail.shift();
    this.x+=this.vx; this.y+=this.vy;
    if(game&&game.map&&game.map.pointInHills(this.x,this.y)){ this.dead=true; return; }

    if(!this._hit){
      if(this.owner==='player'){
        if(enemies) for(const e of enemies){
          if(e.dead)continue;
          const er=e.hitR!=null?e.hitR:e.radius;
          if(dist(this.x,this.y,e.x,e.y)<this.r+er){
            this._hit=true; this.dead=true;
            // передаём позицию источника → knockback направлен от игрока
            e.takeDamage(this.dmg,particles,ftexts,this.spawnX,this.spawnY);
            this._burst(particles,'#ff88ff'); break;
          }
        }
      } else {
        if(player&&!player.dead&&dist(this.x,this.y,player.x,player.y)<this.r+player.radius){
          this._hit=true; this.dead=true;
          const dealt=player.takeDamage(this.dmg);
          if(dealt>0){
            if(game&&game.stats) game.stats.totalTaken+=dealt;
            for(let i=0;i<5;i++) particles.push(mkP(player.x,player.y,{vx:rand(-3,3),vy:rand(-4,-1),size:rand(2,4),decay:0.07,color:'#ff4d6d'}));
          }
          this._burst(particles,'#ffaa60');
        }
      }
    }
    // Дальность от ТОЧКИ СПАВНА (ключевой фикс)
    if(dist(this.x,this.y,this.spawnX,this.spawnY)>this.maxDist) this.dead=true;
  }
  _burst(particles,c){
    for(let i=0;i<8;i++) particles.push(mkP(this.x,this.y,{vx:rand(-4,4),vy:rand(-4,4),size:rand(2,5),decay:rand(0.05,0.09),color:i%2?c:'#fff'}));
  }
  draw(ctx,cam){
    if(this.dead)return;
    const sx=this.x-cam.x,sy=this.y-cam.y;
    for(let i=0;i<this.trail.length;i++){
      const t=this.trail[i];
      ctx.save(); ctx.globalAlpha=(i/this.trail.length)*0.38; ctx.fillStyle=this.color;
      ctx.beginPath(); ctx.arc(t.x-cam.x,t.y-cam.y,Math.max(0.3,this.r*(i/this.trail.length)*0.6),0,PI2); ctx.fill(); ctx.restore();
    }
    ctx.save(); ctx.shadowBlur=14; ctx.shadowColor=this.color;
    const g=ctx.createRadialGradient(sx-1,sy-1,0.5,sx,sy,this.r);
    g.addColorStop(0,'#fff'); g.addColorStop(0.5,this.color); g.addColorStop(1,this.color+'77');
    ctx.fillStyle=g; ctx.beginPath(); ctx.arc(sx,sy,this.r,0,PI2); ctx.fill(); ctx.restore();
  }
}

// ── Камера ───────────────────────────────────────────────────────
class Camera {
  constructor(){ this.x=0;this.y=0;this.shake=0; }
  follow(obj,W,H){
    this.x=lerp(this.x,obj.x-W/2,0.1); this.y=lerp(this.y,obj.y-H/2,0.1);
    if(this.shake>0){this.x+=rand(-this.shake,this.shake);this.y+=rand(-this.shake,this.shake);this.shake-=0.5;}
  }
  doShake(a=8){ this.shake=a; }
}

// ── Препятствие (декоративное, только камни блокируют) ───────────
class Obstacle {
  constructor(x,y,w,h,type='rock',solid=false){
    this.x=x;this.y=y;this.w=w;this.h=h;this.type=type;this.solid=solid;
    this.cx=x+w/2;this.cy=y+h/2;this.colR=Math.min(w,h)*0.36;
  }
  blocks(px,py,pr){ return this.solid&&dist(px,py,this.cx,this.cy)<pr+this.colR; }
  draw(ctx,cam,stage=1){
    const sx=this.x-cam.x,sy=this.y-cam.y,W=ctx.canvas.width,H=ctx.canvas.height;
    if(sx+this.w<-30||sx>W+30||sy+this.h<-30||sy>H+30)return;
    ctx.save();
    const winter=stage===2;
    if(this.type==='rock'){
      if(winter){
        ctx.fillStyle='#c8d8e4';ctx.shadowBlur=10;ctx.shadowColor='#7098b044';
        ctx.beginPath();ctx.roundRect(sx,sy,this.w,this.h,5);ctx.fill();
        ctx.strokeStyle='#a0b8c8';ctx.lineWidth=1.5;ctx.stroke();
        ctx.fillStyle='rgba(255,255,255,0.6)';ctx.beginPath();ctx.roundRect(sx+3,sy+3,this.w*0.38,this.h*0.32,2);ctx.fill();
      } else {
        ctx.fillStyle='#4a5045';ctx.shadowBlur=10;ctx.shadowColor='#3d5c3444';
        ctx.beginPath();ctx.roundRect(sx,sy,this.w,this.h,5);ctx.fill();
        ctx.strokeStyle='#3d4538';ctx.lineWidth=1.5;ctx.stroke();
        ctx.fillStyle='#3d5c34';ctx.beginPath();ctx.roundRect(sx+3,sy+3,this.w*0.38,this.h*0.32,2);ctx.fill();
      }
    } else if(this.type==='ruin'){
      if(winter){
        ctx.fillStyle='#8898a8';ctx.shadowBlur=6;ctx.shadowColor='#6080a022';
        ctx.beginPath();ctx.roundRect(sx,sy,this.w,this.h,2);ctx.fill();
        ctx.strokeStyle='#c0d8e844';ctx.lineWidth=1;ctx.stroke();
        ctx.strokeStyle='#4a5868';ctx.lineWidth=1.5;ctx.setLineDash([3,2]);
        ctx.beginPath();ctx.moveTo(sx+this.w*0.3,sy+2);ctx.lineTo(sx+this.w*0.55,sy+this.h-2);ctx.stroke();
        ctx.globalAlpha=0.6;ctx.fillStyle='#a0c8e8';ctx.beginPath();ctx.arc(sx+this.w*0.5,sy+this.h*0.4,3,0,PI2);ctx.fill();ctx.globalAlpha=1;
      } else {
        ctx.fillStyle='#3d4045';ctx.shadowBlur=6;ctx.shadowColor='#9b7bb822';
        ctx.beginPath();ctx.roundRect(sx,sy,this.w,this.h,2);ctx.fill();
        ctx.strokeStyle='#c97bff28';ctx.lineWidth=1;ctx.stroke();
        ctx.strokeStyle='#2a2830';ctx.lineWidth=1.5;ctx.setLineDash([3,2]);
        ctx.beginPath();ctx.moveTo(sx+this.w*0.3,sy+2);ctx.lineTo(sx+this.w*0.55,sy+this.h-2);ctx.stroke();
        ctx.globalAlpha=0.5;ctx.fillStyle='#a88cd8';ctx.beginPath();ctx.arc(sx+this.w*0.5,sy+this.h*0.4,3,0,PI2);ctx.fill();ctx.globalAlpha=1;
      }
    } else {
      if(winter){
        ctx.fillStyle='#6088a8';ctx.shadowBlur=14;ctx.shadowColor='#88c0e866';
        ctx.beginPath();
        ctx.moveTo(sx+this.w/2,sy);ctx.lineTo(sx+this.w,sy+this.h*0.55);
        ctx.lineTo(sx+this.w*0.68,sy+this.h);ctx.lineTo(sx+this.w*0.32,sy+this.h);
        ctx.lineTo(sx,sy+this.h*0.55);ctx.closePath();ctx.fill();
        ctx.strokeStyle='#a8d0f044';ctx.lineWidth=1.2;ctx.stroke();
        ctx.globalAlpha=0.8;ctx.fillStyle='#d0e8ff';
        ctx.beginPath();ctx.arc(sx+this.w*0.42,sy+this.h*0.35,3,0,PI2);ctx.fill();ctx.globalAlpha=1;
      } else {
        ctx.fillStyle='#2a2840';ctx.shadowBlur=14;ctx.shadowColor='#88a8ff66';
        ctx.beginPath();
        ctx.moveTo(sx+this.w/2,sy);ctx.lineTo(sx+this.w,sy+this.h*0.55);
        ctx.lineTo(sx+this.w*0.68,sy+this.h);ctx.lineTo(sx+this.w*0.32,sy+this.h);
        ctx.lineTo(sx,sy+this.h*0.55);ctx.closePath();ctx.fill();
        ctx.strokeStyle='#88a8ff44';ctx.lineWidth=1.2;ctx.stroke();
        ctx.globalAlpha=0.7;ctx.fillStyle='#a8c8ff';
        ctx.beginPath();ctx.arc(sx+this.w*0.42,sy+this.h*0.35,3,0,PI2);ctx.fill();ctx.globalAlpha=1;
      }
    }
    ctx.restore();
  }
}

// ── Портал ───────────────────────────────────────────────────────
class Portal {
  constructor(x,y){ this.x=x;this.y=y;this.r=34;this.ph=0;this.active=true; }
  tick(){ this.ph+=0.04; }
  overlaps(p){ return this.active&&dist(this.x,this.y,p.x,p.y)<this.r+p.radius-6; }
  draw(ctx,cam){
    if(!this.active)return;
    const sx=this.x-cam.x,sy=this.y-cam.y;
    ctx.save();
    const og=ctx.createRadialGradient(sx,sy,0,sx,sy,this.r*2.2);
    og.addColorStop(0,'rgba(110,198,255,0.28)');og.addColorStop(1,'transparent');
    ctx.fillStyle=og;ctx.beginPath();ctx.arc(sx,sy,this.r*2.2,0,PI2);ctx.fill();ctx.restore();
    ctx.save();ctx.shadowBlur=26;ctx.shadowColor='#6ec6ff';
    const pulse=this.r+Math.sin(this.ph*2)*3;
    const ig=ctx.createRadialGradient(sx,sy,0,sx,sy,pulse);
    ig.addColorStop(0,'#fff');ig.addColorStop(0.3,'#6ec6ff');ig.addColorStop(0.7,'#2070c0');ig.addColorStop(1,'#1040a0');
    ctx.fillStyle=ig;ctx.beginPath();ctx.arc(sx,sy,pulse,0,PI2);ctx.fill();ctx.restore();
    ctx.save();ctx.strokeStyle='#6ec6ff';ctx.lineWidth=1.5;ctx.globalAlpha=0.6;ctx.shadowBlur=7;ctx.shadowColor='#6ec6ff';
    for(let i=0;i<6;i++){
      const a=(i/6)*PI2+this.ph;
      ctx.beginPath();ctx.arc(sx+Math.cos(a)*(this.r+13),sy+Math.sin(a)*(this.r+13),3,0,PI2);ctx.stroke();
    }
    ctx.restore();
    ctx.save();ctx.globalAlpha=0.8+Math.sin(this.ph*3)*0.2;
    ctx.font='bold 12px Exo 2,sans-serif';ctx.textAlign='center';ctx.fillStyle='#6ec6ff';ctx.shadowBlur=6;ctx.shadowColor='#6ec6ff';
    ctx.fillText('🌀 ПОРТАЛ',sx,sy+this.r+19);ctx.restore();
  }
}

// ── Карта ────────────────────────────────────────────────────────
class GameMap {
  constructor(stage=1){
    this.stage=stage;this.islandR=1400;this.cx=2000;this.cy=2000;
    this.obstacles=[];this.deco=[];this.hills=[];this.streams=[];
    if(stage===1){
      this.zones=[{r:400,c:'#1e5235'},{r:800,c:'#163d28'},{r:1200,c:'#0f2e1c'},{r:1400,c:'#0a1f12'}];
      this.waterC='#0a1828';this.rippC='#7eb8d8';this.streamC='#1a4060';
      this._genHills();this._genStreams();
    } else {
      // Зимняя карта: снег, лёд
      this.zones=[{r:400,c:'#e8f4f8'},{r:800,c:'#c8dce8'},{r:1200,c:'#98b8c8'},{r:1400,c:'#6088a0'}];
      this.waterC='#0c1824';this.rippC='#70b0d8';this.streamC='#2a6088';
      this._genHills();this._genStreams();
    }
    this._genDeco();this._genObs();
  }
  _genHills(){
    const n=Math.max(5,Math.floor(4*1.3));
    for(let i=0;i<n;i++){
      const a=rand(0,PI2),r=rand(280,this.islandR-280);
      const x=this.cx+Math.cos(a)*r,y=this.cy+Math.sin(a)*r;
      if(dist(x,y,this.cx,this.cy)>450){
        const size=randInt(52,88);
        this.hills.push({x,y,w:size,h:Math.floor(size*0.58)});
      }
    }
  }
  _genStreams(){
    const P=[];const n=14;
    for(let s=0;s<2;s++){
      const a0=rand(0,PI2),r0=rand(350,600),a1=a0+rand(-1.2,1.2),r1=rand(700,1100);
      const path=[{x:this.cx+Math.cos(a0)*r0,y:this.cy+Math.sin(a0)*r0}];
      for(let i=1;i<=n;i++){
        const t=i/n;const a=a0+(a1-a0)*t+rand(-0.15,0.15),r=r0+(r1-r0)*t+rand(-40,40);
        let x=this.cx+Math.cos(a)*r,y=this.cy+Math.sin(a)*r;
        if(dist(x,y,this.cx,this.cy)>this.islandR-30){x=this.cx+(x-this.cx)*0.95;y=this.cy+(y-this.cy)*0.95;}
        path.push({x,y});
      }
      this.streams.push(path);
    }
  }
  isOnIsland(x,y){ return dist(x,y,this.cx,this.cy)<this.islandR; }
  pointInHills(px,py){
    for(const h of this.hills){
      const e=(px-h.x)*(px-h.x)/(h.w*h.w)+(py-h.y)*(py-h.y)/(h.h*h.h);
      if(e<=1)return true;
    }
    return false;
  }
  segmentCrossesHill(x1,y1,x2,y2){
    const N=18;
    for(let i=0;i<=N;i++){
      const t=i/N;
      const px=x1+t*(x2-x1),py=y1+t*(y2-y1);
      if(this.pointInHills(px,py))return true;
    }
    return false;
  }
  blocksMove(px,py,pr){
    for(const o of this.obstacles){if(o.blocks(px,py,pr))return true;}
    if(this.pointInHills(px,py))return true;
    const TREE_R=12;
    for(const d of this.deco){if(d.type==='tree'&&dist(px,py,d.x,d.y)<pr+TREE_R)return true;}
    return false;
  }
  _genDeco(){
    for(let i=0;i<260;i++){
      const a=rand(0,PI2),r=rand(80,this.islandR-60);
      const t=Math.random();
      const wantTree=t<0.26;
      const canTree=wantTree&&r>380;
      const type=canTree?'tree':t<0.85?'stone':'magic_glow';
      this.deco.push({x:this.cx+Math.cos(a)*r,y:this.cy+Math.sin(a)*r,type,sz:type==='magic_glow'?rand(0.8,1.5):rand(0.7,1.3)});
    }
    const treeCount=this.deco.filter(x=>x.type==='tree').length;
    if(treeCount<15){
      for(let i=treeCount;i<15;i++){
        const a=rand(0,PI2),r=rand(400,this.islandR-120);
        this.deco.push({x:this.cx+Math.cos(a)*r,y:this.cy+Math.sin(a)*r,type:'tree',sz:rand(0.7,1.3)});
      }
    }
  }
  _genObs(){
    const typs=['rock','rock','ruin','crystal'];
    for(let att=0,placed=0;att<300&&placed<24;att++){
      const a=rand(0,PI2),r=rand(220,this.islandR-160);
      const x=this.cx+Math.cos(a)*r,y=this.cy+Math.sin(a)*r;
      if(!this.isOnIsland(x,y))continue;
      if(dist(x,y,this.cx,this.cy)<290)continue;
      let near=false;
      for(const o of this.obstacles){if(dist(x,y,o.cx,o.cy)<100){near=true;break;}}
      if(near)continue;
      const type=typs[randInt(0,typs.length-1)];
      const w=randInt(22,44),h=randInt(16,34);
      this.obstacles.push(new Obstacle(x-w/2,y-h/2,w,h,type,false));
      placed++;
    }
  }
  draw(ctx,cam,playerY=1e9){
    const W=ctx.canvas.width,H=ctx.canvas.height,cx=this.cx-cam.x,cy=this.cy-cam.y;
    const pix=this.stage===1||this.stage===2;
    if(pix)ctx.save(),ctx.imageSmoothingEnabled=false;
    ctx.fillStyle=this.waterC;ctx.fillRect(0,0,W,H);
    ctx.save();ctx.globalAlpha=0.05;
    for(let i=0;i<6;i++){ctx.strokeStyle=this.rippC;ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(cx,cy,this.islandR*1.1+i*80,0,PI2);ctx.stroke();}
    ctx.restore();
    const zoneShadow=this.stage===1?'#2a6a3a':this.stage===2?'#5a8aa8':'#1a3a5a';
    for(let zi=this.zones.length-1;zi>=0;zi--){
      ctx.save();ctx.shadowBlur=pix?8:22;ctx.shadowColor=zoneShadow;ctx.fillStyle=this.zones[zi].c;
      ctx.beginPath();ctx.arc(cx,cy,this.zones[zi].r,0,PI2);ctx.fill();ctx.restore();
    }
    if(this.hills.length){
      ctx.save();
      for(const h of this.hills){
        const sx=h.x-cam.x,sy=h.y-cam.y;
        if(sx+h.w<-40||sx>W+40||sy+h.h<-40||sy>H+40)continue;
        if(this.stage===1){
          const g=ctx.createRadialGradient(sx,sy-h.h*0.5,0,sx,sy,h.w*1.4);
          g.addColorStop(0,'#3d7a4a');g.addColorStop(0.5,'#2a5c35');g.addColorStop(0.9,'#1a3d24');g.addColorStop(1,'#0f2818');
          ctx.fillStyle=g;ctx.beginPath();ctx.ellipse(sx,sy,h.w*0.98,h.h*0.98,0,0,PI2);ctx.fill();
          ctx.fillStyle='rgba(255,255,255,0.08)';ctx.beginPath();ctx.ellipse(sx-h.w*0.2,sy-h.h*0.45,h.w*0.3,h.h*0.35,0,0,PI2);ctx.fill();
        } else {
          const g=ctx.createRadialGradient(sx,sy-h.h*0.5,0,sx,sy,h.w*1.4);
          g.addColorStop(0,'#e8f4fc');g.addColorStop(0.45,'#b8d4e8');g.addColorStop(0.85,'#7898b0');g.addColorStop(1,'#506878');
          ctx.fillStyle=g;ctx.beginPath();ctx.ellipse(sx,sy,h.w*0.98,h.h*0.98,0,0,PI2);ctx.fill();
          ctx.fillStyle='rgba(255,255,255,0.35)';ctx.beginPath();ctx.ellipse(sx-h.w*0.2,sy-h.h*0.45,h.w*0.3,h.h*0.35,0,0,PI2);ctx.fill();
        }
      }
      ctx.restore();
    }
    if(this.streams.length&&this.streamC){
      ctx.save();ctx.fillStyle=this.streamC;
      const step=14;const bw=22;const bh=18;
      for(const path of this.streams){
        for(let i=0;i<path.length-1;i++){
          const ax=path[i].x-cam.x,ay=path[i].y-cam.y,bx=path[i+1].x-cam.x,by=path[i+1].y-cam.y;
          const dx=bx-ax,dy=by-ay,len=Math.sqrt(dx*dx+dy*dy)||1;
          const n=Math.max(1,Math.ceil(len/step));
          for(let j=0;j<=n;j++){
            const t=j/n;const px=ax+dx*t,py=ay+dy*t;
            if(px+bw/2>-20&&px-bw/2<W+20&&py+bh/2>-20&&py-bh/2<H+20)ctx.fillRect(px-bw/2,py-bh/2,bw,bh);
          }
        }
      }
      ctx.restore();
    }
    ctx.save();
    const edgeGlow=this.stage===1?'rgba(180,220,140,0.08)':this.stage===2?'rgba(200,230,255,0.1)':'rgba(110,198,255,0.12)';
    const sg=ctx.createRadialGradient(cx,cy,this.islandR-50,cx,cy,this.islandR+36);
    sg.addColorStop(0,edgeGlow);sg.addColorStop(1,'transparent');
    ctx.fillStyle=sg;ctx.beginPath();ctx.arc(cx,cy,this.islandR+36,0,PI2);ctx.fill();ctx.restore();
    for(const d of this.deco){
      const sx=d.x-cam.x,sy=d.y-cam.y;
      if(sx<-100||sx>W+100||sy<-100||sy>H+100)continue;
      ctx.save();
      if(d.type==='tree'){
        const drawCrown=d.y<=playerY;
        const mul=pix?2.8:2.5;
        const tw2=Math.floor(8*mul);const th2=Math.floor(12*mul);const fw=Math.floor(28*mul);
        ctx.fillStyle=this.stage===1?'#3d2817':'#5a6570';
        ctx.fillRect(sx-tw2/2,sy-th2,tw2,th2);
        if(drawCrown){
          if(this.stage===1){
            ctx.shadowBlur=6;ctx.shadowColor='#2d6b38';
            ctx.fillStyle='#1e5c28';
            ctx.beginPath();ctx.moveTo(sx,sy-th2-fw);ctx.lineTo(sx-fw/2,sy-th2);ctx.lineTo(sx+fw/2,sy-th2);ctx.closePath();ctx.fill();
            ctx.fillStyle='#2d6b38';
            ctx.beginPath();ctx.moveTo(sx,sy-th2-fw*0.5);ctx.lineTo(sx-fw*0.4,sy-th2);ctx.lineTo(sx+fw*0.4,sy-th2);ctx.closePath();ctx.fill();
            ctx.fillStyle='#5a9c62';
            ctx.beginPath();ctx.moveTo(sx,sy-th2-fw*0.25);ctx.lineTo(sx-fw*0.22,sy-th2);ctx.lineTo(sx+fw*0.22,sy-th2);ctx.closePath();ctx.fill();
          } else {
            ctx.shadowBlur=6;ctx.shadowColor='#98b8c8';
            ctx.fillStyle='#6a98a8';
            ctx.beginPath();ctx.moveTo(sx,sy-th2-fw);ctx.lineTo(sx-fw/2,sy-th2);ctx.lineTo(sx+fw/2,sy-th2);ctx.closePath();ctx.fill();
            ctx.fillStyle='#98b8c8';
            ctx.beginPath();ctx.moveTo(sx,sy-th2-fw*0.5);ctx.lineTo(sx-fw*0.4,sy-th2);ctx.lineTo(sx+fw*0.4,sy-th2);ctx.closePath();ctx.fill();
            ctx.fillStyle='#e0f0f8';
            ctx.beginPath();ctx.moveTo(sx,sy-th2-fw*0.25);ctx.lineTo(sx-fw*0.22,sy-th2);ctx.lineTo(sx+fw*0.22,sy-th2);ctx.closePath();ctx.fill();
          }
        }
      } else if(d.type==='magic_glow'){
        const glowC=this.stage===1?'#a8e6a0':this.stage===2?'#88c8e8':'#88b8ff';
        const glowC2=this.stage===1?'#c8f0b8':this.stage===2?'#b8e0f8':'#a0c8ff';
        const glowC3=this.stage===1?'#e8ffe0':this.stage===2?'#d8f0ff':'#c0d8ff';
        ctx.shadowBlur=12;ctx.shadowColor=glowC;
        ctx.globalAlpha=0.7+Math.sin(d.x*0.02+d.y*0.02)*0.15;
        ctx.fillStyle=glowC2;ctx.beginPath();ctx.arc(sx,sy,6*d.sz,0,PI2);ctx.fill();
        ctx.fillStyle=glowC3;ctx.beginPath();ctx.arc(sx,sy,3*d.sz,0,PI2);ctx.fill();
        ctx.globalAlpha=1;
      } else {
        const stoneC=this.stage===1?'#4a4538':this.stage===2?'#d0e0e8':'#252d40';
        const stoneC2=this.stage===1?'#5c5744':this.stage===2?'#e8f0f4':'#2e3648';
        ctx.fillStyle=stoneC;ctx.shadowBlur=pix?2:6;ctx.shadowColor=this.stage===1?'#3d5c3422':this.stage===2?'#88a8c822':'#6ec6ff22';
        if(pix){ctx.fillRect(sx-8,sy-6,16,12);ctx.fillStyle=stoneC2;ctx.fillRect(sx-4,sy-4,8,6);}
        else{ctx.beginPath();ctx.ellipse(sx,sy,13*d.sz,8*d.sz,0.3,0,PI2);ctx.fill();ctx.fillStyle=stoneC2;ctx.beginPath();ctx.ellipse(sx-3*d.sz,sy-2*d.sz,5*d.sz,3.5*d.sz,0.1,0,PI2);ctx.fill();}
      }
      ctx.restore();
    }
    for(const o of this.obstacles)o.draw(ctx,cam,this.stage);
    if(pix)ctx.restore();
    const gridC=this.stage===1?'#7eb87e':this.stage===2?'#88a8c8':'#6ec6ff';
    ctx.save();ctx.globalAlpha=0.02;ctx.strokeStyle=gridC;ctx.lineWidth=1;
    const ts=pix?32:64,x0=Math.floor(cam.x/ts)*ts,y0=Math.floor(cam.y/ts)*ts;
    for(let gx=x0;gx<cam.x+W+ts;gx+=ts){ctx.beginPath();ctx.moveTo(gx-cam.x,0);ctx.lineTo(gx-cam.x,H);ctx.stroke();}
    for(let gy=y0;gy<cam.y+H+ts;gy+=ts){ctx.beginPath();ctx.moveTo(0,gy-cam.y);ctx.lineTo(W,gy-cam.y);ctx.stroke();}
    ctx.restore();
  }
  drawTreeCrownsInFront(ctx,cam,playerY){
    const W=ctx.canvas.width,H=ctx.canvas.height;
    const pix=this.stage===1||this.stage===2;
    if(pix)ctx.save(),ctx.imageSmoothingEnabled=false;
    const mul=pix?2.8:2.5;const th=Math.floor(12*mul);const fw=Math.floor(28*mul);
    for(const d of this.deco){
      if(d.type!=='tree'||d.y<=playerY)continue;
      const sx=d.x-cam.x,sy=d.y-cam.y;
      if(sx<-80||sx>W+80||sy<-80||sy>H+80)continue;
      ctx.save();
      if(this.stage===1){
        ctx.shadowBlur=6;ctx.shadowColor='#2d6b38';
        ctx.fillStyle='#1e5c28';ctx.beginPath();ctx.moveTo(sx,sy-th-fw);ctx.lineTo(sx-fw/2,sy-th);ctx.lineTo(sx+fw/2,sy-th);ctx.closePath();ctx.fill();
        ctx.fillStyle='#2d6b38';ctx.beginPath();ctx.moveTo(sx,sy-th-fw*0.5);ctx.lineTo(sx-fw*0.4,sy-th);ctx.lineTo(sx+fw*0.4,sy-th);ctx.closePath();ctx.fill();
        ctx.fillStyle='#5a9c62';ctx.beginPath();ctx.moveTo(sx,sy-th-fw*0.25);ctx.lineTo(sx-fw*0.22,sy-th);ctx.lineTo(sx+fw*0.22,sy-th);ctx.closePath();ctx.fill();
      } else {
        ctx.shadowBlur=6;ctx.shadowColor='#98b8c8';
        ctx.fillStyle='#6a98a8';ctx.beginPath();ctx.moveTo(sx,sy-th-fw);ctx.lineTo(sx-fw/2,sy-th);ctx.lineTo(sx+fw/2,sy-th);ctx.closePath();ctx.fill();
        ctx.fillStyle='#98b8c8';ctx.beginPath();ctx.moveTo(sx,sy-th-fw*0.5);ctx.lineTo(sx-fw*0.4,sy-th);ctx.lineTo(sx+fw*0.4,sy-th);ctx.closePath();ctx.fill();
        ctx.fillStyle='#e0f0f8';ctx.beginPath();ctx.moveTo(sx,sy-th-fw*0.25);ctx.lineTo(sx-fw*0.22,sy-th);ctx.lineTo(sx+fw*0.22,sy-th);ctx.closePath();ctx.fill();
      }
      ctx.restore();
    }
    if(pix)ctx.restore();
  }
}

// ── Способности ──────────────────────────────────────────────────
const ADEFS={
  superstrike:{id:'superstrike',name:'Суперудар', icon:'⚡',cd:15,color:'#ffee60'},
  shield:     {id:'shield',     name:'Щит',        icon:'🛡️',cd:25,color:'#60c0ff'},
  freeze:     {id:'freeze',     name:'Заморозка', icon:'❄️',cd:30,color:'#a0e8ff'},
  dash:       {id:'dash',       name:'Рывок',      icon:'🔮',cd:12,color:'#c97bff'},
};
const AKEYS=Object.keys(ADEFS);
const SLOTS=['q','e','r'];
const UPG_MAX={attack:8,health:6,speed:5,range:5,regen:6};
const UPG_MAX_STAGE2={attack:12,health:9,speed:7,range:7,regen:8};
function getUpgMax(stage,key){return (stage===2?UPG_MAX_STAGE2:UPG_MAX)[key];}
const MAX_RANGE=260;

// ================================================================
// PLAYER
// ================================================================
class Player {
  constructor(map){
    this.map=map;this.x=map.cx;this.y=map.cy;this.radius=16;
    this.maxHp=110;this.hp=110;this.spd=2.8;this.atkPow=16;this.atkRange=120;
    this.atkCD=65;this.atkT=0;
    this.level=1;this.exp=0;this.expNext=100;this.mana=0;this.kills=0;
    this.upg={attack:0,health:0,speed:0,range:0,regen:0};
    this.regenT=0;this.gp=0;this.rp=0;this.inv=0;this.trail=[];this.dead=false;
    this.nickname='Маг';this.avatar='🧙';this.ballColor='#c97bff';
    this._fireAuraT=0;this._atkSpeedT=0;this._atkSpeedMul=1;this._heartRevive=false;
    this.slots={q:null,e:null,r:null};this.cds={q:0,e:0,r:0};
    this.fx={superNext:false,shieldT:0};
    this.stunT=0;this.slowT=0;
    // ── Анимация атаки ──────────────────────────────────────────────
    this.atkAnim={t:0,dur:16,angle:0}; // t: таймер кадров анимации свинга
    this.atkScale=1.0;                  // scale-пульс тела при ударе
  }
  grantAbility(id){
    if(Object.values(this.slots).includes(id))return;
    for(const s of SLOTS){
      if(!this.slots[s]){this.slots[s]=id;notify(`${ADEFS[id].icon} ${ADEFS[id].name}! [${s.toUpperCase()}]`,ADEFS[id].color);return;}
    }
    const s=SLOTS[randInt(0,2)];this.slots[s]=id;
    notify(`${ADEFS[id].icon} ${ADEFS[id].name} → ${s.toUpperCase()}!`,ADEFS[id].color);
  }
  useAbility(slot,input,enemies,particles){
    const id=this.slots[slot];
    if(!id)return;
    if(this.cds[slot]>0)return;
    const def=ADEFS[id];this.cds[slot]=def.cd*60;
    switch(id){
      case 'superstrike':this.fx.superNext=true;break;
      case 'shield':     this.fx.shieldT=5*60;break;
      case 'freeze':     this._freeze(enemies,particles);break;
      case 'dash':       this._dash(input,particles);break;
    }
    for(let i=0;i<14;i++) particles.push(mkP(this.x,this.y,{vx:rand(-5,5),vy:rand(-5,5),size:rand(3,7),decay:0.05,color:def.color}));
  }
  _freeze(enemies,particles){
    let n=0;
    for(const e of enemies){
      if(!e.dead&&dist(this.x,this.y,e.x,e.y)<300){
        e.frozenT=3*60;n++;
        for(let i=0;i<6;i++) particles.push(mkP(e.x,e.y,{vx:rand(-2,2),vy:rand(-2,2),size:rand(2,4),decay:0.04,color:'#a0e8ff'}));
      }
    }
    }
  _dash(input,particles){
    let dx=input.dx,dy=input.dy,len=Math.sqrt(dx*dx+dy*dy);
    if(len<0.01){dx=0;dy=-1;}else{dx/=len;dy/=len;}
    const cr=this.radius*0.7;
    let ok=false;
    for(let s=10;s>0;s--){
      const tx=this.x+dx*180*(s/10),ty=this.y+dy*180*(s/10);
      if(this.map.isOnIsland(tx,ty)&&!this.map.blocksMove(tx,ty,cr)){this.x=tx;this.y=ty;ok=true;break;}
    }
    if(!ok){this.x+=dx*18;this.y+=dy*18;}
    for(let i=0;i<16;i++) particles.push(mkP(this.x,this.y,{vx:rand(-4,4),vy:rand(-4,4),size:rand(2,6),decay:0.06,color:'#c97bff'}));
  }
  takeDamage(amt){
    if(this.inv>0||this.dead)return 0;
    if(this.fx.shieldT>0){this.inv=20;return 0;}
    this.hp-=amt;
    if(this.hp<=0&&this._heartRevive){ this._heartRevive=false; this.hp=this.maxHp; this.inv=120; if(_audio()&&audio) audio.playSfx('pickup'); notify('❤️ Воскрешение!','#ff6080'); return amt; }
    this.inv=45;
    if(_audio()&&audio) audio.playSfx('damage');
    if(this.hp<=0){this.hp=0;this.dead=true;}
    return amt;
  }
  heal(a){this.hp=Math.min(this.maxHp,this.hp+a);}
  gainExp(a){
    this.exp+=a;
    while(this.exp>=this.expNext){this.exp-=this.expNext;this._lvlUp();}
  }
  _lvlUp(){
    this.level++;this.expNext=Math.floor(this.expNext*1.38);this.maxHp+=10;this.hp=Math.min(this.maxHp,this.hp+10);
    notify(`🎉 Уровень ${this.level}! +10 HP`,'#ffd060');
  }
  applyUpg(key){
    const cap=getUpgMax(this.map.stage,key);
    if(this.upg[key]>=cap)return'maxed';
    const cost=adminMode?0:this._cost(key);
    if(this.mana<cost)return'nomana';
    this.mana-=cost;this.upg[key]++;
    switch(key){
      case'attack':this.atkPow+=5;break;
      case'health':this.maxHp+=25;this.hp+=15;break;
      case'speed': this.spd=Math.min(this.spd+0.25,5.5);break;
      case'range': this.atkRange=Math.min(this.atkRange+18,MAX_RANGE);break;
    }
    return'ok';
  }
  _cost(key){const b={attack:20,health:18,speed:14,range:16,regen:12};return Math.floor(b[key]*Math.pow(1.32,this.upg[key]));}
  get regenAmt(){return this.upg.regen*0.9;}

  tick(input,enemies,particles,ftexts,projs,game){
    if(this.dead)return;
    this.gp+=0.06;this.rp+=0.035;
    if(this.inv>0)this.inv--;
    if(this.stunT>0){this.stunT--;return;}
    if(this.fx.shieldT>0)this.fx.shieldT--;
    if(this.slowT>0)this.slowT--;
    for(const s of SLOTS)if(this.cds[s]>0)this.cds[s]--;
    if(this.regenAmt>0){
      this.regenT++;
      if(this.regenT>=150){
        this.regenT=0;
        this.heal(this.regenAmt);
      }
    }

    // ── ДВИЖЕНИЕ (e.code WASD) ──────────────────────────────
    let dx=input.dx,dy=input.dy;
    const len=Math.sqrt(dx*dx+dy*dy);
    if(len>0.01){dx/=len;dy/=len;}
    const spd=this.slowT>0?this.spd*0.45:this.spd;
    if(len>0.01){
      const cr=this.radius*0.68;
      const nx=this.x+dx*spd,ny=this.y+dy*spd;
      if(this.map.isOnIsland(nx,this.y)&&!this.map.blocksMove(nx,this.y,cr))this.x=nx;
      if(this.map.isOnIsland(this.x,ny)&&!this.map.blocksMove(this.x,ny,cr))this.y=ny;
      this.trail.push({x:this.x,y:this.y,life:0.6});
      if(this.trail.length>22)this.trail.shift();
      if(Math.random()<0.12) particles.push(mkP(this.x,this.y,{vx:rand(-0.8,0.8),vy:rand(-0.8,0.8),size:rand(1.5,3),decay:0.07,color:'#c97bff'}));
    }
    for(let i=this.trail.length-1;i>=0;i--){ this.trail[i].life-=0.04; if(this.trail[i].life<=0)this.trail.splice(i,1); }
    const de=dist(this.x,this.y,this.map.cx,this.map.cy);
    if(de>this.map.islandR-28){
      const ang=Math.atan2(this.y-this.map.cy,this.x-this.map.cx);
      this.x=this.map.cx+Math.cos(ang)*(this.map.islandR-30);
      this.y=this.map.cy+Math.sin(ang)*(this.map.islandR-30);
    }

    // ── АВТО-АТАКА ──────────────────────────────────────────────────
    // Тикаем анимацию свинга независимо от КД (не блокирует цикл)
    if(this.atkAnim.t>0) this.atkAnim.t--;
    if(this.atkScale>1) this.atkScale=Math.max(1, this.atkScale-0.035);

    if(this._fireAuraT>0){ this._fireAuraT--; if(this._fireAuraT%30===1&&enemies.length){ const auraDmg=8; for(const e of enemies){ if(e.dead)continue; if(dist(this.x,this.y,e.x,e.y)<85){ e.takeDamage(auraDmg,particles,ftexts,this.x,this.y); if(game&&game.stats) game.stats.totalDealt+=auraDmg; } } } }
    if(this._atkSpeedT>0){ this._atkSpeedT--; }
    const effectiveCD=this._atkSpeedT>0?Math.max(20,Math.floor(this.atkCD/this._atkSpeedMul)):this.atkCD;
    if(this.atkT>0)this.atkT--;
    if(this.atkT<=0&&enemies.length>0){
      let best=null,bd=this.atkRange;
      for(const e of enemies){
        if(e.dead)continue;
        const d=dist(this.x,this.y,e.x,e.y);
        if(d<bd){bd=d;best=e;}
      }
      if(best){
        if(typeof game!=='undefined'&&game.map&&game.map.segmentCrossesHill(this.x,this.y,best.x,best.y)){ this.atkT=0; }
        else {
          this.atkT=effectiveCD;
          const dmg=this.fx.superNext?this.atkPow*3:this.atkPow;
          const isSuperHit=this.fx.superNext;
          if(isSuperHit)this.fx.superNext=false;
          const ang=Math.atan2(best.y-this.y,best.x-this.x);
          this.atkAnim={t:this.atkAnim.dur,dur:16,angle:ang};
          this.atkScale=isSuperHit?1.38:1.22;
          const pspd=(typeof game!=='undefined'&&game.getDifficultyMultiplier)?game.getDifficultyMultiplier().projSpd:1;
          projs.push(new Proj(this.x,this.y,best.x,best.y,dmg,'player',
            {spd:7.5*pspd,r:isSuperHit?12:5,color:isSuperHit?'#ffee60':(this.ballColor||'#c97bff'),
             fromX:this.x,fromY:this.y}));
          if(_audio()&&audio) audio.playSfx('attack');
        }
      }
    }
  }

  draw(ctx,cam){
    const sx=this.x-cam.x,sy=this.y-cam.y;
    ctx.save();ctx.globalAlpha=0.22;ctx.fillStyle='#000';
    ctx.beginPath();ctx.ellipse(sx,sy+this.radius+4,this.radius*0.75,4,0,0,PI2);ctx.fill();ctx.restore();
    for(const t of this.trail){
      ctx.save();ctx.globalAlpha=t.life*0.24;ctx.shadowBlur=4;ctx.shadowColor='#c97bff';ctx.fillStyle='#c97bff';
      ctx.beginPath();ctx.arc(t.x-cam.x,t.y-cam.y,this.radius*0.36*t.life,0,PI2);ctx.fill();ctx.restore();
    }
    if(this.inv>0&&Math.floor(this.inv/4)%2===0)return;
    if(this.stunT>0){
      ctx.save();ctx.strokeStyle='#ffee60';ctx.lineWidth=2;ctx.globalAlpha=0.75;
      ctx.setLineDash([4,4]);ctx.beginPath();ctx.arc(sx,sy,this.radius+12,0,PI2);ctx.stroke();ctx.restore();
    }
    // Радиус атаки (оставляем мягкий круг, без волны удара)
    const rp=this.atkRange+Math.sin(this.rp*2)*4;
    ctx.save();
    const rg=ctx.createRadialGradient(sx,sy,0,sx,sy,rp);
    rg.addColorStop(0,'transparent');rg.addColorStop(0.75,'rgba(110,198,255,0.04)');rg.addColorStop(1,'rgba(110,198,255,0.18)');
    ctx.fillStyle=rg;ctx.beginPath();ctx.arc(sx,sy,rp,0,PI2);ctx.fill();
    ctx.strokeStyle='#6ec6ff';ctx.lineWidth=1;ctx.globalAlpha=0.2;
    ctx.setLineDash([7,5]);ctx.lineDashOffset=-this.rp*11;
    ctx.beginPath();ctx.arc(sx,sy,rp,0,PI2);ctx.stroke();ctx.restore();

    // ── Суперудар: расширяющееся кольцо + молниеподобная вспышка ──
    if(this.atkAnim.t>0&&this.atkScale>1.3){
      const prog=1-this.atkAnim.t/this.atkAnim.dur;
      const ringR=30+prog*90;const alpha=(1-prog)*0.85;
      ctx.save();
      ctx.strokeStyle='#ffee60';ctx.lineWidth=4*(1-prog)+2;ctx.globalAlpha=alpha;
      ctx.shadowBlur=25;ctx.shadowColor='#ffee60';ctx.beginPath();ctx.arc(sx,sy,ringR,0,PI2);ctx.stroke();
      ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.globalAlpha=alpha*0.7;ctx.beginPath();ctx.arc(sx,sy,ringR*0.6,0,PI2);ctx.stroke();
      const flashX=sx+Math.cos(this.atkAnim.angle)*ringR*0.9,flashY=sy+Math.sin(this.atkAnim.angle)*ringR*0.9;
      ctx.fillStyle='#fff';ctx.globalAlpha=alpha*(1-prog);ctx.shadowBlur=40;ctx.shadowColor='#ffee60';
      ctx.beginPath();ctx.arc(flashX,flashY,12*(1-prog)+4,0,PI2);ctx.fill();
      ctx.restore();
    }

    // Гало
    const grd=ctx.createRadialGradient(sx,sy,0,sx,sy,26+Math.sin(this.gp)*4);
    grd.addColorStop(0,'rgba(201,123,255,0.5)');grd.addColorStop(0.4,'rgba(110,198,255,0.18)');grd.addColorStop(1,'transparent');
    ctx.save();ctx.fillStyle=grd;ctx.beginPath();ctx.arc(sx,sy,26+Math.sin(this.gp)*4,0,PI2);ctx.fill();ctx.restore();
    if(this.fx.shieldT>0){
      ctx.save();ctx.strokeStyle='#60c0ff';ctx.lineWidth=2.5;ctx.globalAlpha=0.72;ctx.shadowBlur=12;ctx.shadowColor='#60c0ff';
      ctx.beginPath();ctx.arc(sx,sy,this.radius+10,0,PI2);ctx.stroke();ctx.restore();
    }

    // ── ТЕЛО — scale-пульс при атаке ────────────────────────────────
    const sc=this.atkScale; // >1 сразу после удара, плавно возвращается к 1
    ctx.save();
    ctx.translate(sx,sy);
    ctx.scale(sc,sc);
    ctx.shadowBlur=18+(sc-1)*55;
    ctx.shadowColor=sc>1.25?'#ffee60':(this.ballColor||'#c97bff');
    const bc=this.ballColor||'#c97bff';
    const bg=ctx.createRadialGradient(-4,-4,1,0,0,this.radius);
    bg.addColorStop(0,'#fff');
    bg.addColorStop(0.4,sc>1.25?'#ffe060':bc);
    bg.addColorStop(1,'#1a1528');
    ctx.fillStyle=bg;ctx.beginPath();ctx.arc(0,0,this.radius,0,PI2);ctx.fill();
    // Вращающееся кольцо
    ctx.strokeStyle='#6ec6ff';ctx.lineWidth=1.4;ctx.globalAlpha=0.48;
    ctx.setLineDash([4,4]);ctx.lineDashOffset=this.gp*5;
    ctx.beginPath();ctx.arc(0,0,this.radius+7,0,PI2);ctx.stroke();
    ctx.restore();

    // HP bar
    const bw=38,bh=5,bx=sx-bw/2,by=sy-this.radius-13;
    ctx.fillStyle='rgba(0,0,0,0.5)';ctx.beginPath();ctx.roundRect(bx,by,bw,bh,2);ctx.fill();
    ctx.save();ctx.shadowBlur=5;ctx.shadowColor='#ff4d6d';ctx.fillStyle='#ff4d6d';
    ctx.beginPath();ctx.roundRect(bx,by,bw*(this.hp/this.maxHp),bh,2);ctx.fill();ctx.restore();
    ctx.save();ctx.font='600 10px Exo 2,sans-serif';ctx.textAlign='center';ctx.fillStyle='#c97bff';ctx.globalAlpha=0.8;
    ctx.fillText(this.nickname,sx,by-4);ctx.restore();
  }
}

// ================================================================
// ENEMY
// ================================================================
class Enemy {
  constructor(x,y,tier=1,plvl=1,rarity='normal',stage=1,diffMul=null){
    this.x=x;this.y=y;this.tier=tier;this.rarity=rarity;this.stage=stage;this.spX=x;this.spY=y;
    const sc=1+(plvl-1)*0.08,rm=rarity==='rare'||rarity==='hooker'?2.2:rarity==='elite'?4.5:1;
    const td=[null,
      {hp:40, atk:7,  spd:0.95,r:15,c:'#40b050',rew:{exp:8, mn:3}},
      {hp:85, atk:14, spd:1.25,r:19,c:'#e0a030',rew:{exp:18,mn:8}},
      {hp:180,atk:24, spd:0.85,r:24,c:'#c03060',rew:{exp:45,mn:20}},
    ];
    const d=td[tier];
    const mul=diffMul&&diffMul.hp!=null?diffMul:{hp:1,atk:1};
    this._diffMul=mul;
    this.maxHp=Math.floor(d.hp*sc*rm*mul.hp);this.hp=this.maxHp;
    this.atk=Math.floor(d.atk*sc*(rarity==='elite'?1.5:1)*mul.atk);
    this.spd=d.spd*(rarity==='elite'?0.85:1);
    this.radius=d.r*(rarity==='elite'?1.35:rarity==='rare'||rarity==='hooker'?1.15:1);
    this.baseC=rarity==='hooker'?'#a09068':rarity==='rare'?'#d070ff':rarity==='elite'?'#ffd060':d.c;
    this.reward={exp:Math.floor(d.rew.exp*sc*rm*0.95),mn:Math.floor(d.rew.mn*sc*rm*1.08)};
    this.dropAb=rarity!=='normal';this.eliteBonus=rarity==='elite'?40:0;
    this.isHooker=rarity==='hooker';this.hookCD=rarity==='hooker'?randInt(0,120):0;
    this.state='patrol';this.ptgt={x,y};this.ptgtT=0;
    this.atkCD=tier===1?110:tier===2?85:70;this.atkT=randInt(0,this.atkCD);
    this.aggroR=(180+tier*50+(rarity==='elite'?60:rarity==='hooker'?80:0))*0.65;
    this.frozenT=0;
    this._hookAnim=0;
    this.aoeCD=5*60;this.aoeT=randInt(0,this.aoeCD);
    this.aoeDmg=Math.floor(this.atk*0.7);this.aoeR=110;
    this.canStun=rarity==='elite'&&tier>=2;
    this.stunCD=8*60;this.stunCdT=randInt(0,this.stunCD);
    this.gp=rand(0,PI2);
    this.facing=1;
    this.dead=false;this.deathT=0;this.respT=0;this.hitFlash=0;this.rewGiven=false;
    // ── Knockback при получении удара ─────────────────────────────
    this.kbVx=0;this.kbVy=0;
    this.atkAnimT=0;
    this.hitR=this.radius;
  }
  takeDamage(amt,particles,ft,fromX,fromY){
    if(this.dead)return;
    this._damageTaken=(this._damageTaken||0)+amt;
    this.hp-=amt;this.hitFlash=8;
    if(particles){ for(let i=0;i<4;i++) particles.push(mkP(this.x,this.y,{vx:rand(-2,2),vy:rand(-3,0),size:rand(1.5,3),decay:0.06,color:'#ffaa60'})); }
    if(_audio()&&audio) audio.playSfx('enemyHit');
    // ── Knockback: отбрасываем в направлении ОТ источника урона ──
    if(fromX!==undefined){
      const kAng=Math.atan2(this.y-fromY,this.x-fromX);
      const kForce=amt>40?6:4; // сила пропорциональна урону
      this.kbVx=Math.cos(kAng)*kForce;
      this.kbVy=Math.sin(kAng)*kForce;
    }
    if(this.hp<=0){
      this.hp=0;this.dead=true;this.deathT=32;
      const n=this.rarity==='elite'?28:this.rarity==='rare'?20:14;
      const sz=this.rarity==='elite'?rand(4,10):rand(3,7);
      const col=this.rarity==='elite'?'#ffd060':this.rarity==='rare'?'#d070ff':this.baseC;
      if(particles){ for(let i=0;i<n;i++) particles.push(mkP(this.x,this.y,{vx:rand(-6,6),vy:rand(-6,6),size:sz,decay:rand(0.02,0.045),color:col})); }
      if(_audio()&&audio) audio.playSfx('enemyDeath');
    }
  }
  respawn(plvl){
    const sc=1+(plvl-1)*0.08,rm=this.rarity==='rare'||this.rarity==='hooker'?2.2:this.rarity==='elite'?4.5:1;
    const mul=this._diffMul||{hp:1,atk:1};
    const td=[null,{hp:40,atk:7},{hp:85,atk:14},{hp:180,atk:24}];
    const d=td[this.tier];
    this.maxHp=Math.floor(d.hp*sc*rm*mul.hp);this.hp=this.maxHp;
    this.atk=Math.floor(d.atk*sc*(this.rarity==='elite'?1.5:1)*mul.atk);
    this.dead=false;this.deathT=0;this.hitFlash=0;this.rewGiven=false;this._damageTaken=0;this.state='patrol';this.frozenT=0;this._hookAnim=0;
    if(this.isHooker)this.hookCD=randInt(250,400);
    const a=rand(0,PI2),r=rand(50,160);
    this.x=this.spX+Math.cos(a)*r;this.y=this.spY+Math.sin(a)*r;
  }
  tick(player,particles,ft,projs){
    if(this.dead)return;
    this.gp+=0.05;
    if(this.hitFlash>0)this.hitFlash--;
    if(this.atkT>0)this.atkT--;
    if(this.aoeT>0)this.aoeT--;
    if(this.stunCdT>0)this.stunCdT--;
    if(this.frozenT>0){this.frozenT--;return;}
    if(this.hookCD>0)this.hookCD--;
    if(this._hookAnim>0)this._hookAnim--;
    if(this.atkAnimT>0)this.atkAnimT--;
    // ── Knockback — затухающее отбрасывание ───────────────────────
    if(this.kbVx!==0||this.kbVy!==0){
      this.x+=this.kbVx;this.y+=this.kbVy;
      this.kbVx*=0.72;this.kbVy*=0.72;
      if(Math.abs(this.kbVx)<0.1)this.kbVx=0;
      if(Math.abs(this.kbVy)<0.1)this.kbVy=0;
    }
    const d=dist(this.x,this.y,player.x,player.y);
    this.state=d<this.aggroR?'chase':'patrol';
    if(this.tier===1)this.facing=player.x>=this.x?-1:1;
    if(this.state==='chase'){
      if(this.isHooker&&!player.dead&&this.hookCD<=0&&d<320&&d>25){
        this.hookCD=420;
        const pull=95;
        const nx=player.x+(this.x-player.x)/d*pull,ny=player.y+(this.y-player.y)/d*pull;
        let moved=false;
        if(player.map.isOnIsland(nx,ny)&&!player.map.blocksMove(nx,ny,player.radius*0.7)){player.x=nx;player.y=ny;moved=true;}
        if(!moved){const mx=player.x+(nx-player.x)*0.5,my=player.y+(ny-player.y)*0.5;if(player.map.isOnIsland(mx,my)&&!player.map.blocksMove(mx,my,player.radius*0.7)){player.x=mx;player.y=my;moved=true;}}
        this._hookAnim=18;this._hookTx=player.x;this._hookTy=player.y;
        if(particles)for(let i=0;i<12;i++)particles.push(mkP(player.x,player.y,{vx:rand(-3,3),vy:rand(-3,3),size:rand(2,5),decay:0.05,color:'#d070ff'}));
      }
      const ang=Math.atan2(player.y-this.y,player.x-this.x);
      if(d-this.radius-player.radius>20){
        const nx=this.x+Math.cos(ang)*this.spd,ny=this.y+Math.sin(ang)*this.spd;
        if(player.map&&!player.map.pointInHills(nx,ny)){this.x=nx;this.y=ny;}
      }
      if(this.atkT<=0&&d<this.aggroR*1.15){
        if(player.map&&!player.map.segmentCrossesHill(this.x,this.y,player.x,player.y)){
          this.atkT=this.atkCD;
          const atkC=this.stage===2?(this.rarity==='elite'?'#a0c8e0':this.rarity==='rare'||this.rarity==='hooker'?'#88b0d0':this.tier===1?'#68a8b8':this.tier===2?'#88b8c8':'#a05868'):this.baseC;
          const pspd=(typeof game!=='undefined'&&game.getDifficultyMultiplier)?game.getDifficultyMultiplier().projSpd:1;
          projs.push(new Proj(this.x,this.y,player.x,player.y,this.atk,'enemy',
            {spd:6.2*pspd,r:5,color:atkC}));
          if(particles)for(let i=0;i<4;i++) particles.push(mkP(this.x,this.y,{vx:rand(-2,2),vy:rand(-2,2),size:rand(1.5,3),decay:0.1,color:this.baseC}));
        }
      }
      if(this.rarity==='elite'&&this.aoeT<=0&&d<this.aoeR+30){
        this.aoeT=this.aoeCD;
        if(particles)for(let i=0;i<10;i++){const a=(i/10)*PI2;particles.push(mkP(this.x,this.y,{vx:Math.cos(a)*3,vy:Math.sin(a)*3,size:rand(2,6),decay:0.045,color:this.baseC}));}
        if(d<this.aoeR){player.takeDamage(this.aoeDmg);}
      }
      if(this.canStun&&this.stunCdT<=0&&d<80){
        this.stunCdT=this.stunCD;player.stunT=2*60;
        if(particles)for(let i=0;i<8;i++) particles.push(mkP(player.x,player.y,{vx:rand(-3,3),vy:rand(-3,3),size:rand(2,5),decay:0.06,color:'#ffee60'}));
      }
    } else {
      this.ptgtT--;
      if(this.ptgtT<=0){
        this.ptgtT=randInt(120,250);const a=rand(0,PI2),r=rand(40,120);
        this.ptgt={x:this.spX+Math.cos(a)*r,y:this.spY+Math.sin(a)*r};
      }
      const px=this.ptgt.x-this.x,py=this.ptgt.y-this.y,pd=Math.sqrt(px*px+py*py);
      if(pd>4){
        const nx=this.x+(px/pd)*this.spd*0.5,ny=this.y+(py/pd)*this.spd*0.5;
        if(player.map&&!player.map.pointInHills(nx,ny)){this.x=nx;this.y=ny;}
      }
    }
  }
  draw(ctx,cam){
    if(this.dead)return;
    const sx=this.x-cam.x,sy=this.y-cam.y,W=ctx.canvas.width,H=ctx.canvas.height;
    if(sx<-80||sx>W+80||sy<-80||sy>H+80)return;
    if(this.frozenT>0){
      ctx.save();ctx.strokeStyle='#a0e8ff';ctx.lineWidth=2;ctx.globalAlpha=0.7;ctx.shadowBlur=9;ctx.shadowColor='#a0e8ff';
      ctx.beginPath();ctx.arc(sx,sy,this.radius+5,0,PI2);ctx.stroke();ctx.restore();
    }
    const bodyC=this.stage===2?(this.rarity==='elite'?'#a0c8e0':this.rarity==='rare'||this.rarity==='hooker'?'#88b0d0':this.tier===1?'#68a8b8':this.tier===2?'#88b8c8':'#a05868'):(this.isHooker?'#a09068':this.baseC);
    ctx.save();
    ctx.shadowBlur=this.isHooker?16+Math.sin(this.gp)*5:13+Math.sin(this.gp)*4;ctx.shadowColor=this.hitFlash>0?'#fff':this.isHooker?'#c0a060':bodyC;
    const bg=ctx.createRadialGradient(sx-3,sy-3,1,sx,sy,this.radius);
    bg.addColorStop(0,this.hitFlash>0?'#fff':this.stage===2?'#e8f4f8':'#fff5');
    bg.addColorStop(0.5,this.frozenT>0?'#a0e8ff':bodyC);bg.addColorStop(1,this.stage===2?'#2a5068':'#000a');
    ctx.fillStyle=bg;ctx.beginPath();
    if(this.tier===1)ctx.arc(sx,sy,this.radius,0,PI2);
    else if(this.tier===2){ctx.moveTo(sx,sy-this.radius);ctx.lineTo(sx+this.radius,sy);ctx.lineTo(sx,sy+this.radius);ctx.lineTo(sx-this.radius,sy);ctx.closePath();}
    else{for(let i=0;i<6;i++){const a=(i/6)*PI2+this.gp*0.5;if(i===0)ctx.moveTo(sx+Math.cos(a)*this.radius,sy+Math.sin(a)*this.radius);else ctx.lineTo(sx+Math.cos(a)*this.radius,sy+Math.sin(a)*this.radius);}ctx.closePath();}
    ctx.fill();ctx.restore();
    ctx.save();ctx.fillStyle='#fff';ctx.shadowBlur=4;ctx.shadowColor=this.state==='chase'?'#ff4444':'#fff';
    const er=this.radius*0.22;
    ctx.beginPath();ctx.arc(sx-this.radius*0.3,sy-this.radius*0.2,er,0,PI2);ctx.fill();
    ctx.beginPath();ctx.arc(sx+this.radius*0.3,sy-this.radius*0.2,er,0,PI2);ctx.fill();
    if(this.state==='chase'){
      ctx.fillStyle='#ff2020';
      ctx.beginPath();ctx.arc(sx-this.radius*0.3,sy-this.radius*0.2,er*0.55,0,PI2);ctx.fill();
      ctx.beginPath();ctx.arc(sx+this.radius*0.3,sy-this.radius*0.2,er*0.55,0,PI2);ctx.fill();
    }
    ctx.restore();
    if(this.rarity!=='normal'){
      ctx.save();ctx.strokeStyle=bodyC;ctx.lineWidth=1.5;ctx.globalAlpha=0.38;
      ctx.shadowBlur=8;ctx.shadowColor=bodyC;ctx.setLineDash([5,4]);ctx.lineDashOffset=this.gp*7;
      ctx.beginPath();ctx.arc(sx,sy,this.radius+8,0,PI2);ctx.stroke();ctx.restore();
    }
    const bw=this.radius*2.5,bh=4,bx=sx-bw/2,by=sy-this.radius-10;
    ctx.fillStyle='rgba(0,0,0,0.58)';ctx.beginPath();ctx.roundRect(bx,by,bw,bh,2);ctx.fill();
    const hc=this.stage===2?(this.rarity==='elite'?'#a0d8f0':this.rarity==='rare'||this.rarity==='hooker'?'#78b8d8':this.tier===1?'#60b0c0':this.tier===2?'#88c0d8':'#c07080'):(this.rarity==='elite'?'#ffd060':this.rarity==='rare'||this.rarity==='hooker'?'#d070ff':this.tier===1?'#60d060':this.tier===2?'#e0a030':'#ff4d6d');
    ctx.save();ctx.shadowBlur=4;ctx.shadowColor=hc;ctx.fillStyle=hc;
    ctx.beginPath();ctx.roundRect(bx,by,bw*(this.hp/this.maxHp),bh,2);ctx.fill();ctx.restore();
    if(this.isHooker&&this._hookAnim>0&&this._hookTx!=null){
      const ex=this._hookTx-cam.x,ey=this._hookTy-cam.y;
      ctx.save();
      ctx.strokeStyle='#b85820';ctx.lineWidth=6;ctx.shadowBlur=14;ctx.shadowColor='#e07830';ctx.globalAlpha=0.5+0.45*(this._hookAnim/18);
      ctx.beginPath();ctx.moveTo(sx,sy);ctx.lineTo(ex,ey);ctx.stroke();
      ctx.strokeStyle='#603818';ctx.lineWidth=3;ctx.globalAlpha=0.9;ctx.beginPath();ctx.moveTo(sx,sy);ctx.lineTo(ex,ey);ctx.stroke();
      ctx.restore();
    }
    if(this.isHooker){
      ctx.save();
      ctx.strokeStyle='#8a7048';ctx.lineWidth=3;ctx.lineCap='round';ctx.shadowBlur=8;ctx.shadowColor='#c0a060';
      ctx.beginPath();ctx.moveTo(sx+this.radius*0.5,sy);ctx.lineTo(sx+this.radius*1.2,sy-this.radius*0.4);ctx.quadraticCurveTo(sx+this.radius*1.35,sy,sx+this.radius*1.2,sy+this.radius*0.35);ctx.lineTo(sx+this.radius*0.5,sy+this.radius*0.5);ctx.stroke();
      ctx.fillStyle='#c0a060';ctx.shadowBlur=6;ctx.shadowColor='#e0c080';ctx.beginPath();ctx.arc(sx+this.radius*1.2,sy+this.radius*0.1,this.radius*0.28,0,PI2);ctx.fill();
      ctx.strokeStyle='#604020';ctx.lineWidth=1.5;ctx.stroke();
      ctx.font='bold 14px sans-serif';ctx.textAlign='center';ctx.fillStyle='#a09070';ctx.fillText('🪝',sx,sy+this.radius+14);ctx.restore();
    }
  }
}

// ================================================================
// BOSS
// ================================================================
class Boss {
  constructor(x,y,stage=1){
    this.x=x;this.y=y;this.stage=stage;
    this.radius=stage===1?42:54;
    this.maxHp=stage===1?1150:2200;this.hp=this.maxHp;
    this.atk=stage===1?34:50;this.spd=stage===1?1.2:1.5;
    this.name=stage===1?'Теневой Голем':'Ледяной Дракон';
    this.color=stage===1?'#a030e0':'#30a0e0';
    this.dead=false;this.gp=0;this.hitFlash=0;this.ph2=false;this.ph3=false;
    this.t1=0;this.cd1=stage===1?90:70;
    this.t2=0;this.cd2=stage===1?420:300;
    this.t3=0;this.cd3=stage===1?600:480;
    this.t4=0;this.cd4=600;
    this.sWT=0;this.sWCD=stage===2?360:999999;
    this.minions=[];this.minionsSummoned=stage===2?false:null;
    this.charging=false;this.chargeT=0;this.cdx=0;this.cdy=0;
  }
  takeDamage(amt,particles,ft,fromX,fromY){
    if(this.dead)return;
    this.hp-=amt;this.hitFlash=8;
    if(_audio()&&audio) audio.playSfx('bossHit');
    if(fromX!==undefined){
      const kAng=Math.atan2(this.y-fromY,this.x-fromX);
      this.x+=Math.cos(kAng)*1.8;this.y+=Math.sin(kAng)*1.8;
    }
    if(!this.ph2&&this.hp<this.maxHp*0.5){
      this.ph2=true;this.cd1=Math.floor(this.cd1*0.62);this.cd2=Math.floor(this.cd2*0.6);this.spd*=1.4;
      if(_audio()&&audio) audio.playMusic('boss');
      notify(`⚠️ ${this.name} — ФАЗА 2!`,'#ff4060');
      if(particles)for(let i=0;i<14;i++) particles.push(mkP(this.x,this.y,{vx:rand(-6,6),vy:rand(-6,6),size:rand(3,8),decay:0.035,color:this.color}));
    }
    if(this.stage===2&&!this.ph3&&this.hp<this.maxHp*0.3){
      this.ph3=true;this.cd1=Math.floor(this.cd1*0.55);this.cd2=Math.floor(this.cd2*0.5);this.spd*=1.3;
      notify('💀 Ледяной Дракон — ФИНАЛЬНАЯ ФАЗА!','#ff2040');
      if(particles)for(let i=0;i<20;i++) particles.push(mkP(this.x,this.y,{vx:rand(-8,8),vy:rand(-8,8),size:rand(4,10),decay:0.03,color:this.color}));
    }
    if(this.hp<=0){
      this.hp=0;this.dead=true;
      if(particles){ for(let i=0;i<36;i++) particles.push(mkP(this.x,this.y,{vx:rand(-12,12),vy:rand(-12,12),size:rand(5,12),decay:rand(0.015,0.03),color:this.color})); for(let a=0;a<16;a++){ const an=(a/16)*PI2; particles.push(mkP(this.x,this.y,{vx:Math.cos(an)*6,vy:Math.sin(an)*6,size:rand(4,9),decay:0.025,color:this.color})); } }
    }
  }
  tick(player,particles,ft,projs){
    if(this.dead)return;
    this.gp+=0.04;
    if(this.hitFlash>0)this.hitFlash--;
    if(this.t1>0)this.t1--;if(this.t2>0)this.t2--;if(this.t3>0)this.t3--;if(this.t4>0)this.t4--;if(this.sWT>0)this.sWT--;
    const ang=Math.atan2(player.y-this.y,player.x-this.x);
    const d=dist(this.x,this.y,player.x,player.y);
    if(this.charging){
      this.x+=this.cdx*this.spd*4.5;this.y+=this.cdy*this.spd*4.5;
      this.chargeT--;if(this.chargeT<=0)this.charging=false;
    } else if(d>this.radius+55){this.x+=Math.cos(ang)*this.spd;this.y+=Math.sin(ang)*this.spd;}
    const bpspd=this.game?this.game.getDifficultyMultiplier().projSpd:1;
    if(this.t1<=0){
      this.t1=this.cd1;const sh=this.ph3?5:this.ph2?3:1;
      for(let s=0;s<sh;s++){
        const spread=(s-(sh-1)/2)*32;
        const tx=player.x+Math.cos(ang+Math.PI/2)*spread,ty=player.y+Math.sin(ang+Math.PI/2)*spread;
        const opts={spd:(this.stage===1?5:6)*bpspd,r:7,color:this.color};
        projs.push(new Proj(this.x,this.y,tx,ty,this.atk,'boss',opts));
      }
    }
    if(this.t2<=0){
      this.t2=this.cd2;const cnt=this.stage===1?8:14;
      for(let i=0;i<cnt;i++){const a=(i/cnt)*PI2;projs.push(new Proj(this.x,this.y,this.x+Math.cos(a)*320,this.y+Math.sin(a)*320,this.atk*0.8,'boss',{spd:5.2*bpspd,r:6,color:this.color}));}
      if(particles)for(let i=0;i<18;i++) particles.push(mkP(this.x,this.y,{vx:rand(-6,6),vy:rand(-6,6),size:rand(4,9),decay:0.04,color:this.color}));
    }
    if(this.t3<=0){
      this.t3=this.cd3;
      if(this.stage===1){
        this.charging=true;this.chargeT=28;this.cdx=Math.cos(ang);this.cdy=Math.sin(ang);
      } else if(!this.minionsSummoned){
        this.minionsSummoned=true;this.t3=99999;
        const dm=this.game?this.game.getDifficultyMultiplier():{hp:1,atk:1};
        for(let i=0;i<4;i++){
          const ma=ang+(i-1.5)*1.1;
          const e=new Enemy(this.x+Math.cos(ma)*130,this.y+Math.sin(ma)*130,2,1,'elite',this.stage,dm);
          e.maxHp=Math.floor(120*dm.hp);e.hp=e.maxHp;e.atk=Math.floor(30*dm.atk);this.minions.push(e);
        }
      }
    }
    if(this.stage===2&&this.ph2&&this.t4<=0){
      this.t4=this.cd4;player.slowT=4*60;
      if(particles)for(let i=0;i<14;i++){const a=(i/14)*PI2;particles.push(mkP(this.x,this.y,{vx:Math.cos(a)*5,vy:Math.sin(a)*5,size:rand(3,7),decay:0.035,color:'#a060ff'}));}
    }
    if(this.sWT<=0){this.sWT=this.sWCD;if(d<300)player.slowT=Math.max(player.slowT,3*60);}
    this.minions=this.minions.filter(m=>!m.dead);
    for(const m of this.minions)m.tick(player,particles,ft,projs);
  }
  draw(ctx,cam){
    if(this.dead)return;
    const sx=this.x-cam.x,sy=this.y-cam.y;
    for(const m of this.minions)m.draw(ctx,cam);
    ctx.save();ctx.globalAlpha=0.28;ctx.fillStyle='#00000f';
    ctx.beginPath();ctx.arc(sx,sy,380,0,PI2);ctx.fill();
    ctx.globalAlpha=0.1;ctx.strokeStyle=this.color;ctx.lineWidth=1;
    for(let i=0;i<3;i++){ctx.beginPath();ctx.arc(sx,sy,120+i*85,0,PI2);ctx.stroke();}
    ctx.restore();
    const gr=this.radius*2.4+Math.sin(this.gp*2)*8;
    const hx=parseInt(this.color.slice(1),16),rr=(hx>>16)&0xff,rg=(hx>>8)&0xff,rb=hx&0xff;
    ctx.save();
    const gg=ctx.createRadialGradient(sx,sy,0,sx,sy,gr);
    gg.addColorStop(0,`rgba(${rr},${rg},${rb},0.46)`);gg.addColorStop(0.5,`rgba(${rr},${rg},${rb},0.09)`);gg.addColorStop(1,'transparent');
    ctx.fillStyle=gg;ctx.beginPath();ctx.arc(sx,sy,gr,0,PI2);ctx.fill();ctx.restore();
    ctx.save();ctx.shadowBlur=28;ctx.shadowColor=this.hitFlash>0?'#fff':this.color;
    if(this.stage===1){
      const R=this.radius*(this.ph2?1.2:1);
      const metalDark='#3a3e45';const metalMid='#5a6068';const metalLight='#7a8088';const joint='#2a2e35';const glow=this.ph3?'#8860c0':this.ph2?'#a070e0':'#505070';
      if(this.ph2){ ctx.shadowBlur=35; ctx.shadowColor=glow; ctx.strokeStyle=glow; ctx.lineWidth=2; ctx.globalAlpha=0.5; ctx.beginPath(); ctx.arc(sx,sy,R+22,0,PI2); ctx.stroke(); ctx.globalAlpha=1; ctx.shadowBlur=28; }
      ctx.fillStyle=metalDark;ctx.strokeStyle='#2a2c30';ctx.lineWidth=2;
      ctx.shadowBlur=this.ph2?18:8;ctx.shadowColor=glow;
      const torsoW=R*1.1,torsoH=R*0.95;
      ctx.beginPath();ctx.roundRect(sx-torsoW/2,sy-torsoH/2,torsoW,torsoH,4);ctx.fill();ctx.stroke();
      if(this.ph2){ ctx.strokeStyle=glow; ctx.lineWidth=1; ctx.globalAlpha=0.6; for(let i=0;i<6;i++){ const a=(i/6)*PI2+this.gp*0.3; ctx.beginPath(); ctx.moveTo(sx,sy); ctx.lineTo(sx+Math.cos(a)*(R+10),sy+Math.sin(a)*(R+10)); ctx.stroke(); } ctx.globalAlpha=1; }
      ctx.fillStyle=metalMid;ctx.beginPath();ctx.roundRect(sx-torsoW*0.35,sy-torsoH*0.4,torsoW*0.35,torsoH*0.5,2);ctx.fill();
      ctx.strokeStyle='#4a4e55';ctx.stroke();
      ctx.fillStyle=joint;ctx.beginPath();ctx.arc(sx-R*0.35,sy+R*0.2,R*0.12,0,PI2);ctx.fill();ctx.beginPath();ctx.arc(sx+R*0.35,sy+R*0.2,R*0.12,0,PI2);ctx.fill();
      ctx.fillStyle=metalDark;ctx.beginPath();ctx.roundRect(sx-R*0.55,sy+R*0.35,R*0.4,R*0.5,2);ctx.fill();ctx.stroke();
      ctx.beginPath();ctx.roundRect(sx+R*0.15,sy+R*0.35,R*0.4,R*0.5,2);ctx.fill();ctx.stroke();
      ctx.fillStyle=metalLight;ctx.beginPath();ctx.roundRect(sx-R*0.9,sy-R*0.5,R*0.35,R*0.55,2);ctx.fill();ctx.stroke();
      ctx.beginPath();ctx.roundRect(sx+R*0.55,sy-R*0.5,R*0.35,R*0.55,2);ctx.fill();ctx.stroke();
      ctx.fillStyle=glow;ctx.shadowBlur=this.ph2?22:14;ctx.shadowColor=glow;
      ctx.fillRect(sx-R*0.38,sy-R*0.32,R*0.22,R*0.08);ctx.fillRect(sx+R*0.16,sy-R*0.32,R*0.22,R*0.08);
      ctx.fillStyle=this.hitFlash>0?'#fff':this.ph3?'#c080ff':'#a0a0d0';
      ctx.fillRect(sx-R*0.36,sy-R*0.3,R*0.18,R*0.05);ctx.fillRect(sx+R*0.18,sy-R*0.3,R*0.18,R*0.05);
    } else {
      const R=this.radius;const wave=Math.sin(this.gp)*0.1;
      const segs=12;const segW=R*1.15;const path=[];
      for(let i=0;i<=segs;i++){
        const t=i/segs;const waveOff=Math.sin(t*Math.PI*1.4+this.gp*1.1)*R*0.85;
        path.push({x:sx+(t-0.5)*segW*1.25,y:sy+waveOff+wave*R*1.8});
      }
      const g=ctx.createRadialGradient(path[0].x,path[0].y,0,sx,sy,R*2.8);
      g.addColorStop(0,this.hitFlash>0?'#fff':'#b8e4f4');g.addColorStop(0.25,this.ph3?'#48a0c0':this.ph2?'#60b0d0':'#40a0c0');g.addColorStop(0.7,'#186078');g.addColorStop(1,'#0c3040');
      ctx.fillStyle=g;ctx.strokeStyle='#287088';ctx.lineWidth=1.6;
      for(let i=0;i<segs;i++){
        const a=path[i],b=path[i+1];
        const dx=b.x-a.x,dy=b.y-a.y,len=Math.sqrt(dx*dx+dy*dy)||1;
        const r=R*(0.88-i*0.055);
        ctx.beginPath();ctx.ellipse((a.x+b.x)/2,(a.y+b.y)/2,r,len*0.5,Math.atan2(dy,dx),0,PI2);ctx.fill();
        ctx.strokeStyle='#206070';ctx.stroke();
        if(i%2===0){ctx.fillStyle='rgba(255,255,255,0.06)';ctx.beginPath();ctx.ellipse((a.x+b.x)/2,(a.y+b.y)/2,r*0.6,len*0.3,Math.atan2(dy,dx),0,PI2);ctx.fill();}
        ctx.fillStyle=g;ctx.strokeStyle='#287088';
      }
      const h=path[0];
      ctx.fillStyle=g;ctx.beginPath();
      ctx.ellipse(h.x-R*0.25,h.y,R*0.55,R*0.75,-0.15,0,PI2);ctx.fill();ctx.stroke();
      ctx.fillStyle='#308098';ctx.beginPath();ctx.ellipse(h.x-R*0.5,h.y+R*0.05,R*0.2,R*0.35,-0.2,0,PI2);ctx.fill();ctx.stroke();
      ctx.beginPath();ctx.moveTo(h.x+R*0.35,h.y-R*0.2);ctx.lineTo(h.x+R*0.75,h.y-R*0.5);ctx.lineTo(h.x+R*0.7,h.y);ctx.lineTo(h.x+R*0.4,h.y-R*0.05);ctx.closePath();ctx.fill();ctx.stroke();
      ctx.beginPath();ctx.moveTo(h.x+R*0.35,h.y+R*0.15);ctx.lineTo(h.x+R*0.7,h.y+R*0.35);ctx.lineTo(h.x+R*0.65,h.y+R*0.1);ctx.lineTo(h.x+R*0.4,h.y);ctx.closePath();ctx.fill();ctx.stroke();
      for(let side=-1;side<=1;side+=2){
        const hx=h.x+side*R*0.5+Math.cos(this.gp*0.7)*R*0.15;const hy=h.y-R*0.55+Math.sin(this.gp*0.5)*R*0.1;
        ctx.beginPath();ctx.moveTo(h.x+side*R*0.25,h.y-R*0.35);
        ctx.quadraticCurveTo(h.x+side*R*0.7,h.y-R*0.9,hx,hy);ctx.lineTo(h.x+side*R*0.35,h.y-R*0.25);ctx.closePath();ctx.fill();ctx.stroke();
      }
      ctx.fillStyle='#fff';ctx.shadowBlur=10;ctx.shadowColor='#80d0ff';
      const eyeR=6;const eyeY=h.y-R*0.15;
      ctx.beginPath();ctx.arc(h.x-R*0.32,eyeY,eyeR,0,PI2);ctx.fill();
      ctx.beginPath();ctx.arc(h.x+R*0.05,eyeY,eyeR,0,PI2);ctx.fill();
      ctx.fillStyle='#2080c0';ctx.beginPath();ctx.arc(h.x-R*0.32,eyeY,3,0,PI2);ctx.fill();
      ctx.beginPath();ctx.arc(h.x+R*0.05,eyeY,3,0,PI2);ctx.fill();
      ctx.strokeStyle='#185068';ctx.lineWidth=2;ctx.beginPath();ctx.arc(h.x-R*0.15,h.y+R*0.35,12,0.2*Math.PI,0.8*Math.PI);ctx.stroke();
    }
    ctx.restore();
    if(this.ph2||this.ph3){
      ctx.save();ctx.strokeStyle=this.ph3?'#ff2050':'#ff60a0';ctx.lineWidth=2;ctx.globalAlpha=0.72;
      ctx.shadowBlur=9;ctx.shadowColor=this.ph3?'#ff2050':'#ff60a0';ctx.setLineDash([6,4]);ctx.lineDashOffset=this.gp*10;
      ctx.beginPath();ctx.arc(sx,sy,this.radius+16,0,PI2);ctx.stroke();ctx.restore();
    }
    ctx.save();ctx.font='bold 14px Exo 2,sans-serif';ctx.textAlign='center';ctx.fillStyle=this.color;ctx.shadowBlur=9;ctx.shadowColor=this.color;
    ctx.fillText(this.name+(this.ph3?' ☠':this.ph2?' ⚠':''),sx,sy-this.radius-22);ctx.restore();
  }
}

// ── Пикапы (баффы на карте) ───────────────────────────────────────
const PICKUP_TYPES={
  fire_aura:{dur:8*60,icon:'🔥',color:'#ff8040',radius:85},
  shockwave:{dur:0,icon:'💥',color:'#ffcc40',radius:70},
  heart:{dur:0,icon:'❤️',color:'#ff6080',radius:55},
};
class Pickup{
  constructor(x,y,type,map){
    this.x=x;this.y=y;this.type=type;this.def=PICKUP_TYPES[type];this.map=map;
    this.radius=this.def.radius;this.dead=false;this.ph=0;
  }
  overlaps(px,py,pr){ return !this.dead&&dist(px,py,this.x,this.y)<pr+this.radius; }
  tick(player,particles,enemies,game){
    if(this.dead)return;
    this.ph+=0.06;
    if(!this.overlaps(player.x,player.y,player.radius))return;
    const d=this.def;
    if(this.type==='heart'&&player._heartRevive)return;
    this.dead=true;
    if(_audio()&&audio) audio.playSfx('pickup');
    if(this.type==='fire_aura'){ player._fireAuraT=d.dur; notify('🔥 Огонь!','#ff8040'); }
    else if(this.type==='shockwave'){
      const dmg=25+player.level*4;
      for(const e of enemies){ if(e.dead)continue; if(dist(this.x,this.y,e.x,e.y)<180){ e.takeDamage(dmg,particles,game?.ftexts,this.x,this.y); if(game&&game.stats) game.stats.totalDealt+=dmg; } }
      for(let i=0;i<24;i++) particles.push(mkP(this.x,this.y,{vx:rand(-6,6),vy:rand(-6,6),size:rand(4,9),decay:0.04,color:d.color}));
      notify('💥 Волна!','#ffcc40');
    }
    else if(this.type==='heart'){ player._heartRevive=true; notify('❤️ Сердце воскресит','#ff6080'); }
  }
  draw(ctx,cam){
    if(this.dead)return;
    const sx=this.x-cam.x,sy=this.y-cam.y;
    ctx.save();
    ctx.globalAlpha=0.9+Math.sin(this.ph)*0.1;
    ctx.shadowBlur=14; ctx.shadowColor=this.def.color;
    if(this.type==='fire_aura'){
      for(let i=0;i<5;i++){
        const r=Math.max(1,this.radius*0.25+(this.radius*0.6)*(0.35+0.65*Math.sin(this.ph*1.2+i*1.4)));
        ctx.strokeStyle=this.def.color; ctx.lineWidth=5; ctx.globalAlpha=0.5-0.08*i;
        ctx.beginPath(); ctx.arc(sx,sy,r,0,PI2); ctx.stroke();
      }
      ctx.globalAlpha=0.9;
      ctx.fillStyle=this.def.color; ctx.beginPath(); ctx.arc(sx,sy,this.radius*0.28,0,PI2); ctx.fill();
      ctx.strokeStyle='#fff'; ctx.lineWidth=2; ctx.globalAlpha=0.6; ctx.stroke();
    } else if(this.type==='shockwave'){
      for(let i=0;i<3;i++){
        const r=Math.max(1,this.radius*(0.4+0.5*Math.sin(this.ph*1.8+i*0.7)));
        ctx.strokeStyle=this.def.color; ctx.lineWidth=5; ctx.globalAlpha=0.55-0.15*i;
        ctx.beginPath(); ctx.arc(sx,sy,r,0,PI2); ctx.stroke();
      }
      ctx.globalAlpha=0.9;
      ctx.fillStyle=this.def.color; ctx.beginPath(); ctx.arc(sx,sy,this.radius*0.3,0,PI2); ctx.fill();
      ctx.strokeStyle='#fff'; ctx.lineWidth=2; ctx.globalAlpha=0.5; ctx.stroke();
    } else if(this.type==='heart'){
      const R=this.radius*0.5;
      ctx.fillStyle='#ff4060'; ctx.shadowColor='#ff6080';
      ctx.beginPath();
      ctx.moveTo(sx,sy+R*0.3);
      ctx.bezierCurveTo(sx+R*1.1,sy-R*0.9,sx+R*1.4,sy+R*0.6,sx,sy+R*1.2);
      ctx.bezierCurveTo(sx-R*1.4,sy+R*0.6,sx-R*1.1,sy-R*0.9,sx,sy+R*0.3);
      ctx.fill();
      ctx.strokeStyle='#ff8098'; ctx.lineWidth=2; ctx.globalAlpha=0.8; ctx.stroke();
      ctx.fillStyle='rgba(255,255,255,0.5)'; ctx.beginPath(); ctx.ellipse(sx-R*0.25,sy-R*0.1,R*0.2,R*0.25,0,0,PI2); ctx.fill();
      ctx.restore(); return;
    }
    ctx.globalAlpha=1;
    ctx.font='bold 20px sans-serif'; ctx.textAlign='center'; ctx.fillStyle='#fff'; ctx.fillText(this.def.icon,sx,sy+8);
    ctx.restore();
  }
}

// ── Спавнер врагов ───────────────────────────────────────────────
class Spawner {
  constructor(map,stage=1){
    this.map=map;this.stage=stage;this.enemies=[];this.spawnT=0;this.spawnInterval=280;
    const c=stage===1?[11,6,2]:[8,7,5];
    for(let i=0;i<c[0];i++)this._rnd(1,1,null);
    for(let i=0;i<c[1];i++)this._rnd(2,1,null);
    for(let i=0;i<c[2];i++)this._rnd(3,1,null);
    if(Math.random()<0.35){
      for(let a=0;a<8;a++){
        const ang=rand(0,PI2),r=rand(450,this.map.islandR-120);
        const x=this.map.cx+Math.cos(ang)*r,y=this.map.cy+Math.sin(ang)*r;
        if(this.map.isOnIsland(x,y)){ const dm=this.game?this.game.getDifficultyMultiplier():{hp:1,atk:1}; this.enemies.push(new Enemy(x,y,1,1,'hooker',this.stage,dm)); break; }
      }
    }
  }
  _rnd(tier,plvl,player=null){
    const mn=tier===1?280:tier===2?550:950,mx=tier===1?520:tier===2?1000:1330;
    const minFromPlayer=player?220:0;
    const rr=Math.random(),rar=rr<0.06?'hooker':rr<0.18?'elite':rr<0.38?'rare':'normal';
    for(let a=0;a<14;a++){
      const ang=rand(0,PI2),r=rand(mn,Math.min(mx,this.map.islandR-85));
      const x=this.map.cx+Math.cos(ang)*r,y=this.map.cy+Math.sin(ang)*r;
      if(!this.map.isOnIsland(x,y))continue;
      if(minFromPlayer>0&&player&&dist(x,y,player.x,player.y)<minFromPlayer)continue;
      const dm=this.game?this.game.getDifficultyMultiplier():{hp:1,atk:1};
      this.enemies.push(new Enemy(x,y,tier,plvl,rar,this.stage,dm)); return;
    }
  }
  tick(player,particles,ft,projs){
    for(const e of this.enemies){
      if(!e.dead){e.tick(player,particles,ft,projs);continue;}
      if(e.deathT>0){e.deathT--;continue;}
      e.respT++;if(e.respT>=460){e.respT=0;e.respawn(player.level);}
    }
    this.spawnT++;
    if(this.spawnT>=this.spawnInterval){
      this.spawnT=0;
      if(this.enemies.filter(e=>!e.dead).length<24){
        const t=Math.random()<0.5?1:Math.random()<0.65?2:3;this._rnd(t,player.level,player);
      }
    }
  }
  checkKills(player,game){
    const xpMul=this.stage===2?1.55:1;
    for(const e of this.enemies){
      if(!e.dead||e.rewGiven||e.deathT<=0)continue;
      e.rewGiven=true;
      if(game){
        if(game.stats) game.stats.totalDealt+=e._damageTaken||0;
        game.hitStopFrames=e.rarity==='elite'?4:e.rarity==='rare'||e.rarity==='hooker'?3:2;
        if(e.rarity==='elite') game.cam.doShake(5);
      }
      const xp=Math.floor(e.reward.exp*(1+(player.level-1)*0.05)*1.35*xpMul);
      const healAmt=Math.min(12,2+e.tier*2+ (e.rarity==='elite'?3:e.rarity==='rare'||e.rarity==='hooker'?1:0));
      player.gainExp(xp);player.mana+=e.reward.mn+(e.eliteBonus||0);player.heal(healAmt);player.kills++;
      const mobName=e.rarity==='hooker'?'Хукер':e.rarity==='elite'?'Элит':'';
      if(e.dropAb){
        const have=Object.values(player.slots).filter(Boolean);
        const available=AKEYS.filter(a=>!have.includes(a));
        if(available.length){ player.grantAbility(available[randInt(0,available.length-1)]); if(_audio()&&audio) audio.playSfx('pickup'); }
      }
    }
  }
  draw(ctx,cam){ for(const e of this.enemies){if(!e.dead)e.draw(ctx,cam);} }
}

// ================================================================
// INPUT — e.code (работает на любой раскладке!)
// ================================================================
class Input {
  constructor(){
    this.keys={};this.joy={active:false,dx:0,dy:0};this.dx=0;this.dy=0;
    this.qp=false;this.ep=false;this.rp=false;this.spaceUpg=false;
    // e.code — физический код клавиши, не зависит от языка
    document.addEventListener('keydown',ev=>{
      this.keys[ev.code]=true;
      if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(ev.code))ev.preventDefault();
      if(document.activeElement?.tagName==='INPUT')return;
      if(ev.code==='KeyQ'||ev.code==='Digit1')this.qp=true;
      if(ev.code==='KeyE'||ev.code==='Digit2')this.ep=true;
      if(ev.code==='KeyR'||ev.code==='Digit3')this.rp=true;
      if(ev.code==='Space'&&!ev.repeat)this.spaceUpg=true;
    });
    document.addEventListener('keyup',ev=>{ this.keys[ev.code]=false; });
    // Джойстик
    const base=document.getElementById('joystick-base'),knob=document.getElementById('joystick-knob');
    let ox=0,oy=0;const md=38;
    const onS=(x,y)=>{this.joy.active=true;ox=x;oy=y;};
    const onM=(x,y)=>{
      if(!this.joy.active)return;
      let dx=x-ox,dy=y-oy;const d=Math.sqrt(dx*dx+dy*dy);
      if(d>md){dx=dx/d*md;dy=dy/d*md;}
      knob.style.transform=`translate(${dx}px,${dy}px)`;this.joy.dx=dx/md;this.joy.dy=dy/md;
    };
    const onE=()=>{this.joy.active=false;this.joy.dx=0;this.joy.dy=0;knob.style.transform='';};
    base.addEventListener('touchstart',e=>{e.preventDefault();onS(e.touches[0].clientX,e.touches[0].clientY);},{passive:false});
    base.addEventListener('touchmove',e=>{e.preventDefault();onM(e.touches[0].clientX,e.touches[0].clientY);},{passive:false});
    base.addEventListener('touchend',onE);
    base.addEventListener('mousedown',e=>onS(e.clientX,e.clientY));
    window.addEventListener('mousemove',e=>{if(this.joy.active)onM(e.clientX,e.clientY);});
    window.addEventListener('mouseup',()=>{if(this.joy.active)onE();});
  }
  tick(){
    let dx=0,dy=0;
    if(this.keys['KeyW']   ||this.keys['ArrowUp'])   dy-=1;
    if(this.keys['KeyS']   ||this.keys['ArrowDown'])  dy+=1;
    if(this.keys['KeyA']   ||this.keys['ArrowLeft'])  dx-=1;
    if(this.keys['KeyD']   ||this.keys['ArrowRight']) dx+=1;
    if(dx===0&&dy===0&&this.joy.active){dx=this.joy.dx;dy=this.joy.dy;}
    this.dx=dx;this.dy=dy;
  }
  consumeAb(){ const q=this.qp,e=this.ep,r=this.rp;this.qp=false;this.ep=false;this.rp=false;return{q,e,r}; }
  consumeSpaceUpg(){ const v=this.spaceUpg;this.spaceUpg=false;return v; }
}

// ── Система апгрейдов + Админ ─────────────────────────────────────
class UpgSystem {
  constructor(player){
    this.p=player;
    this.items=[
      {key:'attack',name:'⚔️ Сила атаки',  desc:'+5 урона'},
      {key:'health',name:'❤️ Здоровье',     desc:'+25 макс.HP'},
      {key:'speed', name:'💨 Скорость',      desc:'+0.25 скорости'},
      {key:'range', name:'🎯 Радиус атаки',  desc:'+18px радиуса'},
      {key:'regen', name:'✨ Регенерация',   desc:'+0.9 HP/2.5с'},
    ];
    document.getElementById('admin-btn').addEventListener('click',()=>{
      const v=document.getElementById('admin-input').value,s=document.getElementById('admin-status');
      if(v==='2010'){adminMode=true;s.textContent='✅ Режим тестировщика!';s.className='ok';document.getElementById('admin-bonus-row').classList.remove('hidden');this.render();notify('🔑 Всё бесплатно!','#60e070');}
      else{s.textContent='❌ Неверный код';s.className='err';setTimeout(()=>{s.textContent='';s.className='';},2000);}
    });
    document.getElementById('admin-input').addEventListener('keydown',e=>{if(e.key==='Enter')document.getElementById('admin-btn').click();});
    document.getElementById('admin-bonus-btn').addEventListener('click',()=>{
      if(!adminMode)return;
      this.p.mana+=500;this.p.gainExp(200);this.render();notify('+500 ⚡ и +200 XP','#60e070');
    });
  }
  render(){
    const p=this.p;
    const stage=p.map?p.map.stage:1;
    document.getElementById('upg-mana').textContent=Math.floor(p.mana);
    const list=document.getElementById('upgrades-list');list.innerHTML='';
    for(const item of this.items){
      const maxCap=getUpgMax(stage,item.key);
      const lvl=p.upg[item.key],isMax=lvl>=maxCap;
      const cost=isMax?'—':adminMode?0:p._cost(item.key);
      const canBuy=!isMax&&(adminMode||p.mana>=p._cost(item.key));
      const div=document.createElement('div');div.className='upgrade-item';
      div.innerHTML=`<div class="upg-info"><div class="upg-name">${item.name}</div><div class="upg-desc">${item.desc}</div><div class="upg-level">Ур. ${lvl}/${maxCap}${stage===2?' (II)':''}</div></div>
        <button class="upg-buy${isMax?' maxed':adminMode&&!isMax?' admin-free':''}" ${canBuy?'':'disabled'} data-key="${item.key}">
        ${isMax?'✅МАКС':adminMode?'🔑FREE':`⚡${cost}`}</button>`;
      list.appendChild(div);
    }
    list.querySelectorAll('.upg-buy:not(.maxed)').forEach(btn=>{
      btn.addEventListener('click',()=>{
        const res=p.applyUpg(btn.dataset.key);
        if(res==='ok'){notify('✅ Применено!','#60e070');this.render();}
        else if(res==='nomana')notify('❌ Мало энергии!','#ff4d6d');
      });
    });
    this._profile();
  }
  _profile(){
    const p=this.p;
    const pnick=document.getElementById('profile-nick');if(pnick)pnick.textContent=p.nickname;
    const pav=document.getElementById('profile-avatar');if(pav){pav.style.background=p.ballColor||'#c97bff';pav.style.width='28px';pav.style.height='28px';pav.style.borderRadius='50%';pav.textContent='';}
    document.getElementById('profile-lvl').textContent=p.level;
    document.getElementById('pstat-hp').textContent=`${Math.ceil(p.hp)}/${p.maxHp}`;
    document.getElementById('pstat-atk').textContent=p.atkPow;
    document.getElementById('pstat-range').textContent=`${Math.round(p.atkRange)}px`;
    document.getElementById('pstat-speed').textContent=p.spd.toFixed(2);
    document.getElementById('pstat-regen').textContent=p.regenAmt>0?`+${p.regenAmt.toFixed(1)}`:'—';
    document.getElementById('pstat-kills').textContent=p.kills;
    const al=document.getElementById('profile-abilities-list');al.innerHTML='';
    for(const s of SLOTS){
      const id=p.slots[s],def=id?ADEFS[id]:null,div=document.createElement('div');
      div.className='profile-ab-item';div.textContent=def?`${s.toUpperCase()}: ${def.icon} ${def.name}`:`${s.toUpperCase()}: —`;
      al.appendChild(div);
    }
  }
}

// ── UI ───────────────────────────────────────────────────────────
class UI {
  constructor(player){ this.p=player;this.mob=/Mobi|Android/i.test(navigator.userAgent)||window.innerWidth<700; }
  setupMob(){ if(this.mob||window.innerWidth<700)document.getElementById('joystick-area').style.display='block'; }
  tick(stage){
    const p=this.p;
    const set=(id,fn)=>{ const el=document.getElementById(id); if(el)fn(el); };
    set('hp-bar',e=>{ e.style.width=`${(p.hp/(p.maxHp||1))*100}%`; });
    set('hp-text',e=>{ e.textContent=`${Math.ceil(p.hp)}/${p.maxHp}`; });
    set('exp-bar',e=>{ e.style.width=`${(p.exp/(p.expNext||1))*100}%`; });
    set('exp-text',e=>{ e.textContent=`${Math.floor(p.exp)}/${p.expNext||100}`; });
    set('player-level',e=>{ e.textContent=p.level; });
    set('mana-val',e=>{ e.textContent=Math.floor(p.mana); });
    if(stage) set('hud-stage',e=>{ e.textContent=stage; });
    const mapStage=p.map?p.map.stage:1;
    const canBuy=Object.keys(p.upg).some(k=>p.upg[k]<getUpgMax(mapStage,k)&&(adminMode||p.mana>=p._cost(k)));
    set('btn-upgrade',e=>{ e.classList.toggle('glow',canBuy); });
    this._abBar(p);this._fxBar(p,canBuy);
  }
  _abBar(p){
    for(const slot of SLOTS){
      const se=document.getElementById(`slot-${slot}`),ie=document.getElementById(`icon-${slot}`);
      const ne=document.getElementById(`name-${slot}`),ce=document.getElementById(`cd-${slot}`);
      if(!ne||!ce||!se||!ie)continue;
      const id=p.slots[slot],cd=p.cds[slot];
      if(!id){se.className='ability-slot empty-slot';ie.textContent='—';ne.textContent='';ce.textContent='';this._ov(se,0);continue;}
      const def=ADEFS[id];ie.textContent=def.icon;ne.textContent=def.name;
      if(cd>0){se.className='ability-slot has-ability on-cooldown';ce.textContent=`${Math.ceil(cd/60)}с`;this._ov(se,(cd/(def.cd*60))*100);}
      else{se.className='ability-slot has-ability ready';ce.textContent='ГОТОВО';this._ov(se,0);}
    }
  }
  _ov(el,pct){
    let ov=el.querySelector('.cd-overlay');
    if(!ov){ov=document.createElement('div');ov.className='cd-overlay';el.appendChild(ov);}
    ov.style.height=pct+'%';
  }
  _fxBar(p,canBuy){
    const bar=document.getElementById('effect-bar');
    if(bar){
      bar.innerHTML='';
      if(p.fx.shieldT>0)bar.innerHTML+=`<div class="effect-badge" style="color:#60c0ff;border-color:#60c0ff55;background:rgba(96,192,255,0.1)">🛡️ ${Math.ceil(p.fx.shieldT/60)}с</div>`;
      if(p.stunT>0)        bar.innerHTML+=`<div class="effect-badge" style="color:#ffee60;border-color:#ffee6055;background:rgba(255,238,96,0.1)">⚡ ОГЛ ${Math.ceil(p.stunT/60)}с</div>`;
      if(p.slowT>0)        bar.innerHTML+=`<div class="effect-badge" style="color:#a060ff;border-color:#a060ff55;background:rgba(160,96,255,0.1)">🌀 МЕД ${Math.ceil(p.slowT/60)}с</div>`;
    }
    // Дополнительно показываем активный эффект сверху экрана
    const se=document.getElementById('status-effect');
    if(!se)return;
    let txt='';
    if(p.fx.shieldT>0)     txt=`🛡️ Щит ${Math.ceil(p.fx.shieldT/60)}с`;
    else if(p.stunT>0)     txt=`⚡ Оглушён ${Math.ceil(p.stunT/60)}с`;
    else if(p.slowT>0)     txt=`🌀 Замедлен ${Math.ceil(p.slowT/60)}с`;
    if(txt){
      se.textContent=txt;
      se.classList.remove('hidden');
    } else {
      se.textContent='';
      se.classList.add('hidden');
    }
  }
  bossBar(boss){
    const hud=document.getElementById('boss-hud');
    if(!boss||boss.dead){hud.classList.add('hidden');return;}
    hud.classList.remove('hidden');
    document.getElementById('boss-name-label').textContent=boss.name+(boss.ph3?' ☠':boss.ph2?' ⚠':'');
    document.getElementById('boss-bar').style.width=`${(boss.hp/boss.maxHp)*100}%`;
    document.getElementById('boss-hp-text').textContent=`${Math.ceil(boss.hp)} / ${boss.maxHp}`;
  }
}

// ── Меню ──────────────────────────────────────────────────────────
class Menu {
  constructor(){
    this.nick='';this.ballColor='#c97bff';
    const row=document.getElementById('color-row');
    if(row){
      row.querySelectorAll('.color-btn').forEach(btn=>{
        btn.addEventListener('click',()=>{
          row.querySelectorAll('.color-btn').forEach(b=>b.classList.remove('selected'));
          btn.classList.add('selected');this.ballColor=btn.dataset.color||'#c97bff';
        });
      });
    }
    document.querySelectorAll('.difficulty-btn').forEach(btn=>{
      btn.addEventListener('click',()=>{
        document.querySelectorAll('.difficulty-btn').forEach(b=>b.classList.remove('selected'));
        btn.classList.add('selected');
      });
    });
    document.getElementById('btn-nick-confirm').addEventListener('click',()=>this._ok());
    document.getElementById('nick-input').addEventListener('keydown',e=>{if(e.key==='Enter')this._ok();});
    document.getElementById('btn-start-game').addEventListener('click',()=>{
      document.getElementById('instruction-screen').classList.add('hidden');
      document.getElementById('game-screen').classList.remove('hidden');
      const diffEl=document.querySelector('.difficulty-btn.selected');
      const diff=diffEl?diffEl.dataset.difficulty||'medium':'medium';
      const colEl=document.querySelector('#color-row .color-btn.selected');const ballColor=colEl?colEl.dataset.color||'#c97bff':'#c97bff';
      startGame(this.nick,ballColor,null,diff);
    });
  }
  _ok(){
    const v=document.getElementById('nick-input').value.trim();
    if(v.length<2){
      const inp=document.getElementById('nick-input');
      inp.style.borderColor='#ff4d6d';inp.style.boxShadow='0 0 12px #ff4d6d44';
      setTimeout(()=>{inp.style.borderColor='';inp.style.boxShadow='';},900);return;
    }
    this.nick=v.slice(0,18);
    const sel=document.querySelector('#color-row .color-btn.selected');if(sel)this.ballColor=sel.dataset.color||'#c97bff';
    document.getElementById('instr-nick-name').textContent=this.nick;
    document.getElementById('nick-screen').classList.add('hidden');
    document.getElementById('instruction-screen').classList.remove('hidden');
  }
  show(){
    document.getElementById('nick-screen').classList.remove('hidden');
    _spawnBG('nick-particles');_spawnBG('instr-particles');
  }
}
function _spawnBG(id){
  const c=document.getElementById(id);if(!c||c.children.length)return;
  for(let i=0;i<36;i++){
    const d=document.createElement('div'),sz=rand(2,6);
    Object.assign(d.style,{position:'absolute',width:sz+'px',height:sz+'px',borderRadius:'50%',
      left:rand(0,100)+'%',top:rand(0,100)+'%',background:Math.random()<0.5?'#6ec6ff':'#c97bff',
      opacity:rand(0.12,0.55),pointerEvents:'none',
      animation:`float ${rand(6,18)}s ${rand(0,10)}s ease-in-out infinite alternate`});
    c.appendChild(d);
  }
}

// ================================================================
// GAME — главный цикл
// ================================================================
class Game {
  constructor(nick,ballColor='#c97bff',savedState=null,difficulty='medium'){
    this.difficulty=savedState?.difficulty||difficulty;
    this.cv=document.getElementById('game-canvas');
    if(!this.cv)throw new Error('Arcane Realm: элемент #game-canvas не найден.');
    this.ctx=this.cv.getContext('2d',{alpha:false});
    if(!this.ctx)throw new Error('Arcane Realm: не удалось получить 2d контекст canvas.');
    this._resize();window.addEventListener('resize',()=>this._resize());
    this.stage=savedState&&savedState.stage?savedState.stage:1;
    this.phase='exploring';
    this.map=new GameMap(this.stage);
    this.player=new Player(this.map);
    this.player.nickname=savedState?savedState.nick:nick;
    this.player.ballColor=savedState?.player?.ballColor||ballColor;
    const ha=document.getElementById('hud-avatar');
    if(ha){ ha.style.background=this.player.ballColor; ha.style.width='12px'; ha.style.height='12px'; ha.style.borderRadius='50%'; ha.style.display='inline-block'; ha.style.verticalAlign='middle'; ha.textContent=''; }
    document.getElementById('hud-nick-name').textContent=this.player.nickname;
    this.cam=new Camera();this.input=new Input();
    this.spawner=new Spawner(this.map,this.stage);
    this.spawner.game=this;
    this.ui=new UI(this.player);this.upgs=new UpgSystem(this.player);
    this.particles=[];this.ftexts=[];this.projs=[];this.pickups=[]; this.pickupSpawnT=0;
    this.portal=null;this.boss=null;
    this.running=false;this.paused=false;this.dyingShown=false;this._bossOver=false;
    this._upgradeOpen=false;
    this._wantUpgradeOpen=false;
    this._lastUpgradeOpenT=0;
    this._lastUpgradeCloseT=0;
    this.__dbgErrorLogged=false;
    this._mobile=/Mobi|Android/i.test(navigator.userAgent)||window.innerWidth<700;
    this.hitStopFrames=0;
    this.stats={runStartTime:0,bossStartTime:0,totalDealt:0,totalTaken:0};
    this.runStats=null; this._saveT=0;
    const btnUpg=document.getElementById('btn-upgrade');
    if(btnUpg){
      btnUpg.setAttribute('tabindex','-1');
      btnUpg.addEventListener('click', (e)=>{
        if(e.detail===0)return;
        this._wantUpgradeOpen=true;
      });
    }
    document.getElementById('btn-close-upg').addEventListener('click',()=>this._closeUpg());
    document.getElementById('btn-settings-ingame').addEventListener('click',()=>{
      this.paused=true;
      document.getElementById('settings-screen').classList.remove('hidden');
      _audio(); if(audio){ const m=document.getElementById('setting-master'); m.value=Math.round(audio.master*100); document.getElementById('setting-master-val').textContent=m.value+'%'; const mu=document.getElementById('setting-music'); mu.value=Math.round(audio.musicVol*100); document.getElementById('setting-music-val').textContent=mu.value+'%'; const sf=document.getElementById('setting-sfx'); sf.value=Math.round(audio.sfxVol*100); document.getElementById('setting-sfx-val').textContent=sf.value+'%'; }
    });
    document.getElementById('btn-respawn').addEventListener('click',  ()=>this._respawn());
    document.getElementById('btn-continue').addEventListener('click', ()=>this._afterBoss());
    document.getElementById('btn-play-again').addEventListener('click',()=>location.reload());
    const resClose=document.getElementById('btn-result-close'); if(resClose) resClose.addEventListener('click',()=>{ document.getElementById('result-screen').classList.add('hidden'); location.reload(); });
    ['q','e','r'].forEach(slot=>{
      const el=document.getElementById('slot-'+slot);
      if(el)el.addEventListener('click',()=>{
        if(!this.player.slots[slot])return;
        const cd=this.player.cds[slot]||0;
        if(cd<=0){ if(slot==='q')this.input.qp=true; else if(slot==='e')this.input.ep=true; else this.input.rp=true; }
      });
    });
    const ab=document.getElementById('admin-boss-btn');if(ab)ab.addEventListener('click',()=>{if(!adminMode)return;this._closeUpg();this._adminGoToBoss();});
    const akb=document.getElementById('admin-kill-boss-btn');if(akb)akb.addEventListener('click',()=>{if(!adminMode)return;this._adminKillBoss();});
    const am=document.getElementById('admin-map2-btn');if(am)am.addEventListener('click',()=>{if(!adminMode)return;this._closeUpg();this._adminGoToLevel2();});
    if(savedState&&savedState.player){
      const p=savedState.player;
      this.player.level=p.level||1;this.player.maxHp=p.maxHp||this.player.maxHp;this.player.hp=Math.min(p.hp||this.player.hp,this.player.maxHp);
      this.player.exp=p.exp||0;this.player.expNext=p.expNext||this.player.expNext;this.player.mana=p.mana||0;this.player.kills=p.kills||0;
      if(p.ballColor) this.player.ballColor=p.ballColor;
      if(p.upg) Object.assign(this.player.upg,p.upg);
      if(p.slots) Object.assign(this.player.slots,p.slots);
      this.player.x=this.map.cx;this.player.y=this.map.cy;
      document.getElementById('hud-stage').textContent=String(this.stage);
    }
  }
  getDifficultyMultiplier(bossStage=null){
    const m={ easy: { hp: 0.35, atk: 0.35, projSpd: 0.7 }, medium: { hp: 1, atk: 1, projSpd: 1 }, hard: { hp: 1.5, atk: 1.5, projSpd: 1 } };
    let out=m[this.difficulty]||m.medium;
    if(this.difficulty==='medium'&&bossStage!=null){
      if(bossStage===1)out={ hp: 1.3, atk: 1.3, projSpd: 1 };
      if(bossStage===2)out={ hp: 0.7, atk: 0.7, projSpd: 1 };
    }
    return out;
  }
  getSaveData(){
    const p=this.player;
    return { nick: p.nickname, ballColor: p.ballColor, stage: this.stage, difficulty: this.difficulty, player: { level: p.level, maxHp: p.maxHp, hp: p.hp, exp: p.exp, expNext: p.expNext, mana: p.mana, upg: {...p.upg}, kills: p.kills, slots: {...p.slots}, ballColor: p.ballColor } };
  }
  _resize(){ this.cv.width=window.innerWidth;this.cv.height=window.innerHeight; }
  start(){
    this.running=true; this.stats.runStartTime=Date.now();
    // Сразу ставим камеру на игрока, иначе первый кадр и долго после — край карты (чёрный экран)
    const W=this.cv.width,H=this.cv.height;
    const vw=this._mobile?W*1.2:W,vh=this._mobile?H*1.2:H;
    this.cam.x=this.player.x-vw/2;
    this.cam.y=this.player.y-vh/2;
    _audio(); if(audio) audio.playMusic('explore');
    this.ui.setupMob(); this._loop();
  }
  _loop(){
    if(!this.running)return;
    requestAnimationFrame(()=>this._loop());
    if(document.hidden)return;
    try{
      this._draw();
      if(this.hitStopFrames>0){ this.hitStopFrames--; return; }
      if(!this.paused)this._tick();
    }catch(err){
      if(!this.__dbgErrorLogged){
        this.__dbgErrorLogged=true;
        console.error('[Arcane Realm] Ошибка в игровом цикле:', err);
        if(err&&err.stack) console.error(err.stack);
        notify('⚠️ Игра остановилась. Открой консоль (F12) для подробностей.','#ff6060');
      }
      this.running=false;
    }
  }

  _tick(){
    this.input.tick();
    const now=Date.now();
    const spaceCooldown=600;
    const afterCloseGrace=350;
    if(!this.paused&&this.input.consumeSpaceUpg()&&(now-this._lastUpgradeOpenT>spaceCooldown)&&(now-this._lastUpgradeCloseT>afterCloseGrace))this._wantUpgradeOpen=true;
    if(this._wantUpgradeOpen){
      const upgEl=document.getElementById('upgrade-screen');
      if(upgEl&&upgEl.classList.contains('hidden')){ this._wantUpgradeOpen=false; this._lastUpgradeOpenT=now; this._openUpg(); }
    }
    const ab=this.input.consumeAb();
    const allE=this.phase==='boss'&&this.boss?[this.boss,...this.boss.minions]:this.spawner?this.spawner.enemies:[];
    if(ab.q)this.player.useAbility('q',this.input,allE,this.particles);
    if(ab.e)this.player.useAbility('e',this.input,allE,this.particles);
    if(ab.r)this.player.useAbility('r',this.input,allE,this.particles);
    if(this.phase==='exploring')this._tickExplore();
    else if(this.phase==='boss')this._tickBoss();
    // bossWin: только камера + UI (частицы/снаряды гаснут сами)
    else if(this.phase==='bossWin'){
      const vw=this._mobile?this.cv.width*1.2:this.cv.width,vh=this._mobile?this.cv.height*1.2:this.cv.height;
      this.cam.follow(this.player,vw,vh);
      this.ui.tick(this.stage);
    }
    // Снаряды и частицы тикают во всех фазах кроме win/transition
    this._saveT++;
    if(this._saveT>=300){ this._saveT=0; try{ localStorage.setItem('arcanerealm_save',JSON.stringify(this.getSaveData())); }catch(_){} }
    if(this.phase!=='win'&&this.phase!=='transition'){
      const tgts=this.phase==='boss'&&this.boss?[this.boss,...this.boss.minions]:this.spawner?this.spawner.enemies:[];
      const maxProj=this._mobile?50:80;const maxPart=this._mobile?200:400;
      for(let i=this.projs.length-1;i>=0;i--){ this.projs[i].tick(this.particles,this.ftexts,this.player,tgts,this); if(this.projs[i].dead)this.projs.splice(i,1); }
      for(let i=this.particles.length-1;i>=0;i--){ tickP(this.particles[i]); if(this.particles[i]._dead){ this.particles[i]=this.particles[this.particles.length-1]; this.particles.pop(); } }
      for(let i=this.ftexts.length-1;i>=0;i--){ this.ftexts[i].tick(); if(this.ftexts[i].dead)this.ftexts.splice(i,1); }
      if(this.particles.length>maxPart)this.particles.splice(0,this.particles.length-maxPart);
      if(this.projs.length>maxProj)this.projs.splice(0,this.projs.length-maxProj);
    }
  }
  _tickExplore(){
    if(!this.player.dead){
      this.player.tick(this.input,this.spawner.enemies,this.particles,this.ftexts,this.projs,this);
      this.spawner.tick(this.player,this.particles,this.ftexts,this.projs);
      this.spawner.checkKills(this.player,this);
      this._tickPickups();
      this.pickupSpawnT++;
      if(this.pickupSpawnT>=40*60){
        this.pickupSpawnT=0;
        const type='heart';
        if(!this.player._heartRevive){
          for(let a=0;a<18;a++){
            const ang=rand(0,PI2),r=rand(200,this.map.islandR-100);
            const x=this.map.cx+Math.cos(ang)*r,y=this.map.cy+Math.sin(ang)*r;
            if(this.map.isOnIsland(x,y)&&dist(x,y,this.player.x,this.player.y)>180){
              this.pickups.push(new Pickup(x,y,type,this.map));
              break;
            }
          }
        }
      }
      const vw=this._mobile?this.cv.width*1.2:this.cv.width,vh=this._mobile?this.cv.height*1.2:this.cv.height;
      this.cam.follow(this.player,vw,vh);
      this.ui.tick(this.stage);
      if(this.player.inv===44)this.cam.doShake(6);
      const needLvl=this.stage===1?5:10;
      if(!this.portal&&this.player.level>=needLvl)this._spawnPortal();
      if(this.portal){this.portal.tick();if(this.portal.overlaps(this.player)){this.portal.active=false;document.getElementById('portal-hint').classList.add('hidden');this._startBoss();}}
    } else if(!this.dyingShown){this.dyingShown=true;this.cam.doShake(14);setTimeout(()=>this._showDeath(),900);}
  }
  _tickPickups(){
    const enemies=this.phase==='boss'&&this.boss?[this.boss,...this.boss.minions]:(this.spawner?this.spawner.enemies:[]);
    for(const p of this.pickups)p.tick(this.player,this.particles,enemies,this);
    this.pickups=this.pickups.filter(p=>!p.dead);
  }
  _tickBoss(){
    if(!this.boss)return;
    if(!this.player.dead){
      const bE=[this.boss,...this.boss.minions];
      this.player.tick(this.input,bE,this.particles,this.ftexts,this.projs,this);
      // Тикаем босса только пока он жив
      if(!this.boss.dead){
        this.boss.tick(this.player,this.particles,this.ftexts,this.projs);
      }
      const vw=this._mobile?this.cv.width*1.2:this.cv.width,vh=this._mobile?this.cv.height*1.2:this.cv.height;
      this.cam.follow(this.player,vw,vh);
      this.ui.tick(this.stage);this.ui.bossBar(this.boss);
      if(this.player.inv===44)this.cam.doShake(6);
      if(this.boss.dead&&!this._bossOver){
        this._bossOver=true;
        this.hitStopFrames=8;
        this._onBossDead();
      }
    } else if(!this.dyingShown){
      this.dyingShown=true;this.cam.doShake(14);setTimeout(()=>this._showDeath(),900);
    }
  }

  // ── НОВЫЙ МЕТОД: вызывается ровно один раз при смерти босса ──────
  // Очищает projectiles/timers/HUD, запускает авто-переход без кнопки
  _onBossDead(){
    // 1. Убираем все вражеские снаряды — только снаряды игрока остаются
    this.projs=this.projs.filter(p=>p.owner==='player');
    // 2. Камера-шейк + уведомление
    this.cam.doShake(22);
    if(_audio()&&audio){ audio.playMusic('victory'); audio.playSfx('pickup'); }
    notify(`💀 ${this.boss.name} ПОВЕРЖЕН!`,'#ffd060');
    // 3. Убираем boss HUD немедленно
    this.ui.bossBar(null);
    // 4. Меняем фазу — _tickBoss больше не будет гонять тяжёлую логику
    this.phase='bossWin';
    // 5. Авто-переход: для stage 1 → Level 2, для stage 2 → Win Screen
    if(this.stage===1){
      setTimeout(()=>this._doLevel2Transition(),2200);
    } else {
      setTimeout(()=>this._winScreen(),2200);
    }
  }

  // ── НОВЫЙ МЕТОД: безопасный переход на Level 2 ───────────────────
  // Гарантированно чистит все ссылки, пересоздаёт карту и Spawner
  _doLevel2Transition(){
    // Полная очистка состояния boss-фазы
    this.boss=null;
    this.projs=[];
    this.particles=[];
    this.stage=2;
    this.phase='transition';
    const tr=document.getElementById('level-transition');
    document.getElementById('transition-icon').textContent='🐉';
    document.getElementById('transition-title').textContent='УРОВЕНЬ 2';
    document.getElementById('transition-sub').textContent='Земля льда и тьмы. Финальный босс ждёт тебя.';
    tr.classList.remove('hidden');
    if(_audio()&&audio) audio.playSfx('pickup');
    // Через 3 сек — создаём новую карту и продолжаем игру
    setTimeout(()=>{
      tr.classList.add('hidden');
      // Пересоздаём всё необходимое для level 2
      this.map=new GameMap(2);
      this.player.map=this.map;
      this.spawner=new Spawner(this.map,2);
      // Сбрасываем игрока
      this.player.x=this.map.cx;
      this.player.y=this.map.cy;
      this.player.hp=this.player.maxHp;
      this.player.dead=false;
      this.player.inv=120;
      this.player.stunT=0;
      this.player.slowT=0;
      this.player.atkAnim={t:0,dur:16,angle:0};
      this.player.atkScale=1;
      // Очищаем оставшиеся объекты
      this.portal=null;
      this.boss=null;
      this.projs=[];
      this.dyingShown=false;
      this._bossOver=false;
      this.phase='exploring'; // ← игра продолжается
      document.getElementById('portal-hint').classList.add('hidden');
      document.getElementById('hud-stage').textContent='2';
      if(_audio()&&audio) audio.playMusic('explore');
      notify('🐉 Добро пожаловать на Уровень 2!','#30a0e0');
    },3000);
  }
  _draw(){
    const ctx=this.ctx,W=this.cv.width,H=this.cv.height;
    ctx.fillStyle='#04101e';ctx.fillRect(0,0,W,H);
    if(this._mobile){ ctx.save(); ctx.scale(1/1.2,1/1.2); }
    this.map.draw(ctx,this.cam,this.player.y);
    if(this.phase==='exploring'){
      this.spawner.draw(ctx,this.cam);
      for(const p of this.pickups)p.draw(ctx,this.cam);
      if(this.portal)this.portal.draw(ctx,this.cam);
    } else if(this.phase==='boss'&&this.boss&&!this.boss.dead){
      ctx.save();ctx.globalAlpha=0.25;ctx.fillStyle='#000010';ctx.fillRect(0,0,W,H);ctx.restore();
      this.boss.draw(ctx,this.cam);
    } else if(this.phase==='bossWin'){
      // После смерти босса: тёмная арена + только частицы и игрок
      ctx.save();ctx.globalAlpha=0.18;ctx.fillStyle='#000010';ctx.fillRect(0,0,W,H);ctx.restore();
    }
    for(const p of this.projs)p.draw(ctx,this.cam);
    this.player.draw(ctx,this.cam);
    this.map.drawTreeCrownsInFront(ctx,this.cam,this.player.y);
    const step=this._mobile&&this.particles.length>100?2:1;
    for(let i=0;i<this.particles.length;i+=step)drawP(ctx,this.particles[i]);
    for(const t of this.ftexts)t.draw(ctx);
    if(this._mobile) ctx.restore();
    this._vignette(ctx,W,H);
    this._credit(ctx,W,H);
  }
  _vignette(ctx,W,H){
    const g=ctx.createRadialGradient(W/2,H/2,H*0.35,W/2,H/2,H*0.85);
    g.addColorStop(0,'transparent');g.addColorStop(1,'rgba(0,0,0,0.5)');
    ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
  }
  // Надпись автора
  _credit(ctx,W,H){
    ctx.save();
    ctx.globalAlpha=0.32;
    ctx.font='bold 12px Exo 2,sans-serif';
    ctx.textAlign='right';
    ctx.fillStyle='#6ec6ff';
    ctx.shadowBlur=0;
    ctx.fillText('Made by Dmitry Dubynin',W-12,H-10);
    ctx.restore();
  }
  _openUpg(){
    if(_upgradeOpenLock)return;
    const el=document.getElementById('upgrade-screen');
    if(!el)return;
    if(el.getAttribute('data-open')==='1')return;
    _upgradeOpenLock=true;
    el.setAttribute('data-open','1');
    this._upgradeOpen=true;
    this.paused=true;document.getElementById('pause-badge').classList.remove('hidden');this.upgs.render();el.classList.remove('hidden');
  }
  _closeUpg(){
    _upgradeOpenLock=false;
    this._lastUpgradeCloseT=Date.now();
    const el=document.getElementById('upgrade-screen');
    if(el)el.setAttribute('data-open','0');
    this._upgradeOpen=false;
    this._wantUpgradeOpen=false;
    this.paused=false;document.getElementById('pause-badge').classList.add('hidden');if(el)el.classList.add('hidden');
  }
  _spawnPortal(){
    const a=rand(0,PI2);
    this.portal=new Portal(this.map.cx+Math.cos(a)*300,this.map.cy+Math.sin(a)*300);
    document.getElementById('portal-hint').classList.remove('hidden');
    notify('🌀 Портал открылся! Найди его!','#6ec6ff');
  }
  _startBoss(){
    this.phase='boss';this.dyingShown=false;this._bossOver=false;
    this.stats.bossStartTime=Date.now();
    if(_audio()&&audio) audio.playMusic('boss');
    this.boss=new Boss(this.map.cx,this.map.cy-300,this.stage,this);
    const bm=this.getDifficultyMultiplier(this.stage);
    this.boss.maxHp=Math.floor(this.boss.maxHp*bm.hp);this.boss.hp=this.boss.maxHp;
    this.boss.atk=Math.floor(this.boss.atk*bm.atk);
    this.player.x=this.map.cx;this.player.y=this.map.cy+260;this.player.inv=120;this.projs=[];
    notify(`⚔️ Бой с боссом: ${this.boss.name}!`,'#ff4060');this.ui.bossBar(this.boss);
  }
  _adminGoToBoss(){
    if(this.phase==='boss'||this.phase==='bossWin')return;
    this.portal=null;this._startBoss();notify('🔑 Тест: переход к боссу','#60e070');
  }
  _adminKillBoss(){
    if(this.phase!=='boss'||!this.boss||this.boss.dead)return;
    this.boss.hp=0;this.boss.dead=true;
    this._closeUpg();this._bossOver=true;this.hitStopFrames=8;
    this._onBossDead();
    notify('🔑 Босс убит (тест)','#60e070');
  }
  _adminGoToLevel2(){
    if(this.stage===2)return;
    this.boss=null;this.portal=null;this.projs=[];this.particles=[];
    this.stage=2;this.map=new GameMap(2);this.player.map=this.map;
    this.spawner=new Spawner(this.map,2);
    this.player.x=this.map.cx;this.player.y=this.map.cy;this.player.hp=this.player.maxHp;this.player.dead=false;this.player.inv=120;
    this.phase='exploring';document.getElementById('portal-hint').classList.add('hidden');
    document.getElementById('hud-stage').textContent='2';
    notify('🔑 Тест: карта 2','#60e070');
  }
  _showBossWin(){
    document.getElementById('victory-title').textContent=`${this.boss.name} ПОВЕРЖЕН!`;
    document.getElementById('victory-sub').textContent=this.stage===1?'Открывается Уровень 2...':'Ты победил Arcane Realm!';
    document.getElementById('boss-victory').classList.remove('hidden');this.ui.bossBar(null);
  }
  _afterBoss(){
    document.getElementById('boss-victory').classList.add('hidden');
    if(this.stage===1)this._toLevel2();else this._winScreen();
  }
  _toLevel2(){
    this.stage=2;this.phase='transition';
    const tr=document.getElementById('level-transition');
    document.getElementById('transition-icon').textContent='🐉';
    document.getElementById('transition-title').textContent='УРОВЕНЬ 2';
    document.getElementById('transition-sub').textContent='Земля льда и тьмы. Новые враги. Финальный босс.';
    tr.classList.remove('hidden');
    setTimeout(()=>{
      tr.classList.add('hidden');
      this.map=new GameMap(2);this.player.map=this.map;
      this.spawner=new Spawner(this.map,2);
      this.player.x=this.map.cx;this.player.y=this.map.cy;
      this.player.hp=this.player.maxHp;this.player.dead=false;this.player.inv=120;
      this.portal=null;this.boss=null;this.projs=[];this.dyingShown=false;this._bossOver=false;
      this.phase='exploring';document.getElementById('portal-hint').classList.add('hidden');
      document.getElementById('hud-stage').textContent='2';
      if(_audio()&&audio) audio.playMusic('explore');
      notify('🐉 Добро пожаловать на Уровень 2!','#30a0e0');
    },3500);
  }
  _winScreen(){
    this.phase='win';
    if(_audio()&&audio){ audio.playMusic('victory'); audio.playSfx('pickup'); }
    const runTime=(Date.now()-this.stats.runStartTime)/1000;
    const bossTime=this.stats.bossStartTime?((Date.now()-this.stats.bossStartTime)/1000):0;
    this.runStats={ time: runTime, bossTime, kills: this.player.kills, dealt: this.stats.totalDealt, taken: this.stats.totalTaken, nick: this.player.nickname, ballColor: this.player.ballColor||'#c97bff' };
    _updateLeaderboard(this.runStats);
    this._showResultScreen();
    document.getElementById('win-nick-label').textContent=this.player.nickname;
    document.getElementById('win-stats').textContent=`Время: ${runTime.toFixed(0)} с  •  Убийств: ${this.player.kills}`;
    const winEl=document.getElementById('win-screen');
    const resEl=document.getElementById('result-screen');
    winEl.classList.remove('hidden');
    resEl.classList.add('hidden');
    const btnResults=document.getElementById('btn-show-results');
    if(btnResults){
      btnResults.onclick=()=>{ winEl.classList.add('hidden'); this._showResultScreenVisible(); };
    }
  }
  _showResultScreen(){
    if(!this.runStats)return;
    const r=this.runStats;
    document.getElementById('result-time').textContent=(r.time).toFixed(1)+' с';
    document.getElementById('result-boss-time').textContent=(r.bossTime).toFixed(1)+' с';
    document.getElementById('result-kills').textContent=r.kills;
    document.getElementById('result-dmg-dealt').textContent=r.dealt;
    document.getElementById('result-dmg-taken').textContent=r.taken;
    const lb=_getLeaderboard();
    let bestHtml='';
    if(lb.bestTime!=null) bestHtml+=`Лучшее время: ${lb.bestTime.toFixed(1)} с`;
    if(lb.bestKills!=null) bestHtml+= (bestHtml?'  |  ':'')+`Рекорд убийств: ${lb.bestKills}`;
    if(bestHtml) bestHtml='🏆 '+bestHtml;
    document.getElementById('result-best').innerHTML=bestHtml||'';
    const tableEl=document.getElementById('result-table-body');
    if(tableEl&&lb.runs&&lb.runs.length){
      tableEl.innerHTML=lb.runs.slice().reverse().slice(0,15).map((run,i)=>`<tr><td>${(run.nick||'—')}</td><td>${(run.time!=null?run.time.toFixed(1):'—')} с</td><td>${run.kills!=null?run.kills:'—'}</td><td>${run.dealt!=null?run.dealt:'—'}</td></tr>`).join('');
    } else if(tableEl) tableEl.innerHTML='';
  }
  _showResultScreenVisible(){
    document.getElementById('result-screen').classList.remove('hidden');
  }
  _showDeath(){
    const p=this.player;
    const pen=Math.floor(p.exp*0.72);p.exp=Math.max(0,p.exp-pen);
    let lvlDown=false;
    if(p.level>1&&p.exp<(p.expNext||100)*0.22){ p.level--; p.expNext=Math.floor((p.expNext||100)/1.38); p.exp=Math.min(p.exp,Math.max(0,(p.expNext||100)-1)); lvlDown=true; }
    document.getElementById('death-title').textContent=`${p.nickname} пал...`;
    document.getElementById('death-stats').textContent=`Убийств: ${p.kills}  |  Уровень: ${p.level}  |  ⚡ ${Math.floor(p.mana)}`;
    document.getElementById('death-penalty').textContent=`⚠️ Штраф: -${pen} XP`+(lvlDown?' | -1 уровень!':'');
    document.getElementById('death-screen').classList.remove('hidden');
    if(_audio()&&audio) audio.playMusic('death');
  }
  _respawn(){
    const p=this.player;
    p.x=this.map.cx;p.y=this.map.cy;p.hp=p.maxHp;p.dead=false;p.inv=120;p.stunT=0;p.slowT=0;
    this.dyingShown=false;
    if(this.phase==='boss'){this.phase='exploring';this.boss=null;this.portal=null;this._bossOver=false;this.ui.bossBar(null);}
    document.getElementById('death-screen').classList.add('hidden');
    if(_audio()&&audio) audio.playMusic('explore');
    this.projs=this.projs.filter(pr=>pr.owner==='player');
    for(let i=0;i<14;i++) this.particles.push(mkP(p.x,p.y,{vx:rand(-4,4),vy:rand(-4,4),size:rand(2,6),decay:0.04,color:Math.random()<0.5?'#c97bff':'#6ec6ff'}));
  }
}

// ── Лидерборд ───────────────────────────────────────────────────────
const LB_KEY='arcanerealm_leaderboard';
function _getLeaderboard(){
  try{
    const s=localStorage.getItem(LB_KEY);
    if(s) return JSON.parse(s);
  }catch(_){}
  return { bestTime: null, bestKills: null, runs: [] };
}
function _updateLeaderboard(runStats){
  const lb=_getLeaderboard();
  if(lb.runs==null) lb.runs=[];
  lb.runs.push({ nick: runStats.nick, ballColor: runStats.ballColor, time: runStats.time, kills: runStats.kills, dealt: runStats.dealt, taken: runStats.taken });
  if(lb.runs.length>50) lb.runs=lb.runs.slice(-50);
  if(lb.bestTime==null||runStats.time<lb.bestTime) lb.bestTime=runStats.time;
  if(lb.bestKills==null||runStats.kills>lb.bestKills) lb.bestKills=runStats.kills;
  try{ localStorage.setItem(LB_KEY,JSON.stringify(lb)); }catch(_){}
}

// ── Старт ─────────────────────────────────────────────────────────
let game;
function startGame(nick,ballColor='#c97bff',savedState=null,difficulty='medium'){
  if(savedState) game=null;
  if(!game){ game=new Game(nick,ballColor,savedState,difficulty); game.start(); }
}

let _loadingDone=false;
let _menu=null;
function _finishLoading(){
  if(_loadingDone)return;
  _loadingDone=true;
  const ls=document.getElementById('loading-screen');
  if(!ls)return;
  ls.style.opacity='0';ls.style.transition='opacity 0.8s';
  setTimeout(()=>{
    ls.style.display='none';
    document.getElementById('main-menu').classList.remove('hidden');
    _spawnBG('mainmenu-particles');
    document.body.addEventListener('click',function _unlockAudio(){
      document.body.removeEventListener('click',_unlockAudio);
      _audio(); if(audio){ audio.unlock(); audio.playMusic('explore'); }
    },{ once: true });
  },800);
}
function _setupMainMenu(){
  const mn=document.getElementById('main-menu');
  document.getElementById('btn-new-game').addEventListener('click',()=>{
    _audio(); if(audio) audio.unlock();
    mn.classList.add('hidden');
    if(!_menu)_menu=new Menu();
    _menu.show();
  });
  document.getElementById('btn-load').addEventListener('click',()=>{
    _audio(); if(audio) audio.unlock();
    const s=localStorage.getItem('arcanerealm_save');
    if(!s){ notify('Нет сохранения','#ff8060'); return; }
    try{
      const data=JSON.parse(s);
      mn.classList.add('hidden');
      document.getElementById('game-screen').classList.remove('hidden');
      startGame(data.nick,data.player?.ballColor||data.ballColor||'#c97bff',data);
    }catch(_){ notify('Ошибка загрузки','#ff4060'); }
  });
  document.getElementById('btn-settings').addEventListener('click',()=>{
    document.getElementById('settings-screen').classList.remove('hidden');
    _audio();
    if(audio){
      const m=document.getElementById('setting-master'); m.value=Math.round(audio.master*100); document.getElementById('setting-master-val').textContent=m.value+'%';
      const mu=document.getElementById('setting-music'); mu.value=Math.round(audio.musicVol*100); document.getElementById('setting-music-val').textContent=mu.value+'%';
      const sf=document.getElementById('setting-sfx'); sf.value=Math.round(audio.sfxVol*100); document.getElementById('setting-sfx-val').textContent=sf.value+'%';
      const muteEl=document.getElementById('setting-mute'); if(muteEl) muteEl.checked=!!audio._muted;
    }
  });
  document.body.addEventListener('click',e=>{
    if(!e.target.closest('button')||e.target.id==='setting-mute')return;
    _audio(); if(audio&&!audio.isMuted()) audio.playSfx('uiClick');
  });
  const muteCb=document.getElementById('setting-mute');
  if(muteCb) muteCb.addEventListener('change',()=>{
    _audio();
    if(audio){
      audio.setMuted(muteCb.checked);
      if(!muteCb.checked){
        if(typeof game!=='undefined'&&game&&game.running){
          if(game.phase==='exploring') audio.playMusic('explore');
          else if(game.phase==='boss') audio.playMusic('boss');
        } else audio.playMusic('explore');
      }
    }
  });
  document.getElementById('btn-settings-back').addEventListener('click',()=>{
    document.getElementById('settings-screen').classList.add('hidden');
    if(typeof game!=='undefined'&&game) game.paused=false;
  });
  const btnRestart=document.getElementById('btn-settings-restart');
  if(btnRestart) btnRestart.addEventListener('click',()=>{ document.getElementById('settings-screen').classList.add('hidden'); location.reload(); });
  const btnSettingsQuit=document.getElementById('btn-settings-quit');
  if(btnSettingsQuit) btnSettingsQuit.addEventListener('click',()=>{
    document.getElementById('settings-screen').classList.add('hidden');
    if(typeof game!=='undefined'&&game){ game.running=false; document.getElementById('game-screen').classList.add('hidden'); }
    document.getElementById('main-menu').classList.remove('hidden');
  });
  document.getElementById('btn-quit').addEventListener('click',()=>{ try{ window.close(); }catch(_){ notify('Закрой вкладку вручную','#8ab0cc'); } });
  ['setting-master','setting-music','setting-sfx'].forEach((id,i)=>{
    const el=document.getElementById(id);
    if(!el)return;
    const valEl=document.getElementById(id+'-val');
    el.addEventListener('input',()=>{
      const v=parseInt(el.value,10)/100;
      if(valEl) valEl.textContent=Math.round(v*100)+'%';
      _audio(); if(!audio)return;
      if(id==='setting-master') audio.setMaster(v);
      else if(id==='setting-music') audio.setMusicVol(v);
      else audio.setSfxVol(v);
      if(_audio()&&audio) audio.playSfx('uiClick');
    });
  });
}
window.addEventListener('DOMContentLoaded',()=>{
  _menu=new Menu();
  _setupMainMenu();
  const bar=document.getElementById('loading-bar');
  let p=0;
  const iv=setInterval(()=>{
    p+=rand(5,14);
    if(p>=100){clearInterval(iv);setTimeout(_finishLoading,300);}
    if(bar)bar.style.width=Math.min(p,100)+'%';
  },80);
  setTimeout(()=>{clearInterval(iv);_finishLoading();},2500);
});

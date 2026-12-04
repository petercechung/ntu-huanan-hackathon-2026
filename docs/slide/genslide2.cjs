const fs=require('fs');
const d=JSON.parse(fs.readFileSync('slidedata.json','utf8'));
const f1=v=>v.toFixed(1);
const RED='#B3362C',NAVY='#1F3A68',GR='#8E939C';
// --- motivation chart (as before)
function mainChart(){const NW=31,W=430,H=220,L=40,R=8,Tp=14,B=24,lo=-800,hi=1200;
const x=i=>L+i*(W-L-R)/(NW-1),y=v=>Tp+(hi-v)*(H-Tp-B)/(hi-lo);
const line=a=>a.slice(0,NW).map((v,i)=>(i?'L':'M')+f1(x(i))+','+f1(y(v))).join('');
const band='M'+d.p90.slice(0,NW).map((v,i)=>f1(x(i))+','+f1(y(v))).join('L')+'L'+d.p10.slice(0,NW).map((v,i)=>[i,v]).reverse().map(([i,v])=>f1(x(i))+','+f1(y(v))).join('L')+'Z';
let t='';[-800,-400,0,400,800,1200].forEach(v=>{t+=`<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" class="${v===0?'zero':'gl'}"/><text x="${L-6}" y="${y(v)+4}" class="ax" text-anchor="end">${v}</text>`});
[0,4,8,13,17,21,26,30].forEach(i=>{t+=`<text x="${x(i)}" y="${H-7}" class="ax" text-anchor="middle">${d.labels[i]}</text>`});
const g=d.firstGap,e=d.exGap;
return `<svg viewBox="0 0 ${W} ${H}" class="chart">${t}<path d="${band}" class="band"/><path d="${line(d.ex)}" class="ex"/><path d="${line(d.p50)}" class="p50"/><path d="${line(d.p10)}" class="p10"/>
<line x1="${x(g)}" x2="${x(g)}" y1="${Tp}" y2="${H-B}" class="mk r"/><line x1="${x(e)}" x2="${x(e)}" y1="${Tp}" y2="${H-B}" class="mk g"/>
<text x="${x(g)+4}" y="${Tp+10}" class="ann r">${d.labels[g]} 雷達看到缺口</text><text x="${x(e)+4}" y="${Tp+26}" class="ann g">${d.labels[e]} Excel 才看到</text><text x="${L+2}" y="${H-B-6}" class="ax">現金餘額（萬）</text></svg>`;}
// --- response curves: x = YoY -40..+40
function curve(kind){const W=210,H=128,L=30,R=16,Tp=20,B=22;const xs=[-40,40];
const fn=kind==='delay'?(yy=>d.params.delayBase+d.params.beta*Math.max(0,-yy/10)):(yy=>-d.params.elasticity*Math.max(0,-yy));
const [lo,hi]=kind==='delay'?[0,35]:[-35,0];
const x=v=>L+(v-xs[0])*(W-L-R)/(xs[1]-xs[0]),y=v=>Tp+(hi-v)*(H-Tp-B)/(hi-lo);
let p='';for(let v=-40;v<=40;v+=1)p+=(v===-40?'M':'L')+f1(x(v))+','+f1(y(fn(v)));
const zy=-24.87,zv=fn(zy);let t='';
(kind==='delay'?[0,10,20,30]:[-30,-20,-10,0]).forEach(v=>{t+=`<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" class="gl"/><text x="${L-5}" y="${y(v)+3.5}" class="ax" text-anchor="end">${v}</text>`});
[-40,-20,0,20,40].forEach(v=>{t+=`<text x="${x(v)}" y="${H-7}" class="ax" text-anchor="middle">${v>0?'+':''}${v}%</text>`});
const title=kind==='delay'?'晚付天數':'訂單變化 %';
return `<svg viewBox="0 0 ${W} ${H}" class="mini">${t}<line x1="${x(0)}" x2="${x(0)}" y1="${Tp}" y2="${H-B}" class="gl2"/>
<path d="${p}" fill="none" stroke="${NAVY}" stroke-width="2.4"/><line x1="${x(zy)}" x2="${x(zy)}" y1="${y(zv)}" y2="${H-B}" stroke="${RED}" stroke-dasharray="2 2"/>
<circle cx="${x(zy)}" cy="${y(zv)}" r="4.5" fill="${RED}"/><text x="${x(zy)+7}" y="${y(zv)+(kind==='delay'?4:-6)}" class="pt">正崴 ${kind==='delay'?'≈'+Math.round(zv)+' 天':Math.round(zv)+'%'}</text>
<text x="${L}" y="12" class="mt">${title}</text><text x="${W-R}" y="12" class="ax" text-anchor="end">買方營收年增率 →</text></svg>`;}
// --- tier bar: need vs have
function tiers(){const W=470,H=92,L=64,R=10;const op=1130,res=510,have=1170,mx=1700;const x=v=>L+v*(W-L-R)/mx;
return `<svg viewBox="0 0 ${W} ${H}" class="mini">
<text x="0" y="26" class="lab">需要</text><rect x="${x(0)}" y="12" width="${x(op)-x(0)}" height="22" fill="${NAVY}"/><rect x="${x(op)}" y="12" width="${x(op+res)-x(op)}" height="22" fill="#6F86AD"/>
<text x="${x(op/2)}" y="27" class="in" text-anchor="middle">營運水位 1,130 萬（13 週）</text><text x="${x(op+res/2)}" y="27" class="in" text-anchor="middle">預備 510</text>
<text x="0" y="62" class="lab">現有</text><rect x="${x(0)}" y="48" width="${x(have)-x(0)}" height="22" fill="#C9CED8"/>
<text x="${x(have/2)}" y="63" class="in d" text-anchor="middle">流動資金 1,170 萬（活存＋定存＋美元＋基金）</text>
<rect x="${x(have)}" y="48" width="${x(op+res)-x(have)}" height="22" fill="none" stroke="${RED}" stroke-width="1.6" stroke-dasharray="4 3"/>
<text x="${x((have+op+res)/2)}" y="63" class="in r" text-anchor="middle">缺 470</text>
<text x="${x(0)}" y="87" class="ax">0</text><text x="${x(1700)}" y="87" class="ax" text-anchor="end">1,700 萬</text></svg>`;}
// --- step visuals
function buyersBars(){const W=190,H=96,mid=100;const b=d.buyers;const s=v=>v*1.25;let o='';
b.forEach((r,i)=>{const yy=14+i*26,v=r[1];o+=`<text x="0" y="${yy+12}" class="lab2">${r[0]}</text><rect x="${v<0?mid+s(v):mid}" y="${yy}" width="${Math.abs(s(v))}" height="16" fill="${v<0?RED:'#2F6B4F'}"/><text x="${v<0?mid+4:mid+s(v)+3}" y="${yy+12}" class="pt2" text-anchor="start" fill="${v<0?'#B3362C':'#2F6B4F'}">${v>0?'+':''}${v.toFixed(1)}%</text>`});
return `<svg viewBox="0 0 ${W} ${H}" class="stepv">${o}<line x1="${mid}" x2="${mid}" y1="8" y2="${H-4}" stroke="#15181F"/></svg>`;}
function spaghetti(){const W=190,H=96,NW=52,lo=-1500,hi=2200;const x=i=>4+i*(W-8)/(NW-1),y=v=>4+(hi-v)*(H-8)/(hi-lo);
let o=d.paths.map(p=>`<path d="${p.map((v,i)=>(i?'L':'M')+f1(x(i))+','+f1(y(v))).join('')}" fill="none" stroke="${NAVY}" stroke-opacity=".22" stroke-width="1"/>`).join('');
o+=`<path d="${d.p10.map((v,i)=>(i?'L':'M')+f1(x(i))+','+f1(y(v))).join('')}" fill="none" stroke="${RED}" stroke-width="2"/>`;
return `<svg viewBox="0 0 ${W} ${H}" class="stepv"><line x1="4" x2="${W-4}" y1="${y(0)}" y2="${y(0)}" stroke="#15181F"/>${o}</svg>`;}
function gapArea(){const W=190,H=96,NW=30,lo=-800,hi=700;const x=i=>4+i*(W-8)/(NW-1),y=v=>6+(hi-v)*(H-18)/(hi-lo);const a=d.p10.slice(0,NW);
let neg='M'+f1(x(0))+','+f1(y(0));a.forEach((v,i)=>neg+='L'+f1(x(i))+','+f1(y(Math.min(0,v))));neg+='L'+f1(x(NW-1))+','+f1(y(0))+'Z';
const wi=a.indexOf(Math.min(...a));
return `<svg viewBox="0 0 ${W} ${H}" class="stepv"><path d="${neg}" fill="${RED}" fill-opacity=".18"/><line x1="4" x2="${W-4}" y1="${y(0)}" y2="${y(0)}" stroke="#15181F"/>
<path d="${a.map((v,i)=>(i?'L':'M')+f1(x(i))+','+f1(y(v))).join('')}" fill="none" stroke="${RED}" stroke-width="2"/>
<text x="${x(wi)}" y="${y(a[wi])+12}" class="pt2" text-anchor="middle" fill="${RED}">最低 −649 萬</text><text x="${x(d.firstGap)}" y="${y(0)-5}" class="pt2">12/28 起</text></svg>`;}
function remedyBars(){const W=190,H=96;const L=[['既有額度＋週轉金',30250],['短期週轉金',79707],['應收帳款承購',85340],['民間借貸（對照）',562455]];const mx=562455;let o='';
L.forEach((r,i)=>{const yy=6+i*22,w=Math.max(3,r[1]/mx*58);o+=`<text x="0" y="${yy+11}" class="lab2">${r[0]}</text><rect x="92" y="${yy+1}" width="${w}" height="13" fill="${i===3?'#C9CED8':i===0?'#2F6B4F':NAVY}"/><text x="${95+w}" y="${yy+11}" class="pt2">${(r[1]/1e4).toFixed(1)} 萬</text>`});
return `<svg viewBox="0 0 ${W} ${H}" class="stepv">${o}</svg>`;}
let html=fs.readFileSync(process.argv[2]||'slide_tpl2.html','utf8');
const rep={CHART:mainChart(),DELAY:curve('delay'),ORDER:curve('order'),TIERS:tiers(),S1:buyersBars(),S2:spaghetti(),S3:gapArea(),S4:remedyBars()};
for(const k in rep) html=html.replace('%%'+k+'%%',rep[k]);
fs.writeFileSync('/Users/user0/Quant/NTU/ntu-huanan-hackathon-2026/docs/slide/slide.html',html);console.log('ok');

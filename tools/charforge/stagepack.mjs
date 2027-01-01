#!/usr/bin/env node
/** Cuts the stage renders into public/stage/*.webp. Usage: CHARFORGE_WORK=<dir> node tools/charforge/stagepack.mjs */
import {chromium} from 'playwright';import {readFileSync,writeFileSync} from 'node:fs';
const W=process.env.CHARFORGE_WORK;if(!W)throw new Error('set CHARFORGE_WORK');
const b=await chromium.launch(),p=await b.newPage();const d=f=>'data:image/png;base64,'+readFileSync(f).toString('base64');
const S=Object.fromEntries(['sky','near','ground','fg'].map(k=>[k,d(`${W}/out/stage-${k}.png`)]));const V=[0,1].map(r=>[0,1,2,3,4,5,6,7].map(i=>d(`${W}/out/v${i}-${r}.png`)));
const r=await p.evaluate(async({S,V})=>{const L=async s=>{const i=new Image();i.src=s;await i.decode();return i};const o={};
// source image covers logical y -34..478 at 2x
const cut=async(k,y,h,q)=>{const i=await L(S[k]);const c=document.createElement('canvas');c.width=2240;c.height=h*2;const g=c.getContext('2d');g.drawImage(i,0,(y+34)*2,2240,h*2,0,0,2240,h*2);if(k==='ground')g.drawImage(i,0,(y+40)*2,2240,10,0,0,2240,12);o[k]=c.toDataURL('image/webp',q);return c};
const sky=await cut('sky',-34,264,.86),near=await cut('near',-34,268,.9),ground=await cut('ground',228,250,.86),fg=await cut('fg',424,52,.88);
const c=document.createElement('canvas');c.width=896;c.height=368;const g=c.getContext('2d');for(let r=0;r<2;r++)for(let i=0;i<8;i++)g.drawImage(await L(V[r][i]),i*112,r*184);const im=g.getImageData(0,0,896,368),D=im.data;for(let k=0;k<D.length;k+=4){D[k]*=.92;D[k+1]*=.70;D[k+2]*=.50}g.putImageData(im,0,0);o.crowd=c.toDataURL('image/webp',.9);
const t=document.createElement('canvas');t.width=1600;t.height=900;const h=t.getContext('2d');h.translate(-320,0);h.drawImage(sky,0,-68);h.drawImage(near,0,-68);h.drawImage(ground,0,456);[-50,20,60,196,217,370,392,558,579,734,758].forEach((x,i)=>h.drawImage(c,(i%8)*112,(i%5===0?184:0),112,184,(x+160)*2-56,(230+i%3*1.5)*2-176,112,184));h.drawImage(fg,0,848);o.preview=t.toDataURL('image/png');return o},{S,V});
for(const[k,n]of Object.entries({sky:'sky',near:'near',ground:'ground',fg:'foreground',crowd:'crowd'})){const B=Buffer.from(r[k].split(',')[1],'base64');writeFileSync(new URL(`../../public/stage/${n}.webp`,import.meta.url),B);console.log(n,Math.round(B.length/1024)+'KB')}
writeFileSync(W+'/out/stage-preview.png',Buffer.from(r.preview.split(',')[1],'base64'));await b.close();

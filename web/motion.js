// A single low-resolution layer for the glass scene. No animation loop during
// a test, in the gradebook, under a modal or in a hidden browser tab.
const scene=document.querySelector('.scene')
const glass=scene.querySelector('.glass')
const canvas=document.createElement('canvas')
const ctx=canvas.getContext('2d')
const reduce=matchMedia('(prefers-reduced-motion: reduce)')
const cursor={x:-1000,y:-1000,dx:0,dy:0}
let width=0,height=0,dots=[],bursts=[],frame=0,last=0,clock=0,card=null
const colors=['#aeff3b','#ff53b6','#f8f7ff']
canvas.className='constellation'
scene.append(canvas)

function size(){
  width=innerWidth
  height=innerHeight
  const scale=Math.min(devicePixelRatio,1.5,Math.sqrt(1800000/(width*height)))
  canvas.width=width*scale
  canvas.height=height*scale
  ctx.setTransform(scale,0,0,scale,0,0)
  const n=Math.min(86,Math.max(26,Math.round(width*height/19500)))
  // Repeatable spacing avoids random jumps on resize.
  dots=Array.from({length:n},(_,i)=>{
    const x=(i*.618034+.037)%1,y=(i*.4137+.109)%1
    return {x,y,seed:i*4.417,side:i%3===0?7:i%4===1?5:3,plus:i%11===0,
      color:colors[i%5===0 ? 2 : (x<.5)!==(i%7===0) ? 0 : 1],dx:0,dy:0}
  })
}
function pixel(x,y,s,plus){
  x=Math.round(x)
  y=Math.round(y)
  ctx.fillRect(x,y,s,s)
  if(plus){
    ctx.fillRect(x-s,y,s*3,s)
    ctx.fillRect(x,y-s,s,s*3)
  }
}
function draw(now){
  frame=requestAnimationFrame(draw)
  const dt=now-last
  if(dt<(bursts.length||cursor.x>=0?30:41))return
  last=now
  clock+=Math.min(65,dt)/1000
  const active=cursor.x>=0
  cursor.dx+=((active?cursor.x/width-.5:0)-cursor.dx)*.095
  cursor.dy+=((active?cursor.y/height-.5:0)-cursor.dy)*.095
  const x=cursor.dx*24+Math.sin(clock*.36)*4
  const y=cursor.dy*19+Math.cos(clock*.28)*5
  glass.style.translate=x.toFixed(1)+'px '+y.toFixed(1)+'px'
  ctx.clearRect(0,0,width,height)
  for(const d of dots){
    const angle=d.seed+.38*clock
    const tx=d.x*width+Math.cos(angle)*15-x*d.side*.47
    const ty=d.y*height+Math.sin(angle*.72)*20-y*d.side*.42
    const vx=tx-cursor.x,vy=ty-cursor.y
    const force=Math.max(0,1-(vx*vx+vy*vy)/28000)
    d.dx+=(vx*force*.68-d.dx)*.17
    d.dy+=(vy*force*.68-d.dy)*.17
    const subtle=d.x>.17&&d.x<.83&&d.y>.18&&d.y<.83
    ctx.globalAlpha=Math.min(1,(subtle ? .25 : .58)*(.72+.28*Math.sin(angle*2))+force*.5)
    ctx.fillStyle=d.color
    pixel(tx+d.dx,ty+d.dy,d.plus?3:d.side,d.plus)
  }
  if(bursts.length)bursts=bursts.filter(b=>now-b.time<460)
  for(const b of bursts){
    const t=Math.min(1,(now-b.time)/460)
    const r=(1-(1-t)**3)*82
    ctx.globalAlpha=(1-t)**1.4
    for(let i=0;i<12;i++){
      const a=i*Math.PI/6
      ctx.fillStyle=colors[i%2]
      pixel(b.x+r*Math.cos(a),b.y+r*Math.sin(a),i%2?4:6,false)
    }
  }
}
function refresh(){
  const page=document.body.dataset.page
  const on=ctx&&!reduce.matches&&!document.hidden&&!document.querySelector('dialog[open]')&&
    page!=='exercise'&&(page!=='admin'||document.querySelector('.console')?.hidden)
  if(on&&!frame){
    if(!width||width!==innerWidth||height!==innerHeight)size()
    scene.classList.add('moving')
    frame=requestAnimationFrame(draw)
  }else if(!on&&frame){
    cancelAnimationFrame(frame)
    frame=0
    bursts=[]
    if(reduce.matches||page==='exercise'||page==='admin'){
      glass.style.translate=''
      scene.classList.remove('moving')
    }
  }
}
function resetCard(){
  if(!card)return
  card.style.removeProperty('--tilt-x')
  card.style.removeProperty('--tilt-y')
  card=null
}
document.addEventListener('pointermove',e=>{
  if(reduce.matches||e.pointerType==='touch')return
  cursor.x=e.clientX
  cursor.y=e.clientY
  const next=e.target.closest('button.tile:not(:disabled)')
  if(next!==card){resetCard();card=next}
  if(!card)return
  const bounds=card.getBoundingClientRect()
  const x=(cursor.x-bounds.left)/bounds.width,y=(cursor.y-bounds.top)/bounds.height
  card.style.setProperty('--light-x',(x*100).toFixed(1)+'%')
  card.style.setProperty('--light-y',(y*100).toFixed(1)+'%')
  card.style.setProperty('--tilt-x',((.5-y)*4).toFixed(1)+'deg')
  card.style.setProperty('--tilt-y',((x-.5)*5).toFixed(1)+'deg')
},{passive:true})
document.documentElement.addEventListener('pointerleave',()=>{
  cursor.x=cursor.y=-1000
  resetCard()
})
document.addEventListener('pointerdown',e=>{
  if(!frame)return
  bursts.push({x:e.clientX,y:e.clientY,time:performance.now()})
  if(bursts.length>4)bursts.shift()
},{passive:true})
window.addEventListener('resize',()=>{if(frame)size()},{passive:true})
document.addEventListener('visibilitychange',refresh)
reduce.addEventListener('change',refresh)
new MutationObserver(refresh).observe(document.body,{subtree:true,attributes:true,attributeFilter:['data-page','open','hidden']})
refresh()

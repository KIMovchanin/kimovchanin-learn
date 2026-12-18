import './motion.js'

export const $ = (selector, scope = document) => scope.querySelector(selector)
export const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)]
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[c])
export const levels = ['', 'Супер просто', 'Легко', 'Средне', 'Сложно', 'Супер сложно']
export const difficulty = work => levels[work.mode] ? ' · '+levels[work.mode] : ''
export const classes = []
export const classLabel = n => classes.find(c=>c.id===n)?.name ?? String(n)
export function gradeText(n) {
  const text=classLabel(n)
  if(/^\d+$/.test(text))return text+'-й класс'
  return /^\d+[a-zа-яё]$/iu.test(text)?text+' класс':text
}
export async function refreshClasses() {
  const list=await request('classes')
  list.sort((a,b)=>a.name.localeCompare(b.name,'ru',{numeric:true}))
  classes.splice(0,classes.length,...list)
}
export const countTasks = n => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? 'задача'
  : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'задачи' : 'задач')
export const dateText = t => new Date(t).toLocaleString('ru-RU', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'})

let session = ''
export async function login(path, credentials) {
  const result=await request(path+'/login','POST',credentials)
  session=result.token
}
export function logout() {
  if(!session)return
  request('logout','POST',{}).catch(()=>{})
  session=''
}
export async function request(path, method = 'GET', body, signal) {
  const key=session
  const controller = new AbortController()
  const generation=path==='teacher/ai/generate'
  const timer = setTimeout(() => controller.abort(), generation?230000:path.startsWith('teacher/ai/')?18000:12000)
  const cancel=()=>controller.abort()
  signal?.addEventListener('abort',cancel,{once:true})
  try {
    const options = {method, signal: controller.signal, cache: 'no-store', headers:{}}
    if(key)options.headers.Authorization='Bearer '+key
    if (body !== undefined) {
      options.body = JSON.stringify(body)
      options.headers['Content-Type']='application/json'
      options.keepalive = !path.startsWith('teacher/ai/') && options.body.length < 18000
    }
    const response = await fetch('/api/' + path, options)
    if(response.status===401 && key && session===key && !path.endsWith('/login')) {
      session=''
      window.dispatchEvent(new Event('expired'))
    }
    if(response.ok && response.headers.get('Content-Type')==='image/png')return response.blob()
    const data = await response.json().catch(() => null)
    if (!response.ok || data === null) {
      const error = new Error(data?.error || 'Сервер не принял запрос')
      error.status = response.status
      error.diagnostic=data?.diagnostic
      throw error
    }
    return data
  } catch (error) {
    if (error.status) throw error
    if(signal?.aborted) throw new Error('Запрос остановлен.')
    if(generation) throw new Error('Нет ответа от сервера. Проверьте соединение или сократите запрос.')
    throw new Error('Нет связи с сервером. Проверьте Wi-Fi и повторите.')
  } finally { clearTimeout(timer);signal?.removeEventListener('abort',cancel) }
}

const paths = {
  adjust:'M3 6h8m4 0h6M3 12h2m4 0h12M3 18h12m4 0h2M11 4h4v4h-4zM5 10h4v4H5zM15 16h4v4h-4z',
  chat:'M3 4h18v13H10l-5 4v-4H3zM7 9h10M7 13h6',
  arrow: 'M4 12h16m-6-6 6 6-6 6', back: 'M20 12H4m6-6-6 6 6 6',
  up: 'M6 18 18 6M6 6h12v12', close: 'M5 5l14 14M5 19 19 5',
  check: 'M4 12l5 5 11-11', exit:'M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5',
  user:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM5 20v-2a7 4 0 0 1 14 0v2',
  save: 'M6 3h10l5 5v13H3V3h3m2 0v6h8V3M7 21v-7h10v7',
  copy:'M8 8h12v13H8zM15 5V3H3v13h2',
  edit:'m4 16 12-12 4 4-12 12H4zM14 6l4 4',
  archive:'M3 4h18v5H3zM5 9v11h14V9M10 13h4',
  trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  eye:'M2 12Q12 -4 22 12Q12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  hide:'M3 3l18 18M9 5q7-2 13 7l-3 4M5 8l-3 4q6 9 14 7M9 10q-2 6 5 5',
  image:'M3 3h18v18H3zM3 17l6-6 6 6 3-3 3 3M17 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  plus:'M4 12h16M12 4v16', retry:'M4 12a8 8 0 1 1 2 5M4 5v7h7',
  qr:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4v4h-4m-3-2v2m7-7v1',
  download:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5', upload:'M12 15V3m-5 5 5-5 5 5M4 16v5h16v-5',
  book:'M12 6C9 4 6 4 2 5v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6'
}
export const icon = (name, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`

// Deliberately stepped outlines and flat, individual pixels at every scale.
export function pixels(rows, cls='') {
  let path = ''
  rows.forEach((line, y) => [...line].forEach((c, x) => {
    if (c !== '.') path += 'M'+x+' '+y+'h1v1h-1Z'
  }))
  return `<svg class="${cls}" viewBox="0 0 ${rows[0].length} ${rows.length}" fill="currentColor" aria-hidden="true"><path d="${path}"/></svg>`
}
const sprites = [
  ['..#.....#..','...#...#...','..#######..','.#########.','###..#..###','###########','#.#######.#','#.#.....#.#','...##.##...'],
  ['....###....','..#######..','.#########.','###########','##..###..##','##..###..##','###########','.##..#..##.','##..#.#..##'],
  ['...#####...','..#######..','.#########.','##..###..##','##..###..##','###########','###.....###','#.#######.#','..##...##..'],
  ['.....#.....','....###....','...#####...','..#######..','.##..#..##.','###########','..#######..','...#...#...','..##...##..']
]
export const sprite = (i=0) => pixels(sprites[i % sprites.length], 'sprite')

const strokes = {
  2:'M15 29 Q25 5 48 9 C68 12 37 42 9 68 Q31 62 47 65 L53 59',
  3:'M16 21 Q40 3 54 10 Q57 19 26 36 C80 22 32 91 9 61 L13 56',
  4:'M25 9 L7 43 Q27 42 56 35 M50 6 Q39 30 29 70 L34 61',
  5:'M57 5 Q42 10 23 10 L13 35 C31 24 60 24 44 51 Q26 80 6 61 L12 54'
}
let pencilIndex = 0
export const markText = p => p?.plus ? '5+' : p?.mark || ''
export function pencil(p) {
  const mark=p.mark
  const id='pencil-'+(++pencilIndex)
  return `<svg class="mark${p.plus?' gold':''}" role="img" aria-label="Оценка ${markText(p)}" viewBox="0 0 ${p.plus?94:72} 86">
    ${p.plus?`<linearGradient id="${id}-gold" x2=".38" y2="1">
      <stop stop-color="#ffbe36"/><stop offset=".34" stop-color="#fff1a3"/>
      <stop offset=".68" stop-color="#ffb82b"/><stop offset="1" stop-color="#ffe576"/>
    </linearGradient>`:''}
    <filter id="${id}" x="-40%" y="-40%" width="180%" height="180%">
      <feTurbulence type="fractalNoise" baseFrequency=".7" numOctaves="3" result="grain"/>
      <feDisplacementMap in="SourceGraphic" in2="grain" scale="2.5" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
    <g transform="translate(3 2) rotate(-7 34 40)" fill="none" stroke="${p.plus?'url(#'+id+'-gold)':'currentColor'}" stroke-linecap="round">
      <g filter="url(#${id})" stroke-linejoin="bevel">
        <path d="${strokes[mark]}" stroke-width="4.5" opacity=".95"/>
        <path d="${strokes[mark]}" transform="translate(1.6 -1.6) rotate(2 30 30)" stroke-width="1.6"/>
        <path d="${strokes[mark]}" transform="translate(-1.6 1)" stroke-width="1.2" opacity=".75"/>
        <path d="M2 77 62 66 13 79 53 73" stroke-width="2.1"/>
        ${p.plus?'<path d="M55 35 84 32 M73 19 68 48" stroke-width="4.6"/><path d="M56 32 83 34 M71 19 70 46" stroke-width="1.5"/>':''}
      </g><path d="${strokes[mark]}" stroke-width="2.2" opacity=".6"/>
    </g></svg>`
}
let toastTimer
export function toast(message) {
  const el = $('#toast')
  el.hidden=false
  el.textContent=message
  clearTimeout(toastTimer)
  toastTimer=setTimeout(() => el.hidden=true, 4500)
}
export function modal(title, content) {
  const el=$('#modal')
  el.innerHTML=`<div class="line"><h2 id="dialog-title">${esc(title)}</h2>
    <button class="round dismiss" aria-label="Закрыть">${icon('close')}</button></div>${content}`
  $('.dismiss',el).onclick=()=>el.close()
  el.onclick=e=>{ if(e.target===el) {
    const r=el.getBoundingClientRect()
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) el.close()
  }}
  if(!el.open) el.showModal()
  return el
}
export function confirmBox(title, text, action, onConfirm) {
  const el=modal(title,`<p>${esc(text)}</p>
    <div class="actions"><button class="btn subtle cancel">Отмена</button><button class="btn primary confirm">${esc(action)}</button></div>`)
  if(action.startsWith('Удалить'))$('.confirm',el).classList.add('danger')
  $('.cancel',el).onclick=()=>el.close()
  $('.confirm',el).onclick=async e=>{
    const button=e.currentTarget
    button.disabled=true
    try { await onConfirm(); el.close() } catch(error) { toast(error.message);el.close() }
    finally { button.disabled=false }
  }
  return el
}

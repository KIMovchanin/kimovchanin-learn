import { $, $$, esc, request, icon, levels } from './ui.js'

export const mathPattern=/\$\$([\s\S]+?)\$\$|\$([^$\n]+)\$|\\\((.+?)\\\)|\\\[([\s\S]+?)\\\]/g

export function formula(value,plain=false){
  const text=String(value??'')
  const render=(src,display=false)=>{
    if(!window.katex||src.length>1500)return esc(src)
    try{return window.katex.renderToString(src,{displayMode:display,trust:false,maxExpand:150,maxSize:10,strict:'ignore'})}
    catch{return esc(src)}
  }
  if(plain&&!text.includes('$'))return render(text.replace(/sqrt\(([^()]+)\)/g,'\\sqrt{$1}').replace(/\*/g,'\\cdot ').replace(/^(-?\d+)\/(\d+)$/,'\\frac{$1}{$2}'))
  let out='',pos=0
  for(const m of text.matchAll(mathPattern)){
    out+=esc(text.slice(pos,m.index))+render(m[1]||m[2]||m[3]||m[4],!!(m[1]||m[4]))
    pos=m.index+m[0].length
  }
  return out+esc(text.slice(pos))
}

export function mathPreview(input,q){
  if(!input||q.format!=='math')return
  const el=document.createElement('div')
  el.className='math-preview'
  input.closest('.answer-field').after(el)
  const refresh=()=>{el.innerHTML=formula(input.value,true)}
  input.addEventListener('input',refresh)
  refresh()
}

export function picture(block) {
  if(!block.image)return ''
  const inline=/^data:image\/(png|jpeg);base64,/.test(block.image)
  return `<figure class="illustration">
    <button type="button" data-enlarge title="Увеличить рисунок" aria-label="Увеличить рисунок" ${inline?'':'disabled'}>
      <img ${inline?`src="${esc(block.image)}"`:`data-image="${esc(block.image)}"`} alt="${esc(block.alt||'Иллюстрация')}">
      ${icon('search',19)}
    </button>
    ${block.alt?`<figcaption>${esc(block.alt)}</figcaption>`:''}
  </figure>`
}
document.addEventListener('click',e=>{
  const btn=e.target.closest('button[data-enlarge]')
  if(!btn||btn.disabled)return
  const viewer=document.createElement('dialog')
  viewer.className='lightbox'
  viewer.setAttribute('aria-label','Рисунок крупным планом')
  viewer.innerHTML=`<button class="round" aria-label="Закрыть рисунок">${icon('close')}</button>`
  viewer.append($('img',btn).cloneNode())
  viewer.onclick=()=>viewer.close()
  viewer.onclose=()=>viewer.remove()
  document.body.append(viewer)
  viewer.showModal()
})

export function loadImages(root,path,cache) {
  for(const img of $$('img[data-image]',root)) {
    const id=img.dataset.image
    if(!cache.has(id))cache.set(id,request(path+'/images/'+id))
    cache.get(id).then(({image})=>{
      if(!img.isConnected)return
      img.src=image
      img.closest('button').disabled=false
    }).catch(()=>{
      cache.delete(id)
      const button=img.closest('button')
      if(!button?.isConnected)return
      button.disabled=false
      button.removeAttribute('data-enlarge')
      button.setAttribute('aria-label','Загрузить рисунок повторно')
      button.textContent='Не удалось загрузить рисунок · Повторить'
      button.onclick=()=>{
        button.replaceWith(img)
        const retry=document.createElement('button')
        retry.type='button'
        retry.dataset.enlarge=''
        retry.disabled=true
        retry.setAttribute('aria-label','Увеличить рисунок')
        img.replaceWith(retry)
        retry.append(img)
        loadImages(retry,path,cache)
      }
    })
  }
}
export function theory(blocks){
  if(!blocks?.length)return ''
  return `<section class="study">
    <h3>${icon('book',18)} Теория</h3>
    ${blocks.map(b=>`<details><summary>${formula(b.title)}</summary>
      ${b.text?`<p>${formula(b.text)}</p>`:''}${picture(b)}
    </details>`).join('')}
  </section>`
}
export function slider(q) {
  const {min,max,step}=q.range
  return `<div class="scale">
    <div class="line">
      <button type="button" class="round" data-adjust="-1" aria-label="Уменьшить на ${step}">−</button>
      <output aria-live="polite"></output>
      <button type="button" class="round" data-adjust="1" aria-label="Увеличить на ${step}">+</button>
    </div>
    <input type="range" min="${min}" max="${max}" step="${step}" value="${min}" aria-label="Ваш ответ">
    <div class="line limits"><span>${min}</span><button type="button" class="clear-value">Сбросить</button><span>${max}</span></div>
  </div>`
}
export function bindSlider(root,q,value,change){
  const control=$('.scale input',root),out=$('output',root),clear=$('.clear-value',root)
  const display=v=>{
    control.value=v||q.range.min
    out.textContent=v!==''?v.replace('.',',')+(q.unit?' '+q.unit:''):'Выберите значение'
    control.setAttribute('aria-valuetext',out.textContent)
    clear.disabled=v===''
    root.querySelector('.scale').classList.toggle('unset',v==='')
  }
  function save(v){
    if(v===value)return
    value=v
    display(v)
    change(v)
  }
  display(value)
  control.oninput=control.onclick=()=>save(control.value)
  control.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();save(control.value)}}
  for(const b of $$('[data-adjust]',root))b.onclick=()=>{
    if(+b.dataset.adjust>0)control.stepUp()
    else control.stepDown()
    save(control.value)
  }
  clear.onclick=()=>save('')
}

export function taskView(q,answer,position,n,note){
  return `<div class="line question-top">
        <span>Задача ${position+1} из ${n}</span>
        <span class="level l${q.level}">${levels[q.level]}</span>
      </div>
      <h2 tabindex="-1">${formula(q.topic)}</h2>
      <p class="question-text">${formula(q.text)}</p>
      ${note?`<p class="note">${formula(note)}</p>`:''}
      ${picture(q)}
      ${q.format==='slider'?slider(q):q.options?`<fieldset class="choices"><legend class="sr">Выберите ответ</legend>
        ${q.options.map((o,i)=>`<label><input type="radio" name="choice" value="${i}" ${answer===o?'checked':''}><span>${formula(o)}</span></label>`).join('')}
        </fieldset>`:`<label class="answer-field"><span class="sr">Ваш ответ ${esc(q.unit)}</span>
        <input class="answer" inputmode="${q.format==='text'||q.format==='math'?'text':'decimal'}" autocomplete="off" placeholder="Ваш ответ" maxlength="${q.format==='text'||q.format==='math'?'250':'48'}" value="${esc(answer)}">
        <span>${esc(q.unit)}</span></label>
        <span class="format-hint">${q.format==='math'?'Например, 3/4, 2x^2 или sqrt(8)':q.format==='text'?'Введите короткий ответ':'Введите число, например 2,5'}</span>`}`
}

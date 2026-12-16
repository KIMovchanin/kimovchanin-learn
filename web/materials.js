import { $, $$, esc, request, icon, levels } from './ui.js'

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
    ${blocks.map(b=>`<details><summary>${esc(b.title)}</summary>
      ${b.text?`<p>${esc(b.text)}</p>`:''}${picture(b)}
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
      <h2 tabindex="-1">${esc(q.topic)}</h2>
      <p class="question-text">${esc(q.text)}</p>
      ${note?`<p class="note">${esc(note)}</p>`:''}
      ${picture(q)}
      ${q.format==='slider'?slider(q):q.options?`<fieldset class="choices"><legend class="sr">Выберите ответ</legend>
        ${q.options.map((o,i)=>`<label><input type="radio" name="choice" value="${i}" ${answer===o?'checked':''}><span>${esc(o)}</span></label>`).join('')}
        </fieldset>`:`<label class="answer-field"><span class="sr">Ваш ответ ${esc(q.unit)}</span>
        <input class="answer" inputmode="${q.format==='text'?'text':'decimal'}" autocomplete="off" placeholder="Ваш ответ" maxlength="${q.format==='text'?'250':'48'}" value="${esc(answer)}">
        <span>${esc(q.unit)}</span></label>
        <span class="format-hint">Введите число, например 2,5</span>`}`
}

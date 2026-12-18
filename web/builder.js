import { enhanceFields } from './math-editor.js'
import { picture, theory, taskView, bindSlider, mathPreview } from './materials.js'
import { $, $$, esc, icon, levels, gradeText, modal, request } from './ui.js'

const keyFor = grade => 'test-draft-' + grade
const newQuestion = (kind='choice',level=3) => ({
  kind,level,topic:'',text:'',solution:'',options:['',''],correct:-1,
  min:'0',max:'100',step:'1',image:'',alt:'',numeric:'',unit:'',tolerance:'',short:''
})
function fresh(grade,subject) {
  return {id:'test-'+crypto.randomUUID(),grade,subject,title:'',note:'',mode:3,theory:[],questions:[newQuestion()]}
}
export function loadDraft(grade) {
  try {return JSON.parse(sessionStorage.getItem(keyFor(grade)))} catch {return null}
}
function option(value,label,selected) {
  return `<option value="${esc(value)}" ${value===selected?'selected':''}>${esc(label)}</option>`
}
function levelList(value,max){
  return levels.slice(1,max+1).map((l,i)=>option(i+1,l,value)).join('')
}
function pictureField(b) {
  return `<div class="media-control">
    <label class="pick-image">${icon('image',18)} ${b.image?'Заменить рисунок':'Добавить рисунок'}
      <input type="file" class="sr" accept="image/png,image/jpeg,image/webp" data-upload>
    </label>
    ${b.image?`<button type="button" data-unset>Убрать</button>
      ${picture(b)}
      <label>Описание рисунка<input data-field="alt" maxlength="240" value="${esc(b.alt)}" placeholder="Что изображено на рисунке"></label>`:''}
  </div>`
}
async function encodePhoto(file) {
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>20*1048576)throw new Error('Выберите PNG, JPEG или WebP до 20 Мбайт.')
  let img
  try{img=await createImageBitmap(file)}catch{throw new Error('Не удалось прочитать рисунок.')}
  try{
    const canvas=document.createElement('canvas')
    const ctx=canvas.getContext('2d')
    for(const edge of [1600,1280,960,720]){
      const scale=Math.min(1,edge/Math.max(img.width,img.height))
      canvas.width=Math.max(1,Math.round(img.width*scale))
      canvas.height=Math.max(1,Math.round(img.height*scale))
      ctx.fillStyle='#fff'
      ctx.fillRect(0,0,canvas.width,canvas.height)
      ctx.drawImage(img,0,0,canvas.width,canvas.height)
      if(file.type==='image/png'){
        const png=canvas.toDataURL('image/png')
        if(png.length<360000)return png
      }
      const jpg=canvas.toDataURL('image/jpeg',.88)
      if(jpg.length<690000)return jpg
    }
    throw new Error('Рисунок слишком большой. Выберите изображение поменьше.')
  }finally{img.close()}
}
function readingFields(b,i,n){
  return `<fieldset class="builder-question theory-card" data-reading="${i}">
    <div class="line question-line"><h3>Теория ${i+1}</h3>
      <div class="actions">
        <button type="button" class="round" data-move="-1" aria-label="Выше" ${i?'':'disabled'}>${icon('back',16)}</button>
        <button type="button" class="round" data-move="1" aria-label="Ниже" ${i+1===n?'disabled':''}>${icon('arrow',16)}</button>
        <button type="button" class="round" data-remove aria-label="Убрать блок">${icon('close',17)}</button>
      </div>
    </div>
    <label>Заголовок<input data-field="title" required maxlength="120" value="${esc(b.title)}" placeholder="Например, Как работает цикл"></label>
    <label>Материал<textarea data-field="text" rows="4" maxlength="8000" placeholder="Определение, формула или пример">${esc(b.text)}</textarea></label>
    ${pictureField(b)}
  </fieldset>`
}
function preview(doc){
  const view=document.createElement('dialog')
  view.className='preview'
  view.setAttribute('aria-label','Предпросмотр теста')
  view.innerHTML=`<div class="line"><h2>${esc(doc.title||'Предпросмотр')}</h2>
    <button class="round" data-end aria-label="Закрыть предпросмотр">${icon('close')}</button></div>
    ${theory(doc.theory)}<section id="question"></section>
    <div class="actions steps"><button class="btn subtle prev">${icon('back')} Назад</button><button class="btn primary next"></button></div>`
  document.body.append(view)
  let i=0
  const samples=doc.questions.map(()=>'')
  const prev=$('.prev',view),next=$('.next',view)
  function show(){
    const q=doc.questions[i]
    const root=$('#question',view)
    root.innerHTML=taskView(q,samples[i],i,samples.length,doc.note)
    if(q.range)bindSlider(root,q,samples[i],v=>samples[i]=v)
    const input=$('.answer',root)
    mathPreview(input,q)
    if(input)input.oninput=()=>samples[i]=input.value
    $$('.choices input',root).forEach(el=>el.onchange=()=>samples[i]=q.options[+el.value])
    prev.disabled=i===0
    next.textContent=i===samples.length-1?'К редактору':'Дальше'
    view.scrollTop=0
  }
  prev.onclick=()=>{i--;show()}
  next.onclick=()=>{if(i===samples.length-1)view.close();else{i++;show()}}
  $('[data-end]',view).onclick=()=>view.close()
  view.onclose=()=>view.remove()
  show()
  view.showModal()
}
function fields(q,i,mixed) {
  return `<fieldset class="builder-question ${q.issue?'needs-fix':''}" data-index="${i}">
    <legend class="sr">Вопрос ${i+1}</legend>
    ${q.issue?`<p class="issue">${esc(q.issue)}</p>`:''}
    <div class="line question-line">
      <h3>Вопрос ${i+1}</h3>
      ${mixed?`<select data-field="level" aria-label="Сложность вопроса ${i+1}">${levelList(q.level,5)}</select>`:''}
      <div class="actions">
        <button type="button" class="round" data-move="-1" title="Выше" aria-label="Выше" ${i===0?'disabled':''}>${icon('back',16)}</button>
        <button type="button" class="round" data-move="1" title="Ниже" aria-label="Ниже">${icon('arrow',16)}</button>
        <button type="button" class="round" data-remove title="Убрать вопрос" aria-label="Убрать вопрос">${icon('close',17)}</button>
      </div>
    </div>
    <div class="pair">
      <label>Тип ответа<select data-field="kind">${option('choice','Выбор варианта',q.kind)}${option('number','Число',q.kind)}${option('math','Математическое выражение',q.kind)}${option('text','Короткий текст',q.kind)}${option('slider','Ползунок',q.kind)}</select></label>
      <label>Тема<input data-field="topic" value="${esc(q.topic)}" placeholder="Необязательно" maxlength="120"></label>
    </div>
    <label>Условие<textarea data-field="text" placeholder="Что нужно решить или выбрать?" rows="2" maxlength="4000" required>${esc(q.text)}</textarea></label>
    ${pictureField(q)}
    ${answerFields(q,i)}
    <details ${q.solution?'open':''}><summary>Решение для учителя</summary>
      <textarea data-field="solution" placeholder="Разбор ответа" aria-label="Решение" rows="2" maxlength="4000">${esc(q.solution)}</textarea>
    </details>
  </fieldset>`
}
function answerFields(q,i) {
  if(q.kind==='number'||q.kind==='slider')return `${q.kind==='slider'?`<div class="numeric-fields scale-fields">
    ${['min','max','step'].map((key,i)=>`<label>${['Минимум','Максимум','Шаг'][i]}<input data-field="${key}" inputmode="decimal" maxlength="16" value="${esc(q[key]??[0,100,1][i])}" required></label>`).join('')}
  </div>`:''}<div class="numeric-fields">
    <label>Ответ<input data-field="numeric" maxlength="48" inputmode="decimal" value="${esc(q.numeric)}" placeholder="Число" required></label>
    <label>Единица<input data-field="unit" maxlength="20" value="${esc(q.unit)}" placeholder="Например, кг"></label>
    <label>Погрешность ±<input data-field="tolerance" maxlength="24" inputmode="decimal" value="${esc(q.tolerance)}" placeholder="0"></label>
  </div>`
  if(q.kind==='math')return `<label>Выражение<input data-math-key data-field="short" maxlength="250" required value="${esc(q.short)}" placeholder="(x+2)^2, 3/4, sqrt(8)"></label><label>Единица измерения<input data-field="unit" maxlength="80" value="${esc(q.unit)}"></label>`
  if(q.kind==='text')return `<label>Правильный ответ<input data-field="short" value="${esc(q.short)}" maxlength="250" required placeholder="Слово или фраза"></label>
    <small>Регистр и лишние пробелы не учитываются.</small>`
  return `<p class="options-hint">Отметьте правильный вариант</p>
    ${q.options.map((v,j)=>`<div class="choice-row">
      <input type="radio" name="right-${i}" aria-label="Правильный вариант ${j+1}" data-right="${j}" ${q.correct===j?'checked':''}>
      <input data-option="${j}" aria-label="Вариант ${j+1}" value="${esc(v)}" placeholder="Вариант ${j+1}" maxlength="500" required>
      <button type="button" data-delete-option="${j}" aria-label="Удалить вариант ${j+1}" ${q.options.length<=2?'disabled':''}>${icon('close',18)}</button>
    </div>`).join('')}
    ${q.options.length<8?`<button type="button" data-add-option>${icon('plus',16)} Вариант</button>`:''}`
}

function questionForServer(q,i,mode) {
  const invalid=msg=>{throw Object.assign(new Error('Вопрос '+(i+1)+'. '+msg),{index:i})}
  const result={topic:q.topic.trim()||'Вопрос '+(i+1),level:mode===6?q.level:mode,text:q.text.trim(),solution:q.solution.trim()}
  if(!result.text)invalid('Укажите условие.')
  if(q.image){result.image=q.image;result.alt=q.alt?.trim()||''}
  if(q.kind==='choice'){
    result.options=q.options.map(s=>s.trim())
    if(result.options.some(s=>!s)||new Set(result.options).size!==result.options.length)
      invalid('Укажите разные непустые варианты.')
    result.answer=result.options[q.correct]
    if(!result.answer)invalid('Отметьте верный вариант.')
  }else if(q.kind==='text'||q.kind==='math'){
    result.format=q.kind
    if(q.kind==='math'&&q.unit.trim())result.unit=q.unit.trim()
    result.answer=q.short.trim()
    if(!result.answer)invalid('Укажите правильный ответ.')
  }else{
    result.answer=q.numeric.trim().replace('−','-').replace(',','.')
    result.unit=q.unit.trim()
    const tol=q.tolerance.trim().replace(',','.')||'0'
    if(!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(result.answer))invalid('Ответ должен быть числом.')
    if(!/^(\d+(\.\d*)?|\.\d+)$/.test(tol))invalid('Погрешность должна быть неотрицательным числом.')
    result.tolerance=Number(tol)
    if(q.kind==='slider'){
      const ticks=['min','max','step'].map((k,j)=>{
        const raw=(q[k]??String([0,100,1][j])).replace(',','.').replace('−','-').trim()
        if(!/^[+-]?(\d+(\.\d{0,4})?|\.\d{1,4})$/.test(raw)||Math.abs(+raw)>1e6)
          invalid('Границы и шаг — числа до миллиона, не более 4 знаков после запятой.')
        return Math.round(+raw*10000)
      })
      const [lo,hi,step]=ticks
      const val=Math.round(+result.answer*10000)
      if(step<=0||hi<=lo||(hi-lo)%step||(hi-lo)/step>1000)invalid('Выберите положительный шаг, который делит диапазон без остатка. Максимум 1000 шагов.')
      if(val<lo||val>hi||(val-lo)%step||Math.abs(val/10000-Number(result.answer))>1e-10)invalid('Ответа нет на этой шкале.')
      result.format='slider'
      result.range={min:lo/10000,max:hi/10000,step:step/10000}
    }
  }
  return result
}

function fromAssignment(a){
  return {...a,note:a.note||'',theory:(a.theory||[]).map(b=>({...b,alt:'',image:''})),
    questions:a.questions.map(q=>{
      const kind=q.options?.length?'choice':['text','math','slider'].includes(q.format)?q.format:'number'
      const item={...newQuestion(kind,q.level),issue:q.issue,unit:q.unit||'',topic:q.topic||'',text:q.text||'',solution:q.solution||''}
      if(kind==='choice'){item.options=[...q.options];item.correct=q.options.indexOf(q.answer)}
      else if(kind==='text'||kind==='math')item.short=q.answer||''
      else{
        item.numeric=q.answer||''
        item.unit=q.unit||''
        item.tolerance=String(q.tolerance??'')
        if(q.range)for(const k of ['min','max','step'])item[k]=String(q.range[k])
      }
      return item
    })}
}

export function buildTest(grade,subjects,subject,onSave,generated) {
  const draft=loadDraft(grade)
  if(generated&&draft&&!window.confirm('Заменить черновик редактора для этого класса тестом из чата?'))return
  const doc=generated?fromAssignment(generated):draft||fresh(grade,subject)
  doc.theory??=[]
  if(!levels[doc.mode]&&doc.mode!==6)doc.mode=doc.questions[0]?.level||3
  if(!subjects.some(s=>s.id===doc.subject))doc.subject=''
  const dlg=modal('Новый тест · '+gradeText(grade),`<form id="builder" autocomplete="off">
    <div class="editor-body">
      <label>Название теста<input name="title" value="${esc(doc.title)}" maxlength="160" required placeholder="Например, Площадь треугольника"></label>
      <div class="pair">
        <label>Предмет<select name="subject" required>
          ${option('','Выберите предмет',doc.subject)}
          ${subjects.map(s=>option(s.id,s.name,doc.subject)).join('')}</select></label>
        <label>Сложность<select name="mode">${doc.mode===6?option(6,'Разная',6):''}${levelList(doc.mode,5)}</select></label>
      </div>
      <details ${doc.note?'open':''}><summary>Общее условие для всех вопросов</summary>
        <textarea name="note" rows="2" maxlength="1300" aria-label="Общее условие">${esc(doc.note)}</textarea>
      </details>
      <div id="readings"></div>
      <div class="builder-tools">
        <button type="button" id="add-reading">${icon('book',17)} Добавить теорию</button>
        <button type="button" id="preview-test">${icon('eye',18)} Предпросмотр</button>
      </div>
      <div id="questions"></div>
    </div>
    <div class="editor-foot">
      <p class="error" role="alert" hidden></p>
      <div class="line">
        <div class="draft-info"><small id="draft-status"></small>
          <button type="button" id="discard">Очистить</button>
        </div>
        <div class="actions">
          <button type="button" class="btn subtle" id="append-question">${icon('plus')} Вопрос</button>
          <button type="submit" class="btn primary">Опубликовать ${icon('arrow')}</button>
        </div>
      </div>
    </div>
  </form>`)
  dlg.scrollTop=0
  const form=$('#builder',dlg)
  const error=$('.error',form)
  const questions=$('#questions')
  const readings=$('#readings')
  const status=$('#draft-status')
  const submit=$('[type=submit]',form)
  let saving=false, uploads=0
  status.textContent=draft?'Черновик восстановлен':''
  function remember() {
    error.hidden=true
    try{
      sessionStorage.setItem(keyFor(grade),JSON.stringify(doc))
      status.textContent='Черновик в этой вкладке'
    }catch{status.textContent='Черновик не сохранён'}
  }
  function redrawTheory(){
    readings.innerHTML=doc.theory.map((b,i)=>readingFields(b,i,doc.theory.length)).join('')
    enhanceFields(readings)
    $('#add-reading').disabled=doc.theory.length>=20
  }
  function redraw(index) {
    if(index===undefined) questions.innerHTML=doc.questions.map((q,i)=>fields(q,i,doc.mode===6)).join('')
    else questions.children[index].outerHTML=fields(doc.questions[index],index,doc.mode===6)
    enhanceFields(index===undefined?questions:questions.children[index])
    const cards=$$('.builder-question',questions)
    cards.forEach((card,i)=>{
      $('[data-move="1"]',card).disabled=i===cards.length-1
      $('[data-remove]',card).disabled=cards.length===1
    })
    $('#append-question').disabled=cards.length>=100
  }
  function focusQuestion(i) {
    const card=questions.children[i]
    card.scrollIntoView({block:'start'})
    $('[data-field=text]',card).focus({preventScroll:true})
  }
  function onEdit(e){
    const input=e.target
    const key=input.dataset
    if('upload'in key)return
    const reading=input.closest('[data-reading]')
    if(reading){
      doc.theory[+reading.dataset.reading][key.field]=input.value
      remember()
      return
    }
    const card=input.closest('[data-index]')
    if(!card) {
      if(!['title','mode','note','subject'].includes(input.name))return
      doc[input.name]=input.name==='mode'?+input.value:input.value
      if(input.name==='mode')redraw()
    }else{
      const i=+card.dataset.index
      const q=doc.questions[i]
      if(q.issue){delete q.issue;card.classList.remove('needs-fix');$('.issue',card)?.remove()}
      if('option'in key)q.options[+key.option]=input.value
      if('right'in key)q.correct=+key.right
      if(key.field)q[key.field]=key.field==='level'?+input.value:input.value
      if(key.field==='kind')redraw(i)
    }
    remember()
  }
  form.oninput=onEdit
  function blockFor(el){
    const card=el.closest('[data-reading],[data-index]')
    const reading='reading'in card.dataset
    const list=reading?doc.theory:doc.questions
    const i=+(card.dataset.reading??card.dataset.index)
    return {reading,list,i,block:list[i]}
  }
  form.onchange=async e=>{
    const el=e.target
    if(!el.hasAttribute('data-upload')||!el.files.length)return
    const {reading,block,list}=blockFor(el)
    uploads++
    submit.disabled=true
    status.textContent='Обработка рисунка…'
    try{
      block.image=await encodePhoto(el.files[0])
      if(!form.isConnected||!list.includes(block))return
      if(reading)redrawTheory()
      else redraw(list.indexOf(block))
      remember()
    }catch(err){error.textContent=err.message;error.hidden=false;status.textContent=''}
    finally{uploads--;submit.disabled=uploads>0;el.value=''}
  }
  form.onkeydown=e=>{
    if(e.key==='Enter' && e.target.tagName==='INPUT')e.preventDefault()
  }
  form.onclick=e=>{
    const btn=e.target.closest('button')
    if(!btn||btn.disabled||btn.type==='submit'||saving)return
    if(btn.id==='preview-test'){
      try{preview(payload())}catch(err){showIssue(err)}
      return
    }else if(btn.id==='add-reading'){
      doc.theory.push({title:'',text:'',image:'',alt:''})
      redrawTheory()
      $('input',readings.lastElementChild).focus()
    }else if(btn.hasAttribute('data-unset')){
      const {reading,block,i}=blockFor(btn)
      block.image=''
      block.alt=''
      if(reading)redrawTheory()
      else redraw(i)
    }else if(btn.closest('[data-reading]')){
      const {list,i,block}=blockFor(btn)
      if(btn.hasAttribute('data-remove')){
        if((block.title||block.text||block.image)&&!window.confirm('Убрать блок теории?'))return
        list.splice(i,1)
      }else if(btn.dataset.move){
        list.splice(i,1)
        list.splice(i+Number(btn.dataset.move),0,block)
      }else return
      redrawTheory()
    }else if(btn.id==='append-question'){
      const prev=doc.questions.at(-1)
      doc.questions.push(newQuestion(prev.kind,prev.level))
      redraw()
      focusQuestion(doc.questions.length-1)
    }else if(btn.id==='discard'){
      if(!window.confirm('Очистить все поля этого теста?'))return
      try{sessionStorage.removeItem(keyFor(grade))}catch{}
      dlg.close()
      buildTest(grade,subjects,subject,onSave)
      return
    }else{
      const card=btn.closest('[data-index]')
      if(!card)return
      const i=+card.dataset.index
      const q=doc.questions[i]
      const key=btn.dataset
      if('move'in key){
        const next=i+Number(key.move)
        doc.questions.splice(next,0,...doc.questions.splice(i,1))
        redraw()
        focusQuestion(next)
      }else if('remove'in key){
        if((q.text||q.image||q.options.some(Boolean)||q.numeric||q.short)&&!window.confirm('Убрать этот вопрос?'))return
        doc.questions.splice(i,1)
        redraw()
      }else if('addOption'in key){
        q.options.push('')
        redraw(i)
        $$('[data-option]',questions.children[i]).at(-1).focus()
      }else if('deleteOption'in key){
        const j=+key.deleteOption
        q.options.splice(j,1)
        if(q.correct===j)q.correct=-1
        else if(q.correct>j)q.correct--
        redraw(i)
      }
    }
    remember()
  }
  function payload(){
    if(uploads)throw new Error('Дождитесь обработки рисунков.')
    const result={...doc,title:doc.title.trim(),questions:doc.questions.map((q,i)=>questionForServer(q,i,doc.mode))}
    result.theory=doc.theory.map((b,i)=>{
      if(!b.title.trim()||(!b.text.trim()&&!b.image))throw Object.assign(new Error('Теория '+(i+1)+'. Укажите заголовок и добавьте текст или рисунок.'),{reading:i})
      return {title:b.title.trim(),text:b.text.trim(),image:b.image,alt:b.alt.trim()}
    })
    if(new Blob([JSON.stringify(result)]).size>12*1048576)throw new Error('Тест больше 12 Мбайт. Уменьшите число рисунков.')
    return result
  }
  function showIssue(err){
    error.textContent=err.message
    error.hidden=false
    if(err.index!==undefined)questions.children[err.index].scrollIntoView({block:'start'})
    if(err.reading!==undefined)readings.children[err.reading].scrollIntoView({block:'start'})
  }
  form.onsubmit=async e=>{
    e.preventDefault()
    if(saving)return
    saving=true
    submit.disabled=true
    error.hidden=true
    try{
      const result=payload()
      if(!result.title)throw new Error('Введите название теста.')
      await request('teacher/works','POST',result)
      try{sessionStorage.removeItem(keyFor(grade))}catch{}
      dlg.close()
      await onSave(result)
    }catch(err){
      showIssue(err)
    }finally{saving=false;submit.disabled=false}
  }
  enhanceFields(form)
  redrawTheory()
  redraw()
  if(generated)remember()
  form.elements.title.focus()
}

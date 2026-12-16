import { $, $$, esc, icon, levels, gradeText, modal, request } from './ui.js'

const keyFor = grade => 'test-draft-' + grade
const newQuestion = (kind='choice',level=3) => ({
  kind,level,topic:'',text:'',solution:'',options:['',''],correct:-1,
  numeric:'',unit:'',tolerance:'',short:''
})
function fresh(grade,subject) {
  return {id:'test-'+crypto.randomUUID(),grade,subject,title:'',note:'',mode:3,questions:[newQuestion()]}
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
function fields(q,i,mode) {
  return `<fieldset class="builder-question" data-index="${i}">
    <legend class="sr">Вопрос ${i+1}</legend>
    <div class="line question-line">
      <h3>Вопрос ${i+1}</h3>
      <div class="actions">
        <button type="button" class="round" data-move="-1" title="Выше" aria-label="Выше" ${i===0?'disabled':''}>${icon('back',16)}</button>
        <button type="button" class="round" data-move="1" title="Ниже" aria-label="Ниже">${icon('arrow',16)}</button>
        <button type="button" class="round" data-remove title="Убрать вопрос" aria-label="Убрать вопрос">${icon('close',17)}</button>
      </div>
    </div>
    <div class="pair">
      <label>Тип ответа<select data-field="kind">${option('choice','Выбор варианта',q.kind)}${option('number','Число',q.kind)}${option('text','Короткий текст',q.kind)}</select></label>
      ${mode===6?`<label>Уровень вопроса<select data-field="level">${levelList(q.level,5)}</select></label>`:''}
      <label>Тема<input data-field="topic" value="${esc(q.topic)}" placeholder="Необязательно" maxlength="120"></label>
    </div>
    <label>Условие<textarea data-field="text" placeholder="Что нужно решить или выбрать?" rows="2" maxlength="4000" required>${esc(q.text)}</textarea></label>
    ${answerFields(q,i)}
    <details ${q.solution?'open':''}><summary>Решение для учителя</summary>
      <textarea data-field="solution" placeholder="Разбор ответа" aria-label="Решение" rows="2" maxlength="4000">${esc(q.solution)}</textarea>
    </details>
  </fieldset>`
}
function answerFields(q,i) {
  if(q.kind==='number')return `<div class="numeric-fields">
    <label>Ответ<input data-field="numeric" maxlength="48" inputmode="decimal" value="${esc(q.numeric)}" placeholder="Число" required></label>
    <label>Единица<input data-field="unit" maxlength="20" value="${esc(q.unit)}" placeholder="Например, кг"></label>
    <label>Погрешность ±<input data-field="tolerance" maxlength="24" inputmode="decimal" value="${esc(q.tolerance)}" placeholder="0"></label>
  </div>`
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
  if(q.kind==='choice'){
    result.options=q.options.map(s=>s.trim())
    if(result.options.some(s=>!s)||new Set(result.options).size!==result.options.length)
      invalid('Укажите разные непустые варианты.')
    result.answer=result.options[q.correct]
    if(!result.answer)invalid('Отметьте верный вариант.')
  }else if(q.kind==='text'){
    result.format='text'
    result.answer=q.short.trim()
    if(!result.answer)invalid('Укажите правильный ответ.')
  }else{
    result.answer=q.numeric.trim().replace('−','-').replace(',','.')
    result.unit=q.unit.trim()
    const tol=q.tolerance.trim().replace(',','.')||'0'
    if(!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(result.answer))invalid('Ответ должен быть числом.')
    if(!/^(\d+(\.\d*)?|\.\d+)$/.test(tol))invalid('Погрешность должна быть неотрицательным числом.')
    result.tolerance=Number(tol)
  }
  return result
}

export function buildTest(grade,subjects,subject,onSave) {
  const draft=loadDraft(grade)
  const doc=draft||fresh(grade,subject)
  if(!subjects.some(s=>s.id===doc.subject))doc.subject=''
  const dlg=modal('Новый тест · '+gradeText(grade),`<form id="builder" autocomplete="off">
    <div class="editor-body">
      <label>Название теста<input name="title" value="${esc(doc.title)}" maxlength="160" required placeholder="Например, Площадь треугольника"></label>
      <div class="pair">
        <label>Предмет<select name="subject" required>
          ${option('','Выберите предмет',doc.subject)}
          ${subjects.map(s=>option(s.id,s.name,doc.subject)).join('')}</select></label>
        <label>Сложность<select name="mode">${levelList(doc.mode,6)}</select></label>
      </div>
      <details ${doc.note?'open':''}><summary>Общее условие для всех вопросов</summary>
        <textarea name="note" rows="2" maxlength="1300" aria-label="Общее условие">${esc(doc.note)}</textarea>
      </details>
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
  const status=$('#draft-status')
  const submit=$('[type=submit]',form)
  let saving=false
  status.textContent=draft?'Черновик восстановлен':''
  function remember() {
    error.hidden=true
    try{
      sessionStorage.setItem(keyFor(grade),JSON.stringify(doc))
      status.textContent='Черновик в этой вкладке'
    }catch{status.textContent='Черновик не сохранён'}
  }
  function redraw(index) {
    if(index===undefined) questions.innerHTML=doc.questions.map((q,i)=>fields(q,i,doc.mode)).join('')
    else questions.children[index].outerHTML=fields(doc.questions[index],index,doc.mode)
    const cards=$$('.builder-question',form)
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
    const card=input.closest('[data-index]')
    if(!card) {
      if(!['title','mode','note','subject'].includes(input.name))return
      doc[input.name]=input.name==='mode'?+input.value:input.value
      if(input.name==='mode')redraw()
    }else{
      const i=+card.dataset.index
      const q=doc.questions[i]
      if('option'in key)q.options[+key.option]=input.value
      if('right'in key)q.correct=+key.right
      if(key.field)q[key.field]=key.field==='level'?+input.value:input.value
      if(key.field==='kind')redraw(i)
    }
    remember()
  }
  form.oninput=onEdit
  form.onkeydown=e=>{
    if(e.key==='Enter' && e.target.tagName==='INPUT')e.preventDefault()
  }
  form.onclick=e=>{
    const btn=e.target.closest('button')
    if(!btn||btn.disabled||btn.type==='submit'||saving)return
    if(btn.id==='append-question'){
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
        if((q.text||q.options.some(Boolean)||q.numeric||q.short)&&!window.confirm('Убрать этот вопрос?'))return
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
  form.onsubmit=async e=>{
    e.preventDefault()
    if(saving)return
    saving=true
    submit.disabled=true
    error.hidden=true
    try{
      const payload={...doc,title:doc.title.trim(),questions:doc.questions.map((q,i)=>questionForServer(q,i,doc.mode))}
      if(!payload.title)throw new Error('Введите название теста.')
      await request('teacher/works','POST',payload)
      try{sessionStorage.removeItem(keyFor(grade))}catch{}
      dlg.close()
      await onSave(payload)
    }catch(err){
      error.textContent=err.message
      error.hidden=false
      if(err.index!==undefined)questions.children[err.index].scrollIntoView({block:'start'})
    }finally{saving=false;submit.disabled=false}
  }
  redraw()
  form.elements.title.focus()
}
